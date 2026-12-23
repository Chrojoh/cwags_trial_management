export type SeminarPackageSelection = {
  id: string;
  classId: string;
  className: string;
  fee: number;
  entryType?: 'regular' | 'feo';
  status?: string | null;
};

export type SeminarPackageOffer = {
  enabled: boolean;
  registeredHandlerSeat: boolean;
  /** The current offer is normally earned by entering every offered round. */
  qualificationMode?: 'all_eligible_rounds' | 'minimum_runs';
  /** Number of currently offered rounds when qualificationMode is all_eligible_rounds. */
  eligibleRoundCount?: number;
  /** Retained for an explicitly configured minimum-runs offer. */
  requiredRunCount?: number;
  remainingFeeDiscountPercent: number;
};

const activeSelection = (status?: string | null) =>
  !['waitlisted', 'withdrawn', 'cancelled', 'deleted'].includes((status || 'entered').toLowerCase());

/**
 * One free active run per class is applied first. If the handler then meets
 * every offered round (or an explicitly configured minimum), the percentage
 * discount applies only to the remaining active run fees. FEO selections
 * participate exactly like Regular selections when the host enables this package.
 */
export function calculateSeminarPackagePricing(
  offer: SeminarPackageOffer,
  selections: SeminarPackageSelection[],
) {
  const active = selections.filter((selection) => activeSelection(selection.status));
  const subtotal = active.reduce((sum, selection) => sum + Math.max(0, selection.fee || 0), 0);
  if (!offer.enabled || !offer.registeredHandlerSeat) {
    return { activeRunCount: active.length, subtotal, freeSelectionIds: [] as string[], freeClassDiscount: 0, thresholdDiscount: 0, totalDiscount: 0, thresholdMet: false, remainingSubtotal: subtotal };
  }

  const highestByClass = new Map<string, SeminarPackageSelection>();
  for (const selection of active) {
    const current = highestByClass.get(selection.classId);
    if (!current || selection.fee > current.fee || (selection.fee === current.fee && selection.id.localeCompare(current.id) < 0)) {
      highestByClass.set(selection.classId, selection);
    }
  }
  const freeSelections = [...highestByClass.values()];
  const freeClassDiscount = freeSelections.reduce((sum, selection) => sum + Math.max(0, selection.fee || 0), 0);
  const remainingSubtotal = Math.max(0, subtotal - freeClassDiscount);
  const requiredRunCount = offer.qualificationMode === 'all_eligible_rounds'
    ? Math.max(1, Math.floor(offer.eligibleRoundCount || 1))
    : Math.max(1, Math.floor(offer.requiredRunCount || 1));
  const thresholdMet = active.length >= requiredRunCount;
  const thresholdDiscount = thresholdMet
    ? Math.min(remainingSubtotal, remainingSubtotal * Math.max(0, Math.min(100, offer.remainingFeeDiscountPercent || 0)) / 100)
    : 0;
  return {
    activeRunCount: active.length,
    requiredRunCount,
    subtotal,
    freeSelectionIds: freeSelections.map((selection) => selection.id),
    freeClassDiscount,
    thresholdMet,
    remainingSubtotal,
    thresholdDiscount,
    totalDiscount: freeClassDiscount + thresholdDiscount,
  };
}
