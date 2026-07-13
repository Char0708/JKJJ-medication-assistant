import { DateTime } from 'luxon';
import { badRequest, conflict } from '../errors.js';

export const ACTIVE_INSTANCE_STATES = new Set(['scheduled', 'due', 'snoozed']);
export const TERMINAL_INSTANCE_STATES = new Set(['taken', 'skipped', 'unrecorded', 'cancelled']);
export const ALLOWED_DELAY_MINUTES = Object.freeze([10, 20, 30, 60, 120]);

export function assertPlanEligible(item, prescription) {
  if (!item || !prescription) throw badRequest('prescription-item-invalid', '医院用药记录不存在。');
  if (prescription.status === 'withdrawn' || item.status === 'withdrawn') {
    throw conflict('prescription-withdrawn', '处方已撤回，不能启用提醒。');
  }
  if (prescription.status === 'stopped' || item.status === 'stopped') {
    throw conflict('medication-stopped', '医生已停药，不能启用提醒。');
  }
  if (prescription.status === 'changed' || item.status === 'changed') {
    throw conflict('prescription-reconfirmation-required', '处方已变化，需要基于新医嘱重新确认。');
  }
  if (prescription.dispensed_status !== 'dispensed') {
    throw conflict('dispensing-not-confirmed', '尚未确认已取药，不能启用提醒。');
  }
  if (!item.fixed_schedule_allowed || item.as_needed || item.completeness === 'as-needed') {
    throw conflict('fixed-reminder-not-allowed', '按需或非固定剂量用药不生成固定提醒。');
  }
  if (!['complete', 'complete-high-risk'].includes(item.completeness)) {
    throw conflict('medical-order-incomplete', '医嘱关键字段不完整，不能生成提醒。');
  }
}

export function nextInstanceState(currentState, action) {
  if (!ACTIVE_INSTANCE_STATES.has(currentState)) {
    throw conflict('instance-already-handled', '该提醒已经处理或停止，不能重复操作。', { currentState });
  }
  const map = { taken: 'taken', skipped: 'skipped', snoozed: 'snoozed', paused: 'paused' };
  const next = map[action];
  if (!next) throw badRequest('invalid-action', '不支持该提醒操作。');
  return next;
}

export function calculateSnoozeTarget({ dueAtUtc, delayMinutes, nextScheduledAtUtc, timezone }) {
  if (!ALLOWED_DELAY_MINUTES.includes(delayMinutes)) {
    throw badRequest('invalid-snooze-delay', '稍后提醒仅支持 10、20、30、60 或 120 分钟。');
  }
  const due = DateTime.fromSQL(dueAtUtc, { zone: 'utc' });
  const target = due.plus({ minutes: delayMinutes });
  if (nextScheduledAtUtc) {
    const next = DateTime.fromSQL(nextScheduledAtUtc, { zone: 'utc' });
    if (target >= next.minus({ minutes: 30 })) {
      throw conflict('snooze-conflicts-next-dose', '延后时间已接近下一次计划，请按医嘱处理，不要自行补服或加倍。', {
        requestedLocalTime: target.setZone(timezone).toISO(),
        nextLocalTime: next.setZone(timezone).toISO()
      });
    }
  }
  return target.toUTC().toSQL({ includeOffset: false });
}

export function prescriptionPlanStateForStatus(status) {
  if (status === 'changed') return { state: 'reconfirmation-required', instanceState: 'cancelled', reason: 'prescription-changed' };
  if (status === 'withdrawn') return { state: 'stopped', instanceState: 'cancelled', reason: 'prescription-withdrawn' };
  if (status === 'stopped') return { state: 'stopped', instanceState: 'cancelled', reason: 'medication-stopped' };
  return null;
}
