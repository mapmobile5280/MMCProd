"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { DEFAULT_STATE, sound, type SoundState } from "./engine";
import { isVoiceName, type VoiceName } from "./voices";

type SoundApi = SoundState & {
  ready: boolean;
  play: (voice: VoiceName) => void;
  setMusic: (enabled: boolean) => void;
  setSfx: (enabled: boolean) => void;
  setVolume: (volume: number) => void;
};

const SoundContext = createContext<SoundApi | null>(null);

const INTERACTIVE =
  'button, a[href], [role="button"], [role="switch"], summary, input[type="submit"], select, [data-sound]';

/**
 * One place wires the whole site to the sound system:
 *   - first gesture unlocks audio (browser autoplay rule) and fades the bed in
 *   - clicking anything interactive is a tap/toggle (hover never sounds)
 *   - clicking an internal link is an exit, and a riser starts if the route takes
 *     longer than a beat; arriving resolves the riser and plays the enter figure
 *   - leaving the page attempts a final exit sweep
 */
export function SoundProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<SoundState>(DEFAULT_STATE);
  const [ready, setReady] = useState(false);
  const pathname = usePathname();
  const riserStop = useRef<(() => void) | null>(null);
  const riserTimer = useRef<number | null>(null);
  const navigating = useRef(false);

  useEffect(() => {
    setState(sound.getState());
    if (process.env.NODE_ENV !== "production") {
      // Dev-only QA hooks: inspect the graph and fire any voice on demand so the
      // palette can be checked without a card payment or a real checkout.
      const debugWindow = window as unknown as {
        __soundDiagnostics?: () => unknown;
        __soundPlay?: (voice: string) => void;
      };
      debugWindow.__soundDiagnostics = () => sound.diagnose();
      debugWindow.__soundPlay = (voice: string) => {
        if (isVoiceName(voice)) sound.play(voice);
      };
    }
    return sound.subscribe(() => setState(sound.getState()));
  }, []);

  // Autoplay: nothing can play until a gesture, so the first one unlocks.
  useEffect(() => {
    const unlock = () => {
      sound.unlock();
      setReady(true);
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("touchstart", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    };
  }, []);

  // Feedback for every interactive element — no per-component wiring.
  //
  // Bound to click, not pointerdown: a pointerdown also fires when a finger
  // starts a scroll on top of a button, and when a press is dragged off and
  // cancelled, so it sounded on things that were never pressed. A click only
  // happens on activation (and native keyboard activation fires one too), so
  // hovering, scrolling and cancelled presses stay silent.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const interactive = target?.closest(INTERACTIVE);
      if (!interactive) return;

      // data-sound="off" silences an element; data-sound="cartAdd" (or any
      // voice name) replaces the generic tap with the semantic voice, so a
      // button that adds to the cart does not also click.
      const requested = interactive.getAttribute("data-sound");
      if (requested === "off") return;
      if (isVoiceName(requested)) {
        sound.play(requested);
        return;
      }

      // Internal links get their own exit sweep from the navigation handler;
      // stacking a tap on top of it would double every navigation sound.
      if (interactive.matches("a[href]")) return;

      const isSwitch = interactive.matches('[role="switch"], [aria-pressed]');
      sound.play(isSwitch ? "toggle" : "tap");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Navigation: exit + riser on the way out, resolved on arrival.
  useEffect(() => {
    const clearRiserTimer = () => {
      if (riserTimer.current !== null) {
        window.clearTimeout(riserTimer.current);
        riserTimer.current = null;
      }
    };

    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const anchor = (event.target as HTMLElement | null)?.closest("a[href]") as
        | HTMLAnchorElement
        | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      if (anchor.getAttribute("data-sound") === "off") return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;

      sound.play("exit");
      navigating.current = true;
      // Only riser if the route actually takes a moment; instant navigations
      // would otherwise get a riser and an impact stacked on the arrival note.
      clearRiserTimer();
      riserTimer.current = window.setTimeout(() => {
        riserTimer.current = null;
        if (!navigating.current || riserStop.current) return;
        riserStop.current = sound.beginRiser();
      }, 180);
    };

    const onPopState = () => {
      navigating.current = true;
      riserStop.current?.();
      riserStop.current = sound.beginRiser();
    };

    const onPageHide = () => sound.play("exit");

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearRiserTimer();
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    if (riserTimer.current !== null) {
      window.clearTimeout(riserTimer.current);
      riserTimer.current = null;
    }
    if (riserStop.current) {
      riserStop.current();
      riserStop.current = null;
    }
    if (navigating.current) {
      navigating.current = false;
      sound.play("enter");
    }
  }, [pathname]);

  const play = useCallback((voice: VoiceName) => sound.play(voice), []);
  const setMusic = useCallback((enabled: boolean) => sound.update({ music: enabled }), []);
  const setSfx = useCallback((enabled: boolean) => sound.update({ sfx: enabled }), []);
  const setVolume = useCallback((volume: number) => sound.update({ volume }), []);

  const value = useMemo<SoundApi>(
    () => ({ ...state, ready, play, setMusic, setSfx, setVolume }),
    [state, ready, play, setMusic, setSfx, setVolume]
  );

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}

export function useSound(): SoundApi {
  const context = useContext(SoundContext);
  if (!context) {
    throw new Error("useSound must be used inside <SoundProvider>");
  }
  return context;
}

/**
 * Optional bed for data loading (not route loading): `useRiser(isLoading)`
 * starts when the flag turns true and resolves when it clears.
 */
export function useRiser(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const stop = sound.beginRiser();
    return () => stop();
  }, [active]);
}

export { sound };
