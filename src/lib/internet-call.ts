import {
  decodePcm16,
  encodePcm16,
  makeResampler,
  type RadioRole,
} from "@/lib/live-radio";

/**
 * In-app internet call.
 *
 * A call rings the other end of the job over the same HMAC-guarded Supabase
 * Realtime channel as the walkie-talkie, on its own topic suffix so the two
 * never hear each other. Once both ends answer, test or type to each other:
 * the microphone is captured in the browser, converted to mono PCM frames and
 * relayed over the internet. No phone number, no dialer and nothing stored.
 */
export const CALL_RING_INTERVAL_MS = 2_000;
export const CALL_RING_TIMEOUT_MS = 35_000;
/** A call stops itself after this long, so one call cannot run up data or messages. */
export const CALL_MAX_SECONDS = 10 * 60;
/** Speech-only rate: half the radio's data for the same 100 ms frames. */
export const CALL_SAMPLE_RATE = 8_000;
export const CALL_CHUNK_SAMPLES = 800;

/** The call runs on its own topic so the push-to-talk radio stays separate. */
export function callTopic(radioChannel: string) {
  return `${radioChannel}:call`;
}

export function newCallId(role: RadioRole) {
  return `${role}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Who started the call, so the technician can tell the office from the customer. */
export type CallCaller = "customer" | "office";

export type CallEvent = {
  callId: string;
  from: RadioRole;
  reason?: string;
  caller?: CallCaller;
};

export function callEvent(value: unknown): CallEvent | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as Record<string, unknown>;
  if (typeof payload.callId !== "string" || !payload.callId) return null;
  if (payload.from !== "customer" && payload.from !== "tech") return null;
  return {
    callId: payload.callId,
    from: payload.from,
    reason: typeof payload.reason === "string" ? payload.reason : undefined,
    caller: payload.caller === "office" ? "office" : payload.caller === "customer" ? "customer" : undefined,
  };
}

export type CallAudioPayload = {
  callId: string;
  from: RadioRole;
  seq: number;
  /** Base64 of signed 16-bit little-endian mono PCM at CALL_SAMPLE_RATE. */
  pcm: string;
};

export function isCallAudioPayload(value: unknown): value is CallAudioPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return (
    typeof payload.callId === "string" &&
    payload.callId.length > 0 &&
    (payload.from === "customer" || payload.from === "tech") &&
    typeof payload.seq === "number" &&
    typeof payload.pcm === "string" &&
    payload.pcm.length > 0
  );
}

/**
 * Browser audio for one internet call: captures the microphone, streams framed
 * PCM to the other end and plays their frames back with a small jitter buffer.
 * One engine is created per call and disposed when the call ends.
 */
export class CallAudioEngine {
  private ctx: AudioContext | null = null;
  private playResampler: ((input: Float32Array) => Float32Array) | null = null;
  private playTime = 0;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private pending = new Float32Array(0);
  private sending: { callId: string; from: RadioRole; seq: number } | null = null;
  private lastSeq: Record<string, number> = {};
  private disposed = false;

  constructor(private readonly send: (payload: CallAudioPayload) => void) {}

  /**
   * Open the audio context and microphone. Call this inside the tap so mobile
   * browsers let sound start and ask for the microphone right away.
   */
  async arm(): Promise<void> {
    if (this.disposed) throw new Error("Call ended");
    if (typeof window === "undefined") throw new Error("This browser cannot play or record sound.");
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("This browser cannot play or record sound.");
      const ctx = new Ctor();
      this.ctx = ctx;
      this.playResampler = makeResampler(CALL_SAMPLE_RATE, ctx.sampleRate);
      this.playTime = 0;
    }
    if (this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => undefined);
    }
    if (this.stream) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("This browser cannot use the microphone.");
    }
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.disposed || !this.ctx) {
      mic.getTracks().forEach((track) => track.stop());
      throw new Error("Call ended");
    }
    this.stream = mic;
    const ctx = this.ctx;
    const source = ctx.createMediaStreamSource(mic);
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    const resampler = makeResampler(ctx.sampleRate, CALL_SAMPLE_RATE);
    this.pending = new Float32Array(0);

    processor.onaudioprocess = (event) => {
      if (!this.sending) return;
      const input = event.inputBuffer.getChannelData(0).slice();
      const down = resampler(input);
      if (!down.length) return;
      const merged = new Float32Array(this.pending.length + down.length);
      merged.set(this.pending, 0);
      merged.set(down, this.pending.length);
      let offset = 0;
      while (merged.length - offset >= CALL_CHUNK_SAMPLES) {
        const chunk = merged.slice(offset, offset + CALL_CHUNK_SAMPLES);
        offset += CALL_CHUNK_SAMPLES;
        if (this.sending) {
          this.send({
            callId: this.sending.callId,
            from: this.sending.from,
            seq: this.sending.seq++,
            pcm: encodePcm16(chunk),
          });
        }
      }
      this.pending = merged.slice(offset);
    };

    source.connect(processor);
    processor.connect(sink);
    sink.connect(ctx.destination);
    this.source = source;
    this.processor = processor;
    this.sink = sink;
  }

  /** Start sending the microphone for this call (called when the call connects). */
  go(callId: string, from: RadioRole) {
    this.sending = { callId, from, seq: 0 };
    this.lastSeq = {};
    this.playTime = 0;
    this.pending = new Float32Array(0);
  }

  /** Play one audio frame from the other end, skipping late or duplicate frames. */
  async receive(payload: CallAudioPayload, myRole: RadioRole) {
    if (payload.from === myRole) return;
    const last = this.lastSeq[payload.from] ?? -1;
    if (payload.seq <= last) return;
    this.lastSeq[payload.from] = payload.seq;
    try {
      const ctx = this.ctx;
      if (!ctx || ctx.state !== "running") return;
      const pcm = decodePcm16(payload.pcm);
      if (!pcm.length) return;
      const resampled = this.playResampler
        ? this.playResampler(pcm)
        : makeResampler(CALL_SAMPLE_RATE, ctx.sampleRate)(pcm);
      if (!resampled.length) return;
      const buffer = ctx.createBuffer(1, resampled.length, ctx.sampleRate);
      buffer.getChannelData(0).set(resampled);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const now = ctx.currentTime;
      let start = Math.max(now + 0.12, this.playTime);
      // Fell behind (network gap) or queued far ahead: restart the small jitter buffer.
      if (this.playTime < now - 0.02 || start > now + 0.7) start = now + 0.12;
      source.start(start);
      this.playTime = start + buffer.duration;
    } catch {
      /* a broken frame is skipped; live audio does not retry */
    }
  }

  /** Stop capturing the microphone and sending audio. */
  stop() {
    this.sending = null;
    if (this.processor) {
      this.processor.onaudioprocess = null;
      try {
        this.processor.disconnect();
      } catch {
        /* already gone */
      }
      this.processor = null;
    }
    try {
      this.source?.disconnect();
    } catch {
      /* already gone */
    }
    this.source = null;
    try {
      this.sink?.disconnect();
    } catch {
      /* already gone */
    }
    this.sink = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.pending = new Float32Array(0);
  }

  dispose() {
    this.disposed = true;
    this.stop();
    const ctx = this.ctx;
    this.ctx = null;
    this.playResampler = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
