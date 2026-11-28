"use client";

/**
 * The hub's view of who is signed in.
 *
 * The session token itself lives in an HttpOnly cookie; this object is display
 * state only (name, map ID, role, expiry) and is safe to keep in localStorage.
 */
export interface TechClientSession {
  id: string;
  name: string;
  role: "admin" | "technician";
  mapId: string;
  expiresAt: number;
}

const STORAGE_KEY = "tech_auth_session";

export function readStoredTechSession(): TechClientSession | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TechClientSession & { token?: string };
    if (!parsed?.id || !parsed?.expiresAt || parsed.expiresAt <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    // Older entries carried the raw token; drop it rather than keep re-storing it.
    const { token: _legacyToken, ...display } = parsed;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(display));
    return display;
  } catch {
    return null;
  }
}

export function storeTechSession(session: TechClientSession) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Storage being unavailable only costs a round trip on next load.
  }
}

export function clearStoredTechSession() {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Resolves the signed-in technician: local display state first, then the cookie
 * via `/api/technician/session`. Returns null when neither is valid.
 */
export async function loadTechSession(): Promise<TechClientSession | null> {
  const stored = readStoredTechSession();
  if (stored) return stored;

  try {
    const res = await fetch("/api/technician/session", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) return null;
    const data = await res.json();
    const technician = data?.technician;
    if (!technician?.id) return null;

    const session: TechClientSession = {
      id: technician.id,
      name: technician.name || "Technician",
      role: technician.role === "admin" ? "admin" : "technician",
      mapId: technician.mapId || "ADMIN",
      expiresAt: Number(data.expiresAt) || Date.now() + 60 * 60 * 1000,
    };
    storeTechSession(session);
    return session;
  } catch {
    return null;
  }
}

export async function endTechSession() {
  clearStoredTechSession();
  try {
    await fetch("/api/technician/session", {
      method: "DELETE",
      credentials: "same-origin",
    });
  } catch {
    // The cookie expires on its own; a failed call is not worth blocking sign-out.
  }
}
