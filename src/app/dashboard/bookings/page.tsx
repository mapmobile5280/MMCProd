import { redirect } from "next/navigation";

/**
 * Bookings used to be a second copy of the job list. Every booking now lives
 * in /dashboard/jobs, so old links and bookmarks land there.
 */
export default function BookingsPage() {
  redirect("/dashboard/jobs");
}
