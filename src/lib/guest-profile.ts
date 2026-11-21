import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Turns a guest booking into the pieces a real profile needs.
 *
 * A guest's "profile" is the booking record itself: contact details, vehicle and
 * service address. Converting is optional, so nothing here runs until the
 * customer has proven the address with a magic link.
 */
export interface GuestBookingFacts {
  id: string;
  vehicle_year?: number | string | null;
  vehicle_make?: string | null;
  vehicle_model?: string | null;
  service_address?: string | null;
}

export interface VehicleInput {
  year: number | null;
  make: string;
  model: string;
}

export interface AddressInput {
  street: string;
  city: string;
  state: string;
  zip_code: string;
  label: string;
}

export function vehicleFromBooking(booking: GuestBookingFacts): VehicleInput | null {
  const make = (booking.vehicle_make || "").trim();
  const model = (booking.vehicle_model || "").trim();
  if (!make && !model) return null;

  const parsedYear = Number(booking.vehicle_year);
  const year = Number.isInteger(parsedYear) && parsedYear > 1900 ? parsedYear : null;

  return { year, make, model };
}

/**
 * Parses the free-text service address into the address book's columns.
 * Returns null when there is nothing worth saving rather than inventing a row.
 */
export function addressFromBooking(booking: GuestBookingFacts): AddressInput | null {
  const raw = (booking.service_address || "").trim();
  if (!raw) return null;

  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const [street, ...rest] = parts;
  const tail = rest[rest.length - 1] || "";
  const stateZip = tail.match(/^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);

  const city = (stateZip ? rest.slice(0, -1) : rest).join(", ").trim();

  return {
    street,
    city,
    state: stateZip ? stateZip[1].toUpperCase() : "",
    zip_code: stateZip ? stateZip[2] : "",
    label: "Service address",
  };
}

function vehicleKey(vehicle: { year?: number | null; make?: string | null; model?: string | null }) {
  return [
    String(vehicle.year ?? "").trim(),
    (vehicle.make || "").trim().toLowerCase(),
    (vehicle.model || "").trim().toLowerCase(),
  ].join("|");
}

function addressKey(address: {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
}) {
  return [address.street, address.city, address.state, address.zip_code]
    .map((value) => (value || "").trim().toLowerCase())
    .join("|");
}

/**
 * Copies the vehicle and address from converted guest bookings into the new
 * account, skipping anything it already has. Best effort: a failure here must
 * not undo a successful claim.
 */
export async function promoteGuestBookings(
  client: SupabaseClient,
  { userId, bookings }: { userId: string; bookings: GuestBookingFacts[] }
): Promise<{ vehicles: number; addresses: number }> {
  const result = { vehicles: 0, addresses: 0 };
  if (!userId || bookings.length === 0) return result;

  const [{ data: existingVehicles, error: vehicleReadError }, { data: existingAddresses, error: addressReadError }] =
    await Promise.all([
      client.from("vehicles").select("year, make, model").eq("user_id", userId),
      client.from("addresses").select("street, city, state, zip_code").eq("user_id", userId),
    ]);

  if (vehicleReadError || addressReadError) {
    console.error("promoteGuestBookings read error:", vehicleReadError || addressReadError);
    return result;
  }

  const knownVehicles = new Set((existingVehicles || []).map(vehicleKey));
  const knownAddresses = new Set((existingAddresses || []).map(addressKey));

  const vehicleRows: Array<VehicleInput & { user_id: string }> = [];
  const addressRows: Array<AddressInput & { user_id: string }> = [];

  for (const booking of bookings) {
    const vehicle = vehicleFromBooking(booking);
    if (vehicle) {
      const key = vehicleKey(vehicle);
      if (!knownVehicles.has(key)) {
        knownVehicles.add(key);
        vehicleRows.push({ ...vehicle, user_id: userId });
      }
    }

    const address = addressFromBooking(booking);
    if (address) {
      const key = addressKey(address);
      if (!knownAddresses.has(key)) {
        knownAddresses.add(key);
        addressRows.push({ ...address, user_id: userId });
      }
    }
  }

  if (vehicleRows.length > 0) {
    const { error } = await client.from("vehicles").insert(vehicleRows);
    if (error) console.error("promoteGuestBookings vehicle insert error:", error);
    else result.vehicles = vehicleRows.length;
  }

  if (addressRows.length > 0) {
    const { error } = await client.from("addresses").insert(addressRows);
    if (error) console.error("promoteGuestBookings address insert error:", error);
    else result.addresses = addressRows.length;
  }

  return result;
}
