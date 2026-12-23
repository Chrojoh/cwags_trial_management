import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSeminarPackagePricing } from './seminarPackagePricing';

const offer = { enabled: true, registeredHandlerSeat: true, qualificationMode: 'all_eligible_rounds' as const, eligibleRoundCount: 9, remainingFeeDiscountPercent: 50 };
const nineRuns = [
  ...['scent', 'rally', 'obedience'].flatMap((classId) => Array.from({ length: 3 }, (_, index) => ({ id: `${classId}-${index}`, classId, className: classId, fee: 20, status: 'entered' as const }))),
];

test('gives one free highest-priced active run in each class then halves the remainder after every offered round is entered', () => {
  const result = calculateSeminarPackagePricing(offer, nineRuns);
  assert.equal(result.freeClassDiscount, 60);
  assert.equal(result.thresholdDiscount, 60);
  assert.equal(result.totalDiscount, 120);
  assert.equal(result.thresholdMet, true);
});

test('treats the same named class on different trial days as one free-class group', () => {
  const twoDaySelections = [
    { id: 'patrol-day-1', classId: 'patrol-1', className: 'Patrol 1', fee: 25, status: 'entered' },
    { id: 'patrol-day-2', classId: 'patrol-1', className: 'Patrol 1', fee: 25, status: 'entered' },
    { id: 'ranger-day-1', classId: 'ranger-1', className: 'Ranger 1', fee: 25, status: 'entered' },
    { id: 'ranger-day-2', classId: 'ranger-1', className: 'Ranger 1', fee: 25, status: 'entered' },
  ];
  const result = calculateSeminarPackagePricing(
    { ...offer, eligibleRoundCount: 4 },
    twoDaySelections,
  );
  assert.equal(result.freeClassDiscount, 50);
  assert.equal(result.thresholdDiscount, 25);
  assert.equal(result.totalDiscount, 75);
  assert.deepEqual(result.freeSelectionIds, ['patrol-day-1', 'ranger-day-1']);
});

test('removes the 50 percent portion when a drop leaves fewer active runs than the current offered-round count', () => {
  const result = calculateSeminarPackagePricing(offer, nineRuns.slice(0, 8));
  assert.equal(result.freeClassDiscount, 60);
  assert.equal(result.thresholdDiscount, 0);
  assert.equal(result.totalDiscount, 60);
  assert.equal(result.thresholdMet, false);
});

test('counts FEO toward the threshold and allows it to receive the package benefit', () => {
  const result = calculateSeminarPackagePricing(offer, [...nineRuns.slice(0, 8), { id: 'feo', classId: 'scent', className: 'scent', fee: 10, entryType: 'feo', status: 'entered' }]);
  assert.equal(result.activeRunCount, 9);
  assert.equal(result.thresholdMet, true);
});

test('does not discount a waitlisted or withdrawn selection', () => {
  const result = calculateSeminarPackagePricing(offer, [...nineRuns.slice(0, 8), { id: 'waitlisted', classId: 'scent', className: 'scent', fee: 20, status: 'waitlisted' }]);
  assert.equal(result.activeRunCount, 8);
  assert.equal(result.thresholdMet, false);
});

test('does not award a package benefit to an audit or waitlisted seminar attendee', () => {
  const result = calculateSeminarPackagePricing({ ...offer, registeredHandlerSeat: false }, nineRuns);
  assert.equal(result.totalDiscount, 0);
});

test('uses the new offered-round count when the host adds a round', () => {
  const result = calculateSeminarPackagePricing({ ...offer, eligibleRoundCount: 10 }, nineRuns);
  assert.equal(result.requiredRunCount, 10);
  assert.equal(result.thresholdMet, false);
  assert.equal(result.thresholdDiscount, 0);
});
