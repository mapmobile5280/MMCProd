import { NextResponse } from 'next/server';
import { canActForOtherStaff, requireStaff } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { logAudit } from '@/lib/audit-logger';

import { ARRIVAL_BUTTON_RADIUS_MILES } from "@/lib/tech-tracking";

function distanceMiles(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const radius = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function POST(request: Request) {
  const auth = await requireStaff(request, { permission: "tech.jobs.update" });
  if ('response' in auth) return auth.response;

  try {
    const { bookingId, techId, techLat, techLon } = await request.json();

    if (!bookingId || !techId) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    if (!canActForOtherStaff(auth.session) && techId !== auth.session.userId) {
      return NextResponse.json(
        { error: 'You can only confirm arrival for your own jobs.' },
        { status: 403 }
      );
    }

    const { data: booking, error } = await supabaseAdmin
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .single();

    if (error || !booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    if (booking.assigned_tech_id !== techId) {
      return NextResponse.json(
        { error: 'This job is not assigned to you.' },
        { status: 403 }
      );
    }

    if (booking.status !== 'confirmed') {
      return NextResponse.json(
        { error: 'This job is not in the en-route stage.' },
        { status: 400 }
      );
    }

    let arrivalDistance: number | null = null;
    if (
      Number.isFinite(Number(techLat)) &&
      Number.isFinite(Number(techLon)) &&
      booking.latitude &&
      booking.longitude
    ) {
      arrivalDistance = distanceMiles(
        Number(techLat),
        Number(techLon),
        Number(booking.latitude),
        Number(booking.longitude)
      );

      if (arrivalDistance > ARRIVAL_BUTTON_RADIUS_MILES) {
        return NextResponse.json(
          {
            error: `You are still ${arrivalDistance.toFixed(2)} miles away. Arrival unlocks within ${ARRIVAL_BUTTON_RADIUS_MILES} miles.`,
            distanceMiles: arrivalDistance,
          },
          { status: 403 }
        );
      }
    }

    const now = new Date().toISOString();
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('bookings')
      .update({
        metadata: {
          ...(booking.metadata || {}),
          job_phase: 'arrived',
          arrived_at: now,
          arrival_distance_miles:
            arrivalDistance === null
              ? null
              : Math.round(arrivalDistance * 100) / 100,
        },
        updated_at: now,
      })
      .eq('id', bookingId)
      .select()
      .single();

    if (updateError) throw updateError;

    await supabaseAdmin
      .from('profiles')
      .update({ tech_status: 'deployed' })
      .eq('id', techId);

    await logAudit({
      client: supabaseAdmin,
      action: 'UPDATE_BOOKING',
      entityType: 'booking',
      entityId: bookingId,
      metadata: {
        type: 'tech_arrived',
        tech_id: techId,
        distance_miles: arrivalDistance,
        arrived_at: now,
      },
    });

    return NextResponse.json({
      success: true,
      booking: updated,
      distanceMiles: arrivalDistance,
      message: 'Arrival confirmed. Start the installation when ready.',
    });
  } catch (error: any) {
    console.error('Arrive Job Error:', error);
    return NextResponse.json(
      { error: error?.message || 'Could not confirm arrival' },
      { status: 500 }
    );
  }
}
