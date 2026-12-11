/**
 * Location permission for the technician's own device.
 *
 * The customer map is only as good as the phone in the van, and every platform
 * asks for location in its own way: Android Chrome, desktop Chrome and Edge,
 * Firefox, and Safari on iPhone and Mac. This module answers three questions in
 * one place — can this device share location at all, has the technician allowed
 * it, and what exactly do they tap to change it.
 *
 * Safe on the client only: it reads `navigator` and `window`.
 */

export type GeoPermission =
  | "checking"
  | "unsupported"
  | "insecure"
  | "prompt"
  | "granted"
  | "denied";

export type GeoPlatform = "ios" | "android" | "desktop";

/** Which set of instructions to show. */
export function detectPlatform(userAgent = ""): GeoPlatform {
  const ua = userAgent || (typeof navigator === "undefined" ? "" : navigator.userAgent);
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // iPadOS 13+ reports a desktop user agent; a touch screen is the tell.
  if (/Macintosh/i.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1) {
    return "ios";
  }
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

/**
 * Browsers only share location on a secure page. `localhost` counts as secure,
 * a plain http address on the shop network does not — and that is the single
 * most common reason a technician's dot never moves.
 */
export function isSecureGeoContext(): boolean {
  if (typeof window === "undefined") return false;
  return window.isSecureContext !== false;
}

export function geoSupported(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.geolocation);
}

/**
 * The current permission, without prompting.
 *
 * Safari has no Permissions API for geolocation, so it reports "prompt" until
 * the technician actually answers a prompt. That is honest: the card then asks.
 */
export async function readGeoPermission(): Promise<GeoPermission> {
  if (!geoSupported()) return "unsupported";
  if (!isSecureGeoContext()) return "insecure";

  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    if (!status) return "prompt";
    if (status.state === "granted") return "granted";
    if (status.state === "denied") return "denied";
    return "prompt";
  } catch {
    // No Permissions API (Safari): the only way to know is to ask.
    return "prompt";
  }
}

/**
 * Asks the device for location. Must be called from a tap: iOS only shows the
 * prompt in response to a user gesture, and a prompt fired on page load is
 * ignored there.
 */
export function requestGeoPermission(timeoutMs = 15_000): Promise<GeoPermission> {
  if (!geoSupported()) return Promise.resolve("unsupported");
  if (!isSecureGeoContext()) return Promise.resolve("insecure");

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: GeoPermission) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const timer = setTimeout(() => finish("prompt"), timeoutMs);

    navigator.geolocation.getCurrentPosition(
      () => {
        clearTimeout(timer);
        finish("granted");
      },
      (error) => {
        clearTimeout(timer);
        // 1 = PERMISSION_DENIED. A timeout or an unavailable fix is not a
        // refusal, so the card keeps offering the button.
        finish(error.code === 1 ? "denied" : "prompt");
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

/** The exact taps for the device in hand. */
export function permissionHelp(platform: GeoPlatform): { title: string; steps: string[] } {
  if (platform === "ios") {
    return {
      title: "Turn location on for Safari or Chrome on iPhone",
      steps: [
        "Open Settings, then Privacy & Security, then Location Services.",
        "Make sure Location Services is on, then tap Safari (or Chrome).",
        "Choose “While Using the App”.",
        "Come back here and tap Allow location again.",
      ],
    };
  }
  if (platform === "android") {
    return {
      title: "Turn location on for Chrome on Android",
      steps: [
        "Tap the lock or tune icon beside the address bar.",
        "Tap Permissions, then Location.",
        "Choose Allow, then reload this page.",
        "If Chrome has no location permission at all, open Android Settings, Apps, Chrome, Permissions, Location and allow it.",
      ],
    };
  }
  return {
    title: "Turn location on for this browser",
    steps: [
      "Click the lock or tune icon beside the address bar.",
      "Open Site settings (or Permissions), then Location.",
      "Choose Allow, then reload this page.",
      "On Firefox, clear the blocked permission for this site first.",
    ],
  };
}
