/**
 * Install view content for a completed job: the photos an installer added and
 * the note shown on the job card. It lives in bookings.metadata.install_view so
 * no schema change is needed, and every write preserves the other metadata keys
 * (seed_key, seeded, ...).
 */

export interface InstallView {
  notes?: string;
  photos: string[];
}

type WithMetadata = { metadata?: unknown };

const MAX_PHOTOS = 12;

export function readInstallView(booking: WithMetadata | null | undefined): InstallView {
  const meta = booking?.metadata;
  const raw =
    meta && typeof meta === "object"
      ? (meta as Record<string, unknown>).install_view
      : undefined;
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const notes =
    typeof record.notes === "string" && record.notes.trim()
      ? record.notes.trim()
      : undefined;

  const photos = Array.isArray(record.photos)
    ? record.photos
        .filter((photo): photo is string => typeof photo === "string")
        .map((photo) => photo.trim())
        .filter((photo) => photo.length > 0)
        .slice(0, MAX_PHOTOS)
    : [];

  return { notes, photos };
}

/** A copy of the booking metadata with the install view replaced. */
export function withInstallView(
  metadata: unknown,
  view: InstallView
): Record<string, unknown> {
  const base =
    metadata && typeof metadata === "object"
      ? { ...(metadata as Record<string, unknown>) }
      : {};

  const notes = view.notes?.trim();
  base.install_view = {
    ...(notes ? { notes } : {}),
    photos: view.photos.slice(0, MAX_PHOTOS),
  };

  return base;
}

export { MAX_PHOTOS };
