import { POST as handler } from "@/app/api/admin/staff/arrive-job/route";
import { forwardJobAction, type JobActionParams } from "@/lib/tech-job-route";

export const dynamic = "force-dynamic";

/** Technician-facing path for "arrive". Authorisation happens in the handler. */
export async function POST(request: Request, { params }: JobActionParams) {
  const { bookingId } = await params;
  return forwardJobAction(request, bookingId, handler);
}
