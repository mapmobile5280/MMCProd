export interface Slot {
  time: string;
  available: boolean;
}

/**
 * Slots are read from the server because the bookings table is private by RLS.
 * A browser could not see other customers' appointments, which made every slot
 * look open. The API returns only the time labels and availability booleans.
 */
export async function getAvailableSlots(date: Date): Promise<Slot[]> {
  const dateKey = date.toISOString().split("T")[0];
  const response = await fetch(`/api/availability?date=${encodeURIComponent(dateKey)}`, {
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload?.error || "Failed to load availability");
  }

  return Array.isArray(payload?.slots) ? payload.slots : [];
}
