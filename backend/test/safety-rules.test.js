import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPlanEligible } from '../src/services/state-machine.js';

const activePrescription = { status: 'active', dispensed_status: 'dispensed' };

test('dynamic-dose and hospital-only orders cannot produce fixed schedules', () => {
  for (const completeness of ['dynamic-dose', 'hospital-only']) {
    assert.throws(() => assertPlanEligible({
      completeness,
      fixed_schedule_allowed: false,
      as_needed: false,
      status: 'active'
    }, activePrescription), { code: 'fixed-reminder-not-allowed' });
  }
});

test('undispensed or changed hospital facts cannot activate reminders', () => {
  const item = { completeness: 'complete', fixed_schedule_allowed: true, as_needed: false, status: 'active' };
  assert.throws(() => assertPlanEligible(item, { status: 'active', dispensed_status: 'unknown' }), { code: 'dispensing-not-confirmed' });
  assert.throws(() => assertPlanEligible(item, { status: 'changed', dispensed_status: 'dispensed' }), { code: 'prescription-reconfirmation-required' });
});
