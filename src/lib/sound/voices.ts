/**
 * MAPmobile sound design system — voice palette.
 *
 * Every sound is synthesised on demand from oscillators and filtered noise.
 * There are no mp3/wav assets: nothing to preload, nothing to license, and the
 * whole palette weighs a few kilobytes of code.
 *
 * Design language (matches the site: automotive, precise, a little premium):
 *   - short, quiet, high-frequency feedback for UI actions
 *   - downward sweeps when something leaves the view
 *   - upward two-note figures when something arrives
 *   - a sustained noise+saw riser for waiting, resolved by a soft sub impact
 *   - a slow, sparse pad for the music bed
 *
 * Voices receive a destination node so the engine can route them through the
 * SFX bus without any voice knowing about master volume or mute state.
 */

export type VoiceName =
  | "tap"
  | "toggle"
  | "hover"
  | "enter"
  | "exit"
  | "success"
  | "error"
  // Event voices: things that happen in the business, not in the interface.
  | "paymentSuccess"
  | "paymentError"
  | "cartAdd"
  | "cartRemove"
  | "notify";

export function isVoiceName(value: string | null): value is VoiceName {
  return Boolean(value && value in VOICES);
}

export type VoiceRequest = {
  ctx: AudioContext;
  destination: AudioNode;
  when: number;
};

/** Soft, slightly detuned sine: the body of every tonal voice. */
function tone(
  ctx: AudioContext,
  destination: AudioNode,
  when: number,
  opts: {
    type?: OscillatorType;
    from: number;
    to?: number;
    duration: number;
    peak: number;
    attack?: number;
    detune?: number;
  }
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const attack = opts.attack ?? 0.006;
  const end = when + opts.duration;

  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.from, when);
  if (opts.to && opts.to !== opts.from) {
    osc.frequency.exponentialRampToValueAtTime(opts.to, end);
  }
  if (opts.detune) osc.detune.setValueAtTime(opts.detune, when);

  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(opts.peak, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain).connect(destination);
  osc.start(when);
  osc.stop(end + 0.02);
}

const noiseCache = new WeakMap<AudioContext, AudioBuffer>();

/** Pink-ish noise, used for whooshes and the riser. */
export function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const cached = noiseCache.get(ctx);
  if (cached) return cached;

  const length = Math.floor(ctx.sampleRate * 1.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  noiseCache.set(ctx, buffer);
  return buffer;
}

function noiseSweep(
  ctx: AudioContext,
  destination: AudioNode,
  when: number,
  opts: {
    duration: number;
    from: number;
    to: number;
    peak: number;
    q?: number;
    type?: BiquadFilterType;
  }
) {
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  const end = when + opts.duration;

  source.buffer = noiseBuffer(ctx);
  filter.type = opts.type ?? "bandpass";
  filter.Q.value = opts.q ?? 1.1;
  filter.frequency.setValueAtTime(opts.from, when);
  filter.frequency.exponentialRampToValueAtTime(opts.to, end);

  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(opts.peak, when + opts.duration * 0.35);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  source.connect(filter).connect(gain).connect(destination);
  source.start(when);
  source.stop(end + 0.02);
}

/** Button press: a small upward blip. */
function tap({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "triangle",
    from: 680,
    to: 1180,
    duration: 0.085,
    peak: 0.34,
  });
}

/** Switch / toggle: two clicks a beat apart. */
function toggle({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "triangle",
    from: 720,
    duration: 0.05,
    peak: 0.28,
  });
  tone(ctx, destination, when + 0.055, {
    type: "triangle",
    from: 1080,
    duration: 0.06,
    peak: 0.24,
  });
}

/** Hover tick — deliberately the quietest voice in the palette. */
function hover({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    from: 1500,
    duration: 0.03,
    peak: 0.075,
  });
}

/** Page arrival: a fifth opening upward. */
function enter({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, { type: "sine", from: 784, duration: 0.22, peak: 0.16, attack: 0.01 });
  tone(ctx, destination, when + 0.085, { type: "sine", from: 1046.5, duration: 0.3, peak: 0.13, attack: 0.01 });
}

/** Page exit: noise falling away, low and quick. */
function exit({ ctx, destination, when }: VoiceRequest) {
  noiseSweep(ctx, destination, when, {
    duration: 0.26,
    from: 2400,
    to: 320,
    peak: 0.12,
    q: 0.9,
  });
  tone(ctx, destination, when + 0.02, {
    type: "sine",
    from: 330,
    to: 180,
    duration: 0.24,
    peak: 0.08,
  });
}

/** Confirmation: a major triad arpeggio. */
function success({ ctx, destination, when }: VoiceRequest) {
  [523.25, 659.25, 783.99].forEach((frequency, index) => {
    tone(ctx, destination, when + index * 0.075, {
      type: "sine",
      from: frequency,
      duration: 0.32,
      peak: 0.18,
      attack: 0.008,
    });
  });
}

/**
 * Payment approved: a bright major arpeggio that resolves and rings, clearly
 * bigger than the click of adding something to the cart. This is the one sound
 * a customer hears when real money moves, so it is warm rather than fanfare.
 */
function paymentSuccess({ ctx, destination, when }: VoiceRequest) {
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
    const at = when + index * 0.064;
    tone(ctx, destination, at, {
      type: "triangle",
      from: frequency,
      duration: 0.24,
      peak: 0.17,
      attack: 0.006,
    });
    tone(ctx, destination, at, { type: "sine", from: frequency * 2, duration: 0.13, peak: 0.05 });
  });
  // Airy tail so the confirmation rings out instead of stopping dead.
  noiseSweep(ctx, destination, when + 0.19, {
    duration: 0.5,
    from: 5200,
    to: 2600,
    peak: 0.03,
    q: 0.7,
  });
  tone(ctx, destination, when + 0.27, {
    type: "sine",
    from: 1046.5,
    duration: 0.55,
    peak: 0.075,
    attack: 0.02,
  });
}

/**
 * Payment declined: two soft descending tones. Informative, never a buzzer —
 * a customer whose card failed is already having a bad minute.
 */
function paymentError({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "triangle",
    from: 220,
    duration: 0.17,
    peak: 0.13,
    attack: 0.008,
  });
  tone(ctx, destination, when + 0.13, {
    type: "triangle",
    from: 174.61,
    duration: 0.32,
    peak: 0.115,
    attack: 0.012,
  });
  noiseSweep(ctx, destination, when, {
    duration: 0.09,
    from: 1200,
    to: 620,
    peak: 0.028,
    q: 1.2,
  });
}

/** Cart add: a light pop, brighter than a click so the cart feels responsive. */
function cartAdd({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "triangle",
    from: 880,
    to: 1320,
    duration: 0.09,
    peak: 0.2,
    attack: 0.005,
  });
  tone(ctx, destination, when + 0.05, { type: "sine", from: 1760, duration: 0.07, peak: 0.06 });
}

/** Cart remove: the same pop inverted, so removal is audible but not an error. */
function cartRemove({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "triangle",
    from: 880,
    to: 587.33,
    duration: 0.11,
    peak: 0.16,
    attack: 0.005,
  });
}

/** Neutral notification ping: two tones, no emotional direction. */
function notify({ ctx, destination, when }: VoiceRequest) {
  tone(ctx, destination, when, {
    type: "sine",
    from: 987.77,
    duration: 0.16,
    peak: 0.13,
    attack: 0.008,
  });
  tone(ctx, destination, when + 0.11, {
    type: "sine",
    from: 1318.51,
    duration: 0.28,
    peak: 0.1,
    attack: 0.008,
  });
}

/** Failure: a short descending buzz, never harsh. */
function error({ ctx, destination, when }: VoiceRequest) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  const end = when + 0.22;

  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(220, when);
  osc.frequency.exponentialRampToValueAtTime(150, end);
  filter.type = "lowpass";
  filter.frequency.value = 700;

  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(0.14, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(filter).connect(gain).connect(destination);
  osc.start(when);
  osc.stop(end + 0.02);
}

export const VOICES: Record<VoiceName, (request: VoiceRequest) => void> = {
  tap,
  toggle,
  hover,
  enter,
  exit,
  success,
  error,
  paymentSuccess,
  paymentError,
  cartAdd,
  cartRemove,
  notify,
};

/**
 * Loading riser: filtered noise plus a rising saw, resolved by `stop()` which
 * lands on a soft sub impact. Starting it is cheap; stopping it early is safe
 * and always sounds resolved.
 */
export function createRiser(
  ctx: AudioContext,
  destination: AudioNode,
  when: number
): { stop: (at: number, options?: { impact?: boolean }) => void } {
  const noise = ctx.createBufferSource();
  const noiseFilter = ctx.createBiquadFilter();
  const noiseGain = ctx.createGain();
  const saw = ctx.createOscillator();
  const sawGain = ctx.createGain();
  const rampEnd = when + 1.6;

  noise.buffer = noiseBuffer(ctx);
  noise.loop = true;
  noiseFilter.type = "bandpass";
  noiseFilter.Q.value = 0.8;
  noiseFilter.frequency.setValueAtTime(320, when);
  noiseFilter.frequency.exponentialRampToValueAtTime(2600, rampEnd);

  noiseGain.gain.setValueAtTime(0.0001, when);
  noiseGain.gain.linearRampToValueAtTime(0.075, when + 0.7);
  noiseGain.gain.linearRampToValueAtTime(0.1, rampEnd);

  saw.type = "sawtooth";
  saw.frequency.setValueAtTime(110, when);
  saw.frequency.exponentialRampToValueAtTime(330, rampEnd);
  sawGain.gain.setValueAtTime(0.0001, when);
  sawGain.gain.linearRampToValueAtTime(0.026, when + 0.9);
  sawGain.gain.linearRampToValueAtTime(0.038, rampEnd);

  noise.connect(noiseFilter).connect(noiseGain).connect(destination);
  saw.connect(sawGain).connect(destination);
  noise.start(when);
  saw.start(when);

  let stopped = false;
  return {
    stop(at: number, options?: { impact?: boolean }) {
      if (stopped) return;
      stopped = true;
      const end = Math.max(at, ctx.currentTime + 0.05);
      [noiseGain, sawGain].forEach((node) => {
        node.gain.cancelScheduledValues(end);
        node.gain.setValueAtTime(Math.max(node.gain.value, 0.0001), end);
        node.gain.exponentialRampToValueAtTime(0.0001, end + 0.18);
      });
      noise.stop(end + 0.2);
      saw.stop(end + 0.2);
      // Landing so the wait never ends on silence: a short bright tick and a
      // rising fifth. Deliberately not a sub-bass thud — that read as a dirge
      // and made every page change feel heavy. Skipped when the wait was too
      // short for a riser to be heard, so fast loads stay clean.
      if (options?.impact !== false) {
        noiseSweep(ctx, destination, end + 0.01, {
          duration: 0.12,
          from: 2200,
          to: 900,
          peak: 0.05,
          q: 1.4,
        });
        tone(ctx, destination, end + 0.02, {
          type: "triangle",
          from: 392,
          to: 523.25,
          duration: 0.16,
          peak: 0.12,
          attack: 0.008,
        });
      }
    },
  };
}
