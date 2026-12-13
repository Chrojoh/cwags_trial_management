/**
 * Round numbers retain their numeric .5 reset values in storage so sorting,
 * export column order, and all existing calculations remain unchanged.
 * This helper is only for human-facing text.
 */
export const isResetRoundNumber = (roundNumber: number | null | undefined): boolean => {
  const value = Number(roundNumber);
  return Number.isFinite(value) && Math.abs(value - Math.floor(value) - 0.5) < 0.000001;
};

export const formatRoundLabel = (roundNumber: number | null | undefined): string => {
  const value = Number(roundNumber);
  if (!Number.isFinite(value) || value <= 0) return 'Round 1';
  if (isResetRoundNumber(value)) return `Round ${Math.floor(value)} Reset`;
  return `Round ${Number.isInteger(value) ? value : value}`;
};
