// The reschedule endpoint and the booking edit endpoint are the same server
// action: moving an appointment is one part of a customer's edit. Kept so any
// existing caller of /reschedule keeps working.
export { POST } from "../edit/route";
