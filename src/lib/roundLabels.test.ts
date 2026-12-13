import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRoundLabel, isResetRoundNumber } from './roundLabels';

test('formats half-round reset values without changing their sort values', () => {
  const storedOrder = [1, 1.5, 2, 2.5, 3].sort((a, b) => a - b);
  assert.deepEqual(storedOrder, [1, 1.5, 2, 2.5, 3]);
  assert.deepEqual(storedOrder.map(formatRoundLabel), [
    'Round 1', 'Round 1 Reset', 'Round 2', 'Round 2 Reset', 'Round 3',
  ]);
});

test('does not mark ordinary decimal-like values as resets', () => {
  assert.equal(isResetRoundNumber(1), false);
  assert.equal(isResetRoundNumber(2.25), false);
  assert.equal(formatRoundLabel(undefined), 'Round 1');
});
