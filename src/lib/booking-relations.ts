/**
 * Booking relationships are resolved with explicit lookups instead of
 * PostgREST embedded selects (`service:service_id(...)`). The bookings table
 * has no declared foreign keys for service_id / vehicle_id / address_id /
 * assigned_tech_id, so embedded selects fail with PGRST200 and the whole
 * booking lookup returns "not found".
 */

type AnyDbClient = {
  from: (table: string) => any;
};

export interface BookingWithRelations {
  [key: string]: any;
  service: any | null;
  vehicle: any | null;
  address: any | null;
  assigned_tech: any | null;
}

export async function attachBookingRelations(
  db: AnyDbClient,
  bookings: Record<string, any>[]
): Promise<BookingWithRelations[]> {
  if (bookings.length === 0) return [];

  const idsFor = (column: string) =>
    Array.from(new Set(bookings.map((booking) => booking[column]).filter(Boolean)));

  const serviceIds = idsFor("service_id");
  const vehicleIds = idsFor("vehicle_id");
  const addressIds = idsFor("address_id");
  const techIds = idsFor("assigned_tech_id");

  const [services, vehicles, addresses, techs] = await Promise.all([
    serviceIds.length
      ? db.from("services").select("*").in("id", serviceIds)
      : Promise.resolve({ data: [] }),
    vehicleIds.length
      ? db.from("vehicles").select("*").in("id", vehicleIds)
      : Promise.resolve({ data: [] }),
    addressIds.length
      ? db.from("addresses").select("*").in("id", addressIds)
      : Promise.resolve({ data: [] }),
    techIds.length
      ? db.from("profiles").select("id, full_name, map_id").in("id", techIds)
      : Promise.resolve({ data: [] }),
  ]);

  const mapRows = (rows: Record<string, any>[] | null | undefined) =>
    new Map((rows || []).map((row) => [row.id, row]));

  const serviceMap = mapRows(services?.data);
  const vehicleMap = mapRows(vehicles?.data);
  const addressMap = mapRows(addresses?.data);
  const techMap = mapRows(techs?.data);

  return bookings.map((booking) => ({
    ...booking,
    service: serviceMap.get(booking.service_id) ?? null,
    vehicle: vehicleMap.get(booking.vehicle_id) ?? null,
    address: addressMap.get(booking.address_id) ?? null,
    assigned_tech: techMap.get(booking.assigned_tech_id) ?? null,
  }));
}

export async function fetchBookingWithRelations(
  db: AnyDbClient,
  bookingId: string
): Promise<{ booking: BookingWithRelations | null; error: string | null }> {
  const { data: booking, error } = await db
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();

  if (error || !booking) {
    return { booking: null, error: error?.message || "Booking not found" };
  }

  const [serviceResult, vehicleResult, addressResult, techResult] = await Promise.all([
    booking.service_id
      ? db.from("services").select("*").eq("id", booking.service_id).maybeSingle()
      : Promise.resolve({ data: null }),
    booking.vehicle_id
      ? db.from("vehicles").select("*").eq("id", booking.vehicle_id).maybeSingle()
      : Promise.resolve({ data: null }),
    booking.address_id
      ? db.from("addresses").select("*").eq("id", booking.address_id).maybeSingle()
      : Promise.resolve({ data: null }),
    booking.assigned_tech_id
      ? db
          .from("profiles")
          .select("id, full_name, map_id")
          .eq("id", booking.assigned_tech_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    booking: {
      ...booking,
      service: serviceResult?.data ?? null,
      vehicle: vehicleResult?.data ?? null,
      address: addressResult?.data ?? null,
      assigned_tech: techResult?.data ?? null,
    },
    error: null,
  };
}
