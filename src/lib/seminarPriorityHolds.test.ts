import test from 'node:test';
import assert from 'node:assert/strict';
import { decideSeminarPriorityHold } from './seminarPriorityHolds';

const hold = { roundId: 'r1', reservedSlots: 2, released: false };
test('admits a matched handler or audit seminar attendee while a hold remains', () => assert.equal(decideSeminarPriorityHold(hold, { verifiedSeminarAttendee: true, handlerKeyMatches: true, prioritySlotsUsed: 1 }).priorityEligible, true));
test('rejects an unregistered or mismatched seminar claim', () => {
  assert.equal(decideSeminarPriorityHold(hold, { verifiedSeminarAttendee: false, handlerKeyMatches: true, prioritySlotsUsed: 0 }).reason, 'seminar_not_registered');
  assert.equal(decideSeminarPriorityHold(hold, { verifiedSeminarAttendee: true, handlerKeyMatches: false, prioritySlotsUsed: 0 }).reason, 'handler_mismatch');
});
test('releases unclaimed places to ordinary capacity', () => assert.equal(decideSeminarPriorityHold({ ...hold, released: true }, { verifiedSeminarAttendee: true, handlerKeyMatches: true, prioritySlotsUsed: 0 }).reason, 'no_active_hold'));
