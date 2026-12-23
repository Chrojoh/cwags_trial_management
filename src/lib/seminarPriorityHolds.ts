export type PriorityHold = { roundId: string; reservedSlots: number; released: boolean };
export type PriorityClaim = { verifiedSeminarAttendee: boolean; handlerKeyMatches: boolean; prioritySlotsUsed: number };

/** Decides only the hold path; ordinary capacity remains the existing system's job. */
export function decideSeminarPriorityHold(hold: PriorityHold | undefined, claim: PriorityClaim) {
  if (!hold || hold.released) return { priorityEligible: false, reason: 'no_active_hold' as const };
  if (!claim.verifiedSeminarAttendee) return { priorityEligible: false, reason: 'seminar_not_registered' as const };
  if (!claim.handlerKeyMatches) return { priorityEligible: false, reason: 'handler_mismatch' as const };
  if (claim.prioritySlotsUsed >= hold.reservedSlots) return { priorityEligible: false, reason: 'priority_hold_full' as const };
  return { priorityEligible: true, reason: 'priority_hold_available' as const };
}
