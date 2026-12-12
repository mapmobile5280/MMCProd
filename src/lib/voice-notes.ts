/**
 * Voice notes for the walkie-talkie.
 *
 * A clip is stored in Supabase Storage and the chat row carries a short token
 * instead of text: `voice:<path>|<seconds>`. The chat already lists rows in
 * order, so a voice note needs no table of its own, and the body stays far
 * below the 2000 character message limit.
 */
export const VOICE_BUCKET = "booking-voice";
export const VOICE_PREFIX = "voice:";
/** Five megabytes is about a minute of speech in the browser's default codec. */
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
/** Long enough for "gate code is 4412", short enough to stay a walkie-talkie. */
export const MAX_VOICE_SECONDS = 30;
/** Below this a clip holds no speech, only a codec header. */
export const MIN_VOICE_BYTES = 800;

/**
 * The browsers we record in send one of these. Anything else is refused, so a
 * caller cannot store a document under an audio name.
 */
export const ALLOWED_AUDIO_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/aac",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/m4a",
  "audio/x-m4a",
];

/** The type only, without the `;codecs=` part, lower-cased. */
export function audioTypeOf(raw: string | null | undefined) {
  return String(raw || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

export function isAllowedAudioType(raw: string | null | undefined) {
  return ALLOWED_AUDIO_TYPES.includes(audioTypeOf(raw));
}

export type VoiceNote = { path: string; seconds: number };

export function voiceBody(path: string, seconds: number) {
  return `${VOICE_PREFIX}${path}|${Math.max(1, Math.round(seconds))}`;
}

/** Returns null for an ordinary text message, so one renderer handles both. */
export function parseVoiceBody(body: string): VoiceNote | null {
  if (!body.startsWith(VOICE_PREFIX)) return null;
  const [path, rawSeconds] = body.slice(VOICE_PREFIX.length).split("|");
  if (!path) return null;
  const seconds = Number(rawSeconds);
  return { path, seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0 };
}

/** The file extension for the storage object's name, one per allowed type. */
const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/aac": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
};

export function audioExtension(mimeType: string | null | undefined) {
  return AUDIO_EXTENSIONS[audioTypeOf(mimeType)] ?? "webm";
}

/** A path is `<bookingId>/<file>` and must never climb out of its folder. */
export function isSafeVoicePath(bookingId: string, path: string) {
  return (
    path.startsWith(`${bookingId}/`) &&
    !path.includes("..") &&
    !path.includes("\\") &&
    path.length < 200
  );
}
