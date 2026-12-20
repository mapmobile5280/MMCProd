import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";
import { normalizeJobIntake } from "@/lib/job-intake";

export const dynamic = "force-dynamic";

/**
 * Manually created jobs.
 *
 * GET  — the option lists the "New job" form needs (catalogue services and the
 *        technician roster), so opening the dialog is one request.
 * POST — validates and writes a job straight onto the deployment board.
 *
 * A manual job skips checkout, so it also skips the customer-side checks:
 * everything it needs is enforced by `normalizeJobIntake`, and the caller has to
 * be staff. Walk-in jobs have no customer account, so `user_id` stays null and
 * the address/vehicle rows are created without an owner.
 */
export async function GET(request: Request) {
  const auth = await requireStaff(request, { permission: "tech.access" });
  if ("response" in auth) return auth.response;

  const [{ data: services, error: servicesError }, { data: techs, error: techsError }] =
    await Promise.all([
      supabaseAdmin
        .from("services")
        .select("id, name, base_price, estimated_time, category")
        .eq("active", true)
        .order("name", { ascending: true }),
      supabaseAdmin
        .from("profiles")
        .select("id, full_name, map_id, role")
        .in("role", ["technician", "admin"])
        .is("staff_removed_at", null)
        .order("full_name", { ascending: true }),
    ]);

  if (servicesError || techsError) {
    return NextResponse.json(
      { error: (servicesError ?? techsError)?.message ?? "Could not load options" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      services: (services ?? []).map((service) => ({
        id: service.id,
        name: service.name,
        price: Number(service.base_price ?? 0),
        estimatedMinutes: service.estimated_time ?? null,
        category: service.category ?? null,
      })),
      technicians: (techs ?? []).map((tech) => ({
        id: tech.id,
        name: tech.full_name || "Technician",
        mapId: tech.map_id || "",
        role: tech.role,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const auth = await requireStaff(request, { permission: "tech.access" });
  if ("response" in auth) return auth.response;

  const body = await request.json().catch(() => ({}));
  const { errors, value } = normalizeJobIntake(body);

  if (!value) {
    return NextResponse.json(
      { error: "Some fields need attention.", fieldErrors: errors },
      { status: 400 }
    );
  }

  try {
    // Resolve the service: a catalogue entry, or a custom one-off line.
    let serviceId: string | null = value.serviceId;
    let serviceName = value.customServiceName ?? "Custom job";
    let estimatedMinutes = value.durationMinutes;

    if (serviceId) {
      const { data: service } = await supabaseAdmin
        .from("services")
        .select("id, name, estimated_time")
        .eq("id", serviceId)
        .maybeSingle();

      if (!service) {
        return NextResponse.json(
          { error: "That service no longer exists.", fieldErrors: [{ field: "serviceId", message: "Pick another service." }] },
          { status: 400 }
        );
      }

      serviceName = service.name;
      // A duration the technician left alone follows the catalogue estimate.
      const durationWasBlank =
        body?.durationMinutes === "" ||
        body?.durationMinutes === null ||
        body?.durationMinutes === undefined;
      if (durationWasBlank && service.estimated_time) {
        estimatedMinutes = service.estimated_time;
      }
    }

    const now = new Date();

    const { data: address, error: addressError } = await supabaseAdmin
      .from("addresses")
      .insert({
        user_id: null,
        street: value.street,
        city: value.city,
        state: value.state,
        zip_code: value.zipCode,
        label: "Service address",
      })
      .select("id")
      .single();

    if (addressError) throw addressError;

    const hasVehicle = Boolean(value.vehicleMake || value.vehicleModel || value.vehicleYear);
    let vehicleId: string | null = null;

    if (hasVehicle) {
      const { data: vehicle, error: vehicleError } = await supabaseAdmin
        .from("vehicles")
        .insert({
          user_id: null,
          year: value.vehicleYear,
          make: value.vehicleMake,
          model: value.vehicleModel,
          type: value.vehicleType,
        })
        .select("id")
        .single();

      if (vehicleError) throw vehicleError;
      vehicleId = vehicle.id;
    }

    const assignedTechId = value.assignmentMode === "tech" ? value.techId : null;

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .insert({
        user_id: null,
        service_id: serviceId,
        vehicle_id: vehicleId,
        address_id: address.id,
        booking_date: value.startIso,
        scheduled_time: value.time,
        status: "confirmed",
        payment_status: value.paymentStatus,
        payment_method: value.paymentMethod,
        total_amount: value.totalAmount,
        paid_amount: value.paidAmount,
        service_address: [value.street, value.city, value.state, value.zipCode]
          .filter(Boolean)
          .join(", "),
        latitude: value.latitude,
        longitude: value.longitude,
        customer_legal_name: value.customerLegalName,
        customer_preferred_name: value.customerPreferredName,
        customer_email: value.customerEmail,
        customer_number: value.customerPhone,
        tech_contact_phone: value.customerPhone,
        address_type: "residential",
        business_install_authorized: false,
        technician_notes: value.notes,
        assigned_tech_id: assignedTechId,
        // `bookings` has no assigned_at column; assignment time lives in metadata.
        metadata: {
          created_via: "tech_hub",
          manual_entry: true,
          entered_by: auth.session.userId,
          job_minutes: estimatedMinutes,
          // Assigned jobs wait as "accepted" until the technician heads out.
          job_phase: assignedTechId ? "accepted" : null,
          assignment_source: assignedTechId ? "manual" : value.assignmentMode,
          ...(assignedTechId
            ? { assigned_at: now.toISOString(), accepted_at: now.toISOString() }
            : {}),
        },
      })
      .select("id, booking_date, scheduled_time, assigned_tech_id, payment_status")
      .single();

    if (bookingError) throw bookingError;

    await logAudit({
      client: supabaseAdmin,
      // The service-role client has no session, so the actor must be named.
      performedBy: auth.session.userId,
      action: "CREATE",
      entityType: "booking",
      entityId: booking.id,
      metadata: {
        type: "manual_job_created",
        service: serviceName,
        total: value.totalAmount,
        paid: value.paidAmount,
        payment_status: value.paymentStatus,
        assignment: value.assignmentMode,
        assigned_tech_id: assignedTechId,
        created_by: auth.session.userId,
      },
    });

    return NextResponse.json(
      {
        success: true,
        booking,
        message:
          value.assignmentMode === "auto"
            ? "Job created. It is on the board and auto-dispatch will pick it up inside 24 hours."
            : value.assignmentMode === "tech"
              ? "Job created and assigned."
              : "Job created and left unassigned on the board.",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Manual job creation failed:", error);
    return NextResponse.json(
      {
        error:
          (error as { message?: string } | null)?.message ||
          (error instanceof Error ? error.message : "Could not create the job."),
      },
      { status: 500 }
    );
  }
}
