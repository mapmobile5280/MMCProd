import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { MAX_PHOTOS, readInstallView, withInstallView } from "@/lib/install-view";

const MAX_BYTES = 8 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

/** Uploads one install photo for a job and appends it to that job's card. */
export async function POST(request: Request) {
  const staff = await requireStaff(request, { permission: "install_views.manage" });
  if ("response" in staff) return staff.response;

  const form = await request.formData().catch(() => null);
  const bookingId = String(form?.get("bookingId") ?? "");
  const file = form?.get("file");

  if (!bookingId) {
    return NextResponse.json({ error: "bookingId is required" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A photo file is required" }, { status: 400 });
  }
  const extension = EXTENSIONS[file.type];
  if (!extension) {
    return NextResponse.json(
      { error: "Use a JPEG, PNG, WebP or AVIF image" },
      { status: 400 }
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Image is larger than 8 MB" }, { status: 413 });
  }

  const { data: booking, error } = await supabaseAdmin
    .from("bookings")
    .select("id, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!booking) {
    return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  }

  const current = readInstallView(booking);
  if (current.photos.length >= MAX_PHOTOS) {
    return NextResponse.json(
      { error: `A card can hold ${MAX_PHOTOS} photos` },
      { status: 400 }
    );
  }

  const path = `${bookingId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
  const bytes = new Uint8Array(await file.arrayBuffer());

  const { error: uploadError } = await supabaseAdmin.storage
    .from("install-views")
    .upload(path, bytes, { contentType: file.type, cacheControl: "3600" });

  if (uploadError) {
    return NextResponse.json({ error: uploadError.message }, { status: 500 });
  }

  const { data: publicUrl } = supabaseAdmin.storage
    .from("install-views")
    .getPublicUrl(path);

  const view = {
    notes: current.notes,
    photos: [...current.photos, publicUrl.publicUrl],
  };
  const metadata = withInstallView(booking.metadata, view);

  const { error: updateError } = await supabaseAdmin
    .from("bookings")
    .update({ metadata })
    .eq("id", bookingId);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  return NextResponse.json({
    url: publicUrl.publicUrl,
    installView: readInstallView({ metadata }),
  });
}
