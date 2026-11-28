"use client";

/**
 * Sound engine: one AudioContext for the whole site, two buses (music, sfx),
 * persisted preferences and a generative music bed.
 *
 * Browser rules this respects:
 *   - an AudioContext cannot start until a user gesture, so `unlock()` is called
 *     from the provider's first pointer/key event;
 *   - audio is suspended while the tab is hidden so background tabs stay silent;
 *   - anything stored is a preference only — no audio is fetched from a server.
 */

import { createRiser, VOICES, type VoiceName } from "./voices";

export type SoundState = {
  music: boolean;
  sfx: boolean;
  /** 0–1, applied to the master bus. */
  volume: number;
};

const STORAGE_KEY = "mapmobile.sound";
const DEFAULT_STATE: SoundState = { music: true, sfx: true, volume: 0.7 };

// Chord bed: Am9 → Fmaj7 → Cmaj7 → G6, sparse and slow on purpose.
const CHORDS: number[][] = [
  [110.0, 164.81, 261.63, 329.63, 493.88],
  [87.31, 130.81, 220.0, 329.63],
  [130.81, 196.0, 329.63, 493.88],
  [98.0, 146.83, 246.94, 349.23],
];
const BELLS = [880.0, 987.77, 1174.66, 1318.51];
const CHORD_SECONDS = 7;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private state: SoundState = DEFAULT_STATE;
  private loaded = false;
  private musicTimer: number | null = null;
  private chordIndex = 0;
  private risers: { stop: (at: number) => void }[] = [];
  private listeners = new Set<() => void>();
  private visibilityBound = false;

  /** Preferences as currently applied (safe to read on the server: defaults). */
  getState(): SoundState {
    if (!this.loaded && typeof window !== "undefined") {
      this.state = this.readStoredState();
      this.loaded = true;
    }
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  private readStoredState(): SoundState {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_STATE;
      const parsed = JSON.parse(raw) as Partial<SoundState>;
      return {
        music: typeof parsed.music === "boolean" ? parsed.music : DEFAULT_STATE.music,
        sfx: typeof parsed.sfx === "boolean" ? parsed.sfx : DEFAULT_STATE.sfx,
        volume:
          typeof parsed.volume === "number" && parsed.volume >= 0 && parsed.volume <= 1
            ? parsed.volume
            : DEFAULT_STATE.volume,
      };
    } catch {
      return DEFAULT_STATE;
    }
  }

  private persist() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      /* private mode — preferences simply do not stick */
    }
  }

  update(patch: Partial<SoundState>) {
    const next = { ...this.getState(), ...patch };
    this.state = {
      music: Boolean(next.music),
      sfx: Boolean(next.sfx),
      volume: Math.min(1, Math.max(0, Number(next.volume))),
    };
    this.persist();
    this.applyMaster();

    if (this.ctx) {
      if (this.state.music) this.startMusic();
      else this.stopMusic();
    }
    this.emit();
  }

  private applyMaster() {
    if (!this.ctx || !this.master) return;
    const target = this.state.volume;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  /** Create/resume the context. Must be called from a user gesture. */
  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;

      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();

      this.master.gain.value = this.getState().volume;
      this.musicBus.gain.value = 0.34;
      this.sfxBus.gain.value = 0.9;

      this.musicBus.connect(this.master);
      this.sfxBus.connect(this.master);
      this.master.connect(this.ctx.destination);

      this.bindVisibility();
    }

    if (this.ctx.state === "suspended") void this.ctx.resume();
    if (this.getState().music) this.startMusic();
  }

  private bindVisibility() {
    if (this.visibilityBound || typeof document === "undefined") return;
    this.visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (document.visibilityState === "hidden") {
        void ctx.suspend();
      } else if (this.getState().music || this.risers.length) {
        void ctx.resume();
      }
    });
  }

  play(voice: VoiceName) {
    if (!this.ctx || !this.sfxBus || !this.getState().sfx) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    try {
      VOICES[voice]({ ctx: this.ctx, destination: this.sfxBus, when: this.ctx.currentTime + 0.005 });
    } catch {
      /* a failed sound must never break an interaction */
    }
  }

  /** Start a loading riser; the returned function resolves it with a soft impact. */
  beginRiser(): () => void {
    if (!this.ctx || !this.sfxBus || !this.getState().sfx) return () => {};
    const startedAt = this.ctx.currentTime;
    const riser = createRiser(this.ctx, this.sfxBus, startedAt + 0.01);
    this.risers.push(riser);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const index = this.risers.indexOf(riser);
      if (index >= 0) this.risers.splice(index, 1);
      if (!this.ctx) return;
      const lived = this.ctx.currentTime - startedAt;
      riser.stop(this.ctx.currentTime + 0.02, { impact: lived > 0.35 });
    };
  }

  /** Live state of the audio graph — used by the dev overlay and QA checks. */
  diagnose() {
    return {
      context: this.ctx ? this.ctx.state : "not-created",
      sampleRate: this.ctx?.sampleRate ?? null,
      musicRunning: this.musicTimer !== null,
      activeRisers: this.risers.length,
      masterGain: this.master ? Number(this.master.gain.value.toFixed(3)) : null,
      preferences: this.getState(),
    };
  }

  private startMusic() {
    if (!this.ctx || !this.musicBus || this.musicTimer !== null) return;
    if (this.ctx.state === "suspended") return;

    const playChord = () => {
      if (!this.ctx || !this.musicBus || !this.getState().music) return;
      const when = this.ctx.currentTime + 0.05;
      const chord = CHORDS[this.chordIndex % CHORDS.length];
      const duration = CHORD_SECONDS + 2.5;

      chord.forEach((frequency, index) => {
        for (const detune of index === 0 ? [0] : [-6, 6]) {
          const osc = this.ctx!.createOscillator();
          const gain = this.ctx!.createGain();
          const filter = this.ctx!.createBiquadFilter();

          osc.type = index === 0 ? "sine" : "triangle";
          osc.frequency.value = frequency;
          osc.detune.value = detune;

          filter.type = "lowpass";
          filter.frequency.setValueAtTime(520, when);
          filter.frequency.linearRampToValueAtTime(980, when + duration * 0.5);
          filter.Q.value = 0.6;

          const peak = index === 0 ? 0.075 : 0.045;
          gain.gain.setValueAtTime(0.0001, when);
          gain.gain.linearRampToValueAtTime(peak, when + 2.2);
          gain.gain.linearRampToValueAtTime(0.0001, when + duration);

          osc.connect(filter).connect(gain).connect(this.musicBus!);
          osc.start(when);
          osc.stop(when + duration + 0.1);
        }
      });

      // A single soft bell every other chord keeps the bed from feeling static.
      if (this.chordIndex % 2 === 1) {
        const bell = this.ctx.createOscillator();
        const bellGain = this.ctx.createGain();
        const frequency = BELLS[Math.floor(Math.random() * BELLS.length)];
        const bellAt = when + 2.4;
        bell.type = "sine";
        bell.frequency.value = frequency;
        bellGain.gain.setValueAtTime(0.0001, bellAt);
        bellGain.gain.linearRampToValueAtTime(0.035, bellAt + 0.02);
        bellGain.gain.exponentialRampToValueAtTime(0.0001, bellAt + 1.4);
        bell.connect(bellGain).connect(this.musicBus);
        bell.start(bellAt);
        bell.stop(bellAt + 1.5);
      }

      this.chordIndex += 1;
    };

    playChord();
    this.musicTimer = window.setInterval(playChord, CHORD_SECONDS * 1000);
  }

  private stopMusic() {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    // Already-scheduled oscillators fade on their own envelope; the bus dims so
    // the tail is not an abrupt cut.
    if (this.ctx && this.musicBus) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(0.0001, now, 0.35);
      const bus = this.musicBus;
      window.setTimeout(() => {
        bus.gain.cancelScheduledValues(0);
        bus.gain.value = 0.34;
      }, 1600);
    }
  }
}

export const sound = new SoundEngine();
export { DEFAULT_STATE };
