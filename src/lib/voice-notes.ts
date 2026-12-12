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

/** The file extension the browser recorded, for the storage object's name. */
export function audioExtension(mimeType: string | null | undefined) {
  const type = String(mimeType || "").toLowerCase();
  if (type.includes("mp4") || type.includes("aac")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "webm";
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
