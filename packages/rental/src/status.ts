/** The states of a booking. Phase 2 uses request, confirmed and cancelled; out, returned and closed come with the hand-over (phase 3). */
export const BOOKING_STATUSES = ["request", "confirmed", "out", "returned", "closed", "cancelled"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
/** A booking in one of these holds its items: the availability check counts it. */
export const HOLDING: readonly BookingStatus[] = ["request", "confirmed", "out"];
