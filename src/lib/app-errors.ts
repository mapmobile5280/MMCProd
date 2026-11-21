import { supabaseAdmin } from "./supabase-admin";

/**
 * Records an error in public.app_errors so failures on the money paths are
 * visible after the fact instead of scrolling past in a worker log.
 */
export async function recordAppError(
  message: string,
  options: { stack?: string | null; url?: string | null; context?: Record<string, unknown> } = {}
) {
  try {
    await supabaseAdmin.from("app_errors").insert({
      message: String(message).slice(0, 1000),
      stack: options.stack ? String(options.stack).slice(0, 4000) : null,
      url: options.url ? String(options.url).slice(0, 500) : null,
      context: options.context ?? {},
    });
  } catch (error) {
    console.error("Could not record application error:", error);
  }
}
