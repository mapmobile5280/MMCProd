"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { Session, User } from "@supabase/supabase-js";

interface AuthContextType {
  user: User | null;
  loading: boolean;
  role: string | null;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  role: null,
});

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** Whose role is being loaded, so a late answer cannot overwrite a newer user. */
  const userIdRef = useRef<string | null>(null);

  /**
   * Applies one session — the single path used by the first load and by every
   * auth event, so the two can never drift apart.
   *
   * The role lookup is not awaited here on purpose. supabase-js runs
   * `onAuthStateChange` listeners *inside* its session lock and awaits them
   * (`_notifyAllSubscribers`), so a Supabase query made in the callback waits
   * for a lock that is waiting for this callback. That deadlock left
   * `initializePromise` pending, and every later `supabase.auth.getUser()`
   * never even sent a request — which is what froze the dashboard on
   * "Initializing Dashboard".
   */
  const applySession = useCallback((session: Session | null) => {
    const nextUser = session?.user ?? null;
    userIdRef.current = nextUser?.id ?? null;
    setUser(nextUser);

    if (!nextUser) {
      setRole(null);
      setLoading(false);
      return;
    }

    // A role stored on the token needs no round trip at all.
    const metadataRole = nextUser.user_metadata?.role;
    if (metadataRole) {
      setRole(metadataRole);
      setLoading(false);
      return;
    }

    const userId = nextUser.id;
    window.setTimeout(async () => {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .single();

      if (userIdRef.current !== userId) return;
      setRole(profile?.role || "customer");
      setLoading(false);
    }, 0);
  }, []);

  useEffect(() => {
    let cancelled = false;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancelled) applySession(session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [applySession]);

  return (
    <AuthContext.Provider value={{ user, loading, role }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
