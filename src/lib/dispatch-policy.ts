/**
 * Dispatch policy numbers, in one place.
 *
 * These decide who may claim a job and when. They used to live inline in the
 * accept handler, so the same threshold appeared as a bare number in the check,
 * in the error a technician reads, and in a log line — three chances to drift.
 */

/** How far from the customer a technician may claim a job. */
export const ACCEPT_RANGE_MILES = 15;

/** How long before the appointment a claim may be made. */
export const ARRIVAL_BUFFER_MINUTES = 30;

/** How close to finishing their current install a deployed technician must be. */
export const COMPLETION_WINDOW_MINUTES = 30;

/** Assumed length of a job whose real duration is not recorded. */
export const DEFAULT_JOB_HOURS = 2;

/** The grace period a deployed technician gets after claiming another job. */
export const ACCEPT_GRACE_MINUTES = 15;

/** How long a technician is locked out of a job they declined. */
export const JOB_LOCKOUT_MINUTES = 20;
