import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_DELAY_MINUTES,
  assertPlanEligible,
  calculateSnoozeTarget,
  nextInstanceState,
  prescriptionPlanStateForStatus
} from '../src/services/state-machine.js';

test('only the five confirmed snooze options are accepted', () => {
  assert.deepEqual(ALLOWED_DELAY_MINUTES, [10, 20, 30, 60, 120]);
  assert.throws(() => calculateSnoozeTarget({
    dueAtUtc: '2026-07-13 00:00:00',
    delayMinutes: 15,
    nextScheduledAtUtc: null,
    timezone: 'Asia/Shanghai'
  }), { code: 'invalid-snooze-delay' });
});

test('snooze is blocked inside the 30-minute safety window before the next plan', () => {
  assert.throws(() => calculateSnoozeTarget({
    dueAtUtc: '2026-07-13 00:00:00',
    delayMinutes: 10,
    nextScheduledAtUtc: '2026-07-13 00:30:00',
    timezone: 'Asia/Shanghai'
  }), { code: 'snooze-conflicts-next-dose' });
});

test('handled reminder instances are terminal for user actions', () => {
  assert.equal(nextInstanceState('due', 'taken'), 'taken');
  assert.equal(nextInstanceState('scheduled', 'skipped'), 'skipped');
  assert.throws(() => nextInstanceState('taken', 'taken'), { code: 'instance-already-handled' });
});

test('medical-order and prescription states gate fixed reminders', () => {
  assert.doesNotThrow(() => assertPlanEligible(
    { completeness: 'complete', fixed_schedule_allowed: true, as_needed: false, status: 'active' },
    { status: 'active', dispensed_status: 'dispensed' }
  ));
  assert.throws(() => assertPlanEligible(
    { completeness: 'missing-dose', fixed_schedule_allowed: false, as_needed: false, status: 'active' },
    { status: 'active', dispensed_status: 'dispensed' }
  ), { code: 'fixed-reminder-not-allowed' });
  assert.throws(() => assertPlanEligible(
    { completeness: 'as-needed', fixed_schedule_allowed: false, as_needed: true, status: 'active' },
    { status: 'active', dispensed_status: 'dispensed' }
  ), { code: 'fixed-reminder-not-allowed' });
});

test('withdrawal, stop and change map to safe plan states', () => {
  assert.equal(prescriptionPlanStateForStatus('withdrawn').state, 'stopped');
  assert.equal(prescriptionPlanStateForStatus('stopped').state, 'stopped');
  assert.equal(prescriptionPlanStateForStatus('changed').state, 'reconfirmation-required');
});
