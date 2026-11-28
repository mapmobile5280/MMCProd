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
 *
 * Music design: a car audio shop wants forward motion, not ambience. The bed is
 * 104 BPM in C major — I–V–vi–IV — with a plucked arpeggio on eighth notes, a
 * light bass pulse on beats 1 and 3, and a warm pad holding the chord. Bright
 * registers (plucks 520–1180 Hz), short plucks, no sub-bass drone and no long
 * attack: the earlier version's slow minor pad with a 96 Hz thud read as
 * funereal, which is the opposite of a shop floor.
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

/**
 * Optional licensed background track.
 *
 * Set NEXT_PUBLIC_BG_MUSIC_URL to an audio file the shop has the rights to use
 * (mp3/m4a/ogg/wav) and it becomes the music bed: the file plays on repeat, with
 * the loop window covering its first NEXT_PUBLIC_BG_MUSIC_LOOP_SECONDS seconds
 * (300 = five minutes by default). Without a URL — or if the file is missing or
 * cannot be decoded — the generative bed below plays instead, so the site is
 * never silent and nothing is fetched that was not asked for.
 */
const TRACK_URL = process.env.NEXT_PUBLIC_BG_MUSIC_URL ?? "";
const TRACK_LOOP_SECONDS = Number(process.env.NEXT_PUBLIC_BG_MUSIC_LOOP_SECONDS ?? 300);
/** Music bus level; the SFX bus sits louder so interface sounds stay audible. */
const MUSIC_LEVEL = 0.34;

const TEMPO = 104;
/** One eighth note in seconds. */
const EIGHTH = 60 / TEMPO / 2;
const STEPS_PER_BAR = 8;
const BARS_PER_LOOP = 4;

type Bar = {
  /** Chord tones held by the pad. */
  pad: number[];
  bass: number;
  /** One arpeggio note per eighth; the accent array decides which sound. */
  arp: number[];
};

// I–V–vi–IV in C major, voiced with 9ths/6ths for sheen rather than sadness.
const PROGRESSION: Bar[] = [
  {
    // Cmaj9
    pad: [261.63, 329.63, 392.0, 493.88],
    bass: 130.81,
    arp: [523.25, 659.25, 783.99, 987.77, 783.99, 659.25, 587.33, 659.25],
  },
  {
    // Gadd9
    pad: [246.94, 293.66, 392.0, 440.0],
    bass: 98.0,
    arp: [587.33, 783.99, 880.0, 1174.66, 880.0, 783.99, 739.99, 783.99],
  },
  {
    // Am9 (vi — warming, not brooding)
    pad: [261.63, 329.63, 440.0, 493.88],
    bass: 110.0,
    arp: [523.25, 659.25, 880.0, 1046.5, 880.0, 659.25, 587.33, 659.25],
  },
  {
    // Fmaj9
    pad: [261.63, 349.23, 440.0, 392.0],
    bass: 87.31,
    arp: [698.46, 523.25, 440.0, 523.25, 698.46, 880.0, 1046.5, 880.0],
  },
];

/** Groove: 1 = on, 0 = rest, <1 = softer ghost note. */
const ARP_ACCENTS = [1, 0.35, 0.75, 0, 0.9, 0.35, 0.7, 0.45];

const BELLS = [1046.5, 1174.66, 1318.51, 1567.98];

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private state: SoundState = DEFAULT_STATE;
  private loaded = false;
  private musicTimer: number | null = null;
  /** Decoded licensed track, plus the source currently playing it. */
  private musicBuffer: AudioBuffer | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private trackLoading = false;
  private nextStepTime = 0;
  private step = 0;
  /** Proof of life for diagnostics: how many notes the bed has scheduled. */
  private notesScheduled = 0;
  /** Last voice played and how often each has fired — used by QA checks. */
  private lastVoice: VoiceName | null = null;
  private voiceCounts: Record<string, number> = {};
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
      this.musicBus.gain.value = MUSIC_LEVEL;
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
      this.lastVoice = voice;
      this.voiceCounts[voice] = (this.voiceCounts[voice] ?? 0) + 1;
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
      track: TRACK_URL
        ? {
            url: TRACK_URL,
            loopSeconds: TRACK_LOOP_SECONDS,
            loaded: this.musicBuffer !== null,
            playing: this.musicSource !== null,
          }
        : null,
      tempo: TEMPO,
      notesScheduled: this.notesScheduled,
      activeRisers: this.risers.length,
      lastVoice: this.lastVoice,
      voiceCounts: { ...this.voiceCounts },
      masterGain: this.master ? Number(this.master.gain.value.toFixed(3)) : null,
      preferences: this.getState(),
    };
  }

  private startMusic() {
    if (!this.ctx || !this.musicBus) return;
    if (this.ctx.state === "suspended") return;

    if (TRACK_URL) {
      if (this.musicSource || this.trackLoading) return;
      void this.startTrack();
      return;
    }
    this.startGenerativeBed();
  }

  /**
   * Play the configured file on repeat over its first TRACK_LOOP_SECONDS. Falls
   * back to the generative bed if the file cannot be fetched or decoded, so a
   * missing asset is a quiet downgrade rather than silence or an error.
   */
  private async startTrack() {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    this.trackLoading = true;
    try {
      if (!this.musicBuffer) {
        const response = await fetch(TRACK_URL);
        if (!response.ok) throw new Error(`music ${response.status}`);
        this.musicBuffer = await ctx.decodeAudioData(await response.arrayBuffer());
      }
      const buffer = this.musicBuffer;
      if (!buffer || !this.musicBus || !ctx || this.musicSource) return;
      if (!this.getState().music) return;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = 0;
      source.loopEnd = Math.min(TRACK_LOOP_SECONDS, buffer.duration);
      source.connect(this.musicBus);
      source.start();
      this.musicSource = source;
    } catch {
      this.musicBuffer = null;
      this.startGenerativeBed();
    } finally {
      this.trackLoading = false;
    }
  }

  private startGenerativeBed() {
    if (!this.ctx || !this.musicBus || this.musicTimer !== null) return;
    if (this.ctx.state === "suspended") return;

    this.nextStepTime = this.ctx.currentTime + 0.08;
    const tick = () => this.scheduleMusic();
    tick();
    // 90 ms scheduler with a 250 ms lookahead: notes land on time even when the
    // main thread is busy, and nothing is scheduled far enough ahead to survive
    // a mute without being heard.
    this.musicTimer = window.setInterval(tick, 90);
  }

  private scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus || !this.getState().music) return;
    const horizon = ctx.currentTime + 0.25;
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.step, this.nextStepTime);
      this.step += 1;
      this.nextStepTime += EIGHTH;
    }
  }

  private scheduleStep(step: number, when: number) {
    const inBar = step % STEPS_PER_BAR;
    const bar = PROGRESSION[Math.floor(step / STEPS_PER_BAR) % BARS_PER_LOOP];

    if (inBar === 0) this.playPad(bar.pad, when);
    if (inBar === 0 || inBar === 4) this.playBass(bar.bass, when);

    const accent = ARP_ACCENTS[inBar];
    if (accent > 0) this.playPluck(bar.arp[inBar], when, accent);

    // One bright bell every eight bars, so the loop does not feel mechanical.
    if (step % (STEPS_PER_BAR * BARS_PER_LOOP * 2) === STEPS_PER_BAR * 2) {
      this.playBell(when);
    }
  }

  private playPad(frequencies: number[], when: number) {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;
    const barLength = EIGHTH * STEPS_PER_BAR;
    const end = when + barLength + 0.4;

    frequencies.forEach((frequency, index) => {
      for (const detune of index === 0 ? [0, 5] : [-6, 6]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const filter = ctx.createBiquadFilter();

        osc.type = index === 0 ? "sine" : "triangle";
        osc.frequency.value = frequency;
        osc.detune.value = detune;

        filter.type = "lowpass";
        filter.frequency.setValueAtTime(1500, when);
        filter.frequency.linearRampToValueAtTime(2400, when + barLength * 0.6);
        filter.Q.value = 0.5;

        const peak = index === 0 ? 0.05 : 0.032;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(peak, when + 0.35); // short attack: present, not droney
        gain.gain.linearRampToValueAtTime(peak * 0.8, when + barLength);
        gain.gain.linearRampToValueAtTime(0.0001, end);

        osc.connect(filter).connect(gain).connect(bus);
        osc.start(when);
        osc.stop(end + 0.05);
        this.notesScheduled += 1;
      }
    });
  }

  private playPluck(frequency: number, when: number, accent: number) {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = frequency;

    const peak = 0.075 * accent;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.2);

    osc.connect(gain).connect(bus);
    osc.start(when);
    osc.stop(when + 0.22);
    this.notesScheduled += 1;
  }

  private playBass(frequency: number, when: number) {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.085, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.32);

    osc.connect(gain).connect(bus);
    osc.start(when);
    osc.stop(when + 0.34);
    this.notesScheduled += 1;
  }

  private playBell(when: number) {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = BELLS[Math.floor(Math.random() * BELLS.length)];

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.03, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.9);

    osc.connect(gain).connect(bus);
    osc.start(when);
    osc.stop(when + 0.95);
    this.notesScheduled += 1;
  }

  private stopMusic() {
    if (this.musicSource) {
      try {
        this.musicSource.stop();
      } catch {
        /* already ended */
      }
      this.musicSource.disconnect();
      this.musicSource = null;
    }
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    // Already-scheduled notes fade on their own envelopes; the bus dims so the
    // tail is not an abrupt cut.
    if (this.ctx && this.musicBus) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(0.0001, now, 0.25);
      const bus = this.musicBus;
      window.setTimeout(() => {
        bus.gain.cancelScheduledValues(0);
        bus.gain.value = MUSIC_LEVEL;
      }, 1200);
    }
  }
}

export const sound = new SoundEngine();
export { DEFAULT_STATE };
