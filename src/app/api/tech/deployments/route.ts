import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * The deployment board, read for the technician who is signed in.
 *
 * The hub used to query `bookings` straight from the browser with the anon key.
 * That cannot work for a map-ID technician: `bookings_select` is granted to
 * `authenticated` only, so an anonymous client sees zero rows and the board looks
 * empty. The hub session token is not a Supabase session, so the read has to
 * happen on the server, where the token is verified and the query runs as the
 * service role.
 *
 * Only the technician's own assignments and the unclaimed, paid jobs are
 * returned, and the profile is trimmed to what the hub renders.
 */
export async function GET(request: Request) {
  const auth = await requireStaff(request, { permission: "tech.access" });
  if ("response" in auth) return auth.response;

  const techId = auth.session.userId;

  try {
    const [{ data: profile }, { data: mine }, { data: available }] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id, map_id, full_name, role, tech_status, phone_number, customer_number, status")
        .eq("id", techId)
        .maybeSingle(),
      supabaseAdmin
        .from("bookings")
        .select("*")
        .eq("assigned_tech_id", techId)
        .in("status", ["confirmed", "in_progress"])
        .in("payment_status", ["paid", "partial"])
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("bookings")
        .select("*")
        .in("status", ["confirmed", "pending"])
        .in("payment_status", ["paid", "partial"])
        .is("assigned_tech_id", null)
        .order("created_at", { ascending: false }),
    ]);

    const rows = [...(mine || []), ...(available || [])];

    // bookings declares no foreign keys, so the related rows are fetched by id
    // instead of through PostgREST embeds (those fail outright without FKs).
    const serviceIds = [...new Set(rows.map((r: any) => r.service_id).filter(Boolean))];
    const vehicleIds = [...new Set(rows.map((r: any) => r.vehicle_id).filter(Boolean))];
    const addressIds = [...new Set(rows.map((r: any) => r.address_id).filter(Boolean))];

    const [services, vehicles, addresses] = await Promise.all([
      serviceIds.length
        ? supabaseAdmin.from("services").select("id, name").in("id", serviceIds)
        : Promise.resolve({ data: [] as any[] }),
      vehicleIds.length
        ? supabaseAdmin.from("vehicles").select("id, make, model, year, type").in("id", vehicleIds)
        : Promise.resolve({ data: [] as any[] }),
      addressIds.length
        ? supabaseAdmin.from("addresses").select("id, street, city, state").in("id", addressIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const serviceById = new Map((services.data || []).map((s: any) => [s.id, { name: s.name }]));
    const vehicleById = new Map((vehicles.data || []).map((v: any) => [v.id, v]));
    const addressById = new Map((addresses.data || []).map((a: any) => [a.id, a]));

    const decorate = (rowsIn: any[] | null) =>
      (rowsIn || []).map((row) => ({
        ...row,
        service: row.service_id ? serviceById.get(row.service_id) ?? null : null,
        vehicle: row.vehicle_id ? vehicleById.get(row.vehicle_id) ?? null : null,
        address: row.address_id ? addressById.get(row.address_id) ?? null : null,
      }));

    return NextResponse.json(
      {
        profile: profile ?? null,
        mine: decorate(mine),
        available: decorate(available),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    console.error("Deployment feed failed:", err);
    return NextResponse.json({ error: err?.message || "Could not load deployments" }, { status: 500 });
  }
}
