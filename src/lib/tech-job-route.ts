/**
 * Shared plumbing for `/api/tech/jobs/[bookingId]/<action>`.
 *
 * The technician job actions used to live under `/api/admin/staff/*`, which
 * mislabelled them: a technician is not an admin, and the URL made the
 * permission boundary hard to reason about. The handlers stay where they are
 * (admin tooling still imports several of them) and these routes forward to
 * them with the job id taken from the path.
 *
 * The path wins over the body on purpose: a caller can only act on the job its
 * URL names, so a body `bookingId` can no longer redirect the mutation.
 */
export async function forwardJobAction(
  request: Request,
  bookingId: string,
  handler: (request: Request) => Promise<Response>
): Promise<Response> {
  const body = await request.json().catch(() => ({}));

  const forwarded = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: JSON.stringify({ ...(body ?? {}), bookingId }),
  });

  return handler(forwarded);
}

export type JobActionParams = { params: Promise<{ bookingId: string }> };
