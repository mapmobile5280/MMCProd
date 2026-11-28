import { POST as handler } from "@/app/api/admin/staff/en-route-job/route";
import { forwardJobAction, type JobActionParams } from "@/lib/tech-job-route";

export const dynamic = "force-dynamic";

/** Technician-facing path for "on my way". Authorisation happens in the handler. */
export async function POST(request: Request, { params }: JobActionParams) {
  const { bookingId } = await params;
  return forwardJobAction(request, bookingId, handler);
}
