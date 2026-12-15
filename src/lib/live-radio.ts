/**
 * Live walkie-talkie helpers.
 *
 * The radio is live only: the microphone is captured in the browser, converted
 * to small mono PCM frames and sent over a Supabase Realtime broadcast channel
 * to the other end of the job. Nothing is written to storage or to the chat, so
 * a person who is not on the radio at that moment simply misses it.
 */
export const RADIO_SAMPLE_RATE = 16_000;
/** 100 ms at 16 kHz: small enough to feel live, large enough to stay cheap. */
export const RADIO_CHUNK_SAMPLES = 1_600;

export type RadioRole = "customer" | "tech";

export type RadioPayload = {
  from: RadioRole;
  seq: number;
  /** Base64 of signed 16-bit little-endian mono PCM at RADIO_SAMPLE_RATE. */
  pcm: string;
};

export function isRadioPayload(value: unknown): value is RadioPayload {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return (
    (p.from === "customer" || p.from === "tech") &&
    typeof p.seq === "number" &&
    typeof p.pcm === "string" &&
    p.pcm.length > 0
  );
}

/**
 * Stateful linear resampler. Keeps one sample of context across calls, so
 * chunk boundaries do not click when the input rate is not a whole multiple of
 * the output rate (44.1 kHz to 16 kHz, for example).
 */
export function makeResampler(inputRate: number, outputRate: number) {
  const step = inputRate / outputRate;
  let buffer = new Float32Array(0);
  let position = 0;

  return (input: Float32Array): Float32Array => {
    if (!input.length) return new Float32Array(0);
    const merged = new Float32Array(buffer.length + input.length);
    merged.set(buffer, 0);
    merged.set(input, buffer.length);

    const out: number[] = [];
    while (Math.floor(position) + 1 < merged.length) {
      const index = Math.floor(position);
      const fraction = position - index;
      out.push(merged[index] * (1 - fraction) + merged[index + 1] * fraction);
      position += step;
    }

    const drop = Math.min(Math.floor(position), merged.length - 1);
    buffer = merged.slice(drop);
    position -= drop;
    return Float32Array.from(out);
  };
}

/** Float samples in [-1, 1] to base64 signed 16-bit little-endian PCM. */
export function encodePcm16(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  let binary = "";
  const CHUNK = 0x2000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

/** Base64 signed 16-bit PCM back to Float samples in [-1, 1]. */
export function decodePcm16(base64: string): Float32Array {
  const binary = atob(base64);
  const length = binary.length >> 1;
  const bytes = new Uint8Array(length * 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  return samples;
}

/** Resample a whole block from one rate to another, keeping interpolation context. */
export function resampleBlock(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate) return input;
  return makeResampler(inputRate, outputRate)(input);
}
