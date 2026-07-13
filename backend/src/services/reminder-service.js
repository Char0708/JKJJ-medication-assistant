import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { config } from '../config.js';
import { conflict, notFound } from '../errors.js';
import { writeAudit } from './audit-service.js';
import {
  assertPlanEligible,
  calculateSnoozeTarget,
  nextInstanceState,
  prescriptionPlanStateForStatus
} from './state-machine.js';

const utcSqlNow = () => DateTime.utc().toSQL({ includeOffset: false });
const timeText = (value) => String(value).slice(0, 5);

export async function generateInstancesForPlan(connection, planId, options = {}) {
  const [plans] = await connection.execute(
    `SELECT id, subject_id AS subjectId, state, timezone, start_date AS startDate, end_date AS endDate
       FROM reminder_plans WHERE id = ? LIMIT 1`,
    [planId]
  );
  const plan = plans[0];
  if (!plan || !['active', 'paused'].includes(plan.state)) return 0;
  const [schedules] = await connection.execute(
    `SELECT id, sequence_no AS sequenceNo, local_time AS scheduleTime
       FROM reminder_plan_schedules WHERE plan_id = ? AND active = TRUE ORDER BY sequence_no`,
    [planId]
  );
  const today = DateTime.now().setZone(plan.timezone).startOf('day');
  let start = options.fromDate
    ? DateTime.fromISO(options.fromDate, { zone: plan.timezone }).startOf('day')
    : today;
  let end = options.toDate
    ? DateTime.fromISO(options.toDate, { zone: plan.timezone }).startOf('day')
    : today.plus({ days: config.generationDays });
  const planStart = DateTime.fromISO(String(plan.startDate), { zone: plan.timezone });
  const planEnd = DateTime.fromISO(String(plan.endDate), { zone: plan.timezone });
  if (start < planStart) start = planStart;
  if (end > planEnd) end = planEnd;
  if (end < start) return 0;

  let created = 0;
  for (let date = start; date <= end; date = date.plus({ days: 1 })) {
    for (const schedule of schedules) {
      const local = DateTime.fromISO(`${date.toISODate()}T${timeText(schedule.scheduleTime)}`, { zone: plan.timezone });
      const scheduledAt = local.toUTC().toSQL({ includeOffset: false });
      const generationKey = `${plan.id}|${date.toISODate()}|${schedule.id}`;
      const [result] = await connection.execute(
        `INSERT IGNORE INTO reminder_instances
          (id, plan_id, subject_id, schedule_id, generation_key, scheduled_at,
           original_scheduled_at, timezone, state, due_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
        [`instance-${randomUUID()}`, plan.id, plan.subjectId, schedule.id, generationKey,
          scheduledAt, scheduledAt, plan.timezone, scheduledAt]
      );
      created += result.affectedRows;
    }
  }
  return created;
}

export async function refreshDueStates(connection) {
  await connection.execute(
    `UPDATE reminder_instances i
        JOIN reminder_plans p ON p.id = i.plan_id
        SET i.state = 'due', i.version = i.version + 1
      WHERE i.state IN ('scheduled', 'snoozed')
        AND i.due_at <= UTC_TIMESTAMP(3)
        AND p.state = 'active'`
  );
  await connection.execute(
    `UPDATE reminder_instances
        SET state = 'unrecorded', version = version + 1
      WHERE state = 'due' AND due_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)`
  );
}

export async function upsertHospitalPlan(connection, {
  actor,
  subjectId,
  itemId,
  payload,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT i.*, p.status AS prescription_status, p.dispensed_status, p.source_version
       FROM prescription_items i
       JOIN hospital_prescriptions p ON p.id = i.prescription_id
      WHERE i.id = ? AND i.subject_id = ? FOR UPDATE`,
    [itemId, subjectId]
  );
  const item = rows[0];
  if (!item) throw notFound('医院用药');
  assertPlanEligible(item, {
    status: item.prescription_status,
    dispensed_status: item.dispensed_status
  });
  if (item.high_risk && payload.highRiskConfirmed !== true) {
    throw conflict('high-risk-confirmation-required', '高风险药品必须确认严格按医生明确剂量执行。');
  }
  const [existingRows] = await connection.execute(
    'SELECT id, version FROM reminder_plans WHERE prescription_item_id = ? FOR UPDATE',
    [itemId]
  );
  const existing = existingRows[0];
  if (existing && payload.version != null && Number(payload.version) !== Number(existing.version)) {
    throw conflict('version-conflict', '提醒计划已被其他操作更新，请刷新后重试。', { currentVersion: existing.version });
  }
  const planId = existing?.id || `plan-hospital-${randomUUID()}`;
  if (existing) {
    await connection.execute(
      `UPDATE reminder_plans
          SET state = 'active', timezone = ?, start_date = ?, end_date = ?,
              confirmed_at = UTC_TIMESTAMP(3), confirmed_by_user_id = ?, stop_reason = NULL,
              source_version = ?, version = version + 1
        WHERE id = ?`,
      [config.timezone, payload.start, payload.end, actor.id, item.source_version, planId]
    );
    await connection.execute(
      `UPDATE reminder_instances SET state = 'cancelled', version = version + 1
        WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
      [planId]
    );
    await connection.execute(
      `UPDATE message_outbox SET state = 'cancelled'
        WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
          AND state IN ('pending','processing','retry-scheduled')`,
      [planId]
    );
    await connection.execute('UPDATE reminder_plan_schedules SET active = FALSE WHERE plan_id = ? AND active = TRUE', [planId]);
  } else {
    await connection.execute(
      `INSERT INTO reminder_plans
        (id, subject_id, source_kind, prescription_item_id, state, timezone, start_date, end_date,
         confirmed_at, confirmed_by_user_id, source_version)
       VALUES (?, ?, 'hospital', ?, 'active', ?, ?, ?, UTC_TIMESTAMP(3), ?, ?)`,
      [planId, subjectId, itemId, config.timezone, payload.start, payload.end, actor.id, item.source_version]
    );
  }
  for (const [index, schedule] of payload.schedules.entries()) {
    await connection.execute(
      `INSERT INTO reminder_plan_schedules (plan_id, revision, sequence_no, local_time, dose_amount, dose_unit)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [planId, (existing?.version || 0) + 1, index + 1, `${schedule.time}:00`, item.dosage_amount, item.dosage_unit]
    );
  }
  await generateInstancesForPlan(connection, planId);
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: existing ? 'hospital-reminder.adjusted' : 'hospital-reminder.confirmed',
    resourceType: 'reminder-plan',
    resourceId: planId,
    metadata: { scheduleCount: payload.schedules.length, highRiskConfirmed: Boolean(payload.highRiskConfirmed) }
  });
  const [saved] = await connection.execute(
    'SELECT id, state, version, start_date AS startDate, end_date AS endDate FROM reminder_plans WHERE id = ?',
    [planId]
  );
  return saved[0];
}

export async function actOnInstance(connection, {
  actor,
  subjectId,
  instanceId,
  action,
  delayMinutes,
  reason,
  pauseUntil,
  idempotencyKey,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT i.*, p.state AS plan_state, p.timezone, p.id AS planId
       FROM reminder_instances i JOIN reminder_plans p ON p.id = i.plan_id
      WHERE i.id = ? AND i.subject_id = ? FOR UPDATE`,
    [instanceId, subjectId]
  );
  const instance = rows[0];
  if (!instance) throw notFound('提醒实例');
  const [existingActions] = await connection.execute(
    `SELECT instance_id AS instanceId, action_type AS actionType, delay_minutes AS delayMinutes,
            reason, result_state AS resultState, acted_at AS actedAt
       FROM reminder_actions WHERE actor_user_id = ? AND idempotency_key = ? LIMIT 1`,
    [actor.id, idempotencyKey]
  );
  if (existingActions[0]) {
    const existing = existingActions[0];
    if (existing.instanceId !== instanceId || existing.actionType !== action
      || Number(existing.delayMinutes || 0) !== Number(delayMinutes || 0)
      || String(existing.reason || '') !== String(reason || '')) {
      throw conflict('idempotency-key-reused', '同一幂等键不能用于不同提醒操作。');
    }
    return { ...existing, idempotentReplay: true };
  }
  const resultState = nextInstanceState(instance.state, action);
  let nextDueAt = instance.due_at;
  if (action === 'snoozed') {
    const [nextRows] = await connection.execute(
      `SELECT scheduled_at AS scheduledAt FROM reminder_instances
        WHERE plan_id = ? AND original_scheduled_at > ?
          AND state NOT IN ('cancelled','paused')
        ORDER BY original_scheduled_at LIMIT 1`,
      [instance.planId, instance.original_scheduled_at]
    );
    nextDueAt = calculateSnoozeTarget({
      dueAtUtc: instance.due_at,
      delayMinutes,
      nextScheduledAtUtc: nextRows[0]?.scheduledAt,
      timezone: instance.timezone
    });
  }
  if (action === 'paused') {
    const pauseUtc = DateTime.fromISO(pauseUntil, { setZone: true }).toUTC();
    if (!pauseUtc.isValid || pauseUtc <= DateTime.utc()) {
      throw conflict('invalid-pause-range', '暂停结束时间必须晚于当前时间。');
    }
    await connection.execute(
      `UPDATE reminder_plans SET state = 'paused', pause_from = UTC_TIMESTAMP(3), pause_until = ?,
              version = version + 1 WHERE id = ?`,
      [pauseUtc.toSQL({ includeOffset: false }), instance.planId]
    );
    await connection.execute(
      `UPDATE reminder_instances SET state = 'paused', version = version + 1
        WHERE plan_id = ? AND due_at >= UTC_TIMESTAMP(3) AND due_at < ?
          AND state IN ('scheduled','due','snoozed')`,
      [instance.planId, pauseUtc.toSQL({ includeOffset: false })]
    );
  } else {
    await connection.execute(
      `UPDATE reminder_instances
          SET state = ?, due_at = ?, acted_at = CASE WHEN ? IN ('taken','skipped') THEN UTC_TIMESTAMP(3) ELSE acted_at END,
              snooze_count = snooze_count + CASE WHEN ? = 'snoozed' THEN 1 ELSE 0 END,
              version = version + 1
        WHERE id = ?`,
      [resultState, nextDueAt, resultState, resultState, instanceId]
    );
  }
  await connection.execute(
    `INSERT INTO reminder_actions
      (id, idempotency_key, instance_id, subject_id, actor_user_id, action_type,
       delay_minutes, reason, result_state, acted_at, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), ?)`,
    [`action-${randomUUID()}`, idempotencyKey, instanceId, subjectId, actor.id, action,
      delayMinutes || null, reason || null, resultState,
      JSON.stringify({ factNotice: '仅记录用户操作，不能证明药物实际服下' })]
  );
  await connection.execute(
    `UPDATE message_outbox SET state = 'cancelled'
      WHERE instance_id = ? AND state IN ('pending','processing','retry-scheduled')`,
    [instanceId]
  );
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: `reminder-instance.${action}`,
    resourceType: 'reminder-instance',
    resourceId: instanceId,
    metadata: { delayMinutes: delayMinutes || null, resultState }
  });
  return {
    actionType: action,
    resultState,
    actedAt: utcSqlNow(),
    nextDueAt: action === 'snoozed' ? nextDueAt : null,
    operator: actor.displayName,
    factNotice: '仅记录用户操作，不能证明药物实际服下',
    idempotentReplay: false
  };
}

export async function applyPrescriptionStatus(connection, {
  actor,
  prescriptionId,
  status,
  sourceVersion,
  reason,
  requestId
}) {
  const transition = prescriptionPlanStateForStatus(status);
  if (!transition) throw conflict('unsupported-prescription-state', '该接口只模拟撤方、停药或处方变化。');
  const [rows] = await connection.execute(
    'SELECT id, subject_id AS subjectId, version FROM hospital_prescriptions WHERE id = ? FOR UPDATE',
    [prescriptionId]
  );
  const prescription = rows[0];
  if (!prescription) throw notFound('处方');
  await connection.execute(
    `UPDATE hospital_prescriptions SET status = ?, source_version = ?, change_reason = ?,
            source_updated_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?`,
    [status, sourceVersion, reason || null, prescriptionId]
  );
  await connection.execute(
    'UPDATE prescription_items SET status = ?, version = version + 1 WHERE prescription_id = ?',
    [status, prescriptionId]
  );
  const [plans] = await connection.execute(
    `SELECT rp.id FROM reminder_plans rp JOIN prescription_items pi ON pi.id = rp.prescription_item_id
      WHERE pi.prescription_id = ? FOR UPDATE`,
    [prescriptionId]
  );
  for (const plan of plans) {
    await connection.execute(
      `UPDATE reminder_plans SET state = ?, stop_reason = ?, version = version + 1 WHERE id = ?`,
      [transition.state, transition.reason, plan.id]
    );
    await connection.execute(
      `UPDATE reminder_instances SET state = ?, version = version + 1
        WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
      [transition.instanceState, plan.id]
    );
    await connection.execute(
      `UPDATE message_outbox SET state = 'cancelled'
        WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
          AND state IN ('pending','processing','retry-scheduled')`,
      [plan.id]
    );
  }
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId: prescription.subjectId,
    eventType: `prescription.${status}`,
    resourceType: 'hospital-prescription',
    resourceId: prescriptionId,
    metadata: { stoppedPlans: plans.length }
  });
  return { prescriptionId, status, stoppedPlans: plans.length, requiresReconfirmation: status === 'changed' };
}

export async function setHospitalPlanState(connection, {
  actor,
  subjectId,
  itemId,
  state,
  version,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT rp.id AS planId, rp.version AS planVersion, rp.state AS currentState,
            i.*, p.status AS prescription_status, p.dispensed_status
       FROM reminder_plans rp
       JOIN prescription_items i ON i.id = rp.prescription_item_id
       JOIN hospital_prescriptions p ON p.id = i.prescription_id
      WHERE rp.prescription_item_id = ? AND rp.subject_id = ? FOR UPDATE`,
    [itemId, subjectId]
  );
  const current = rows[0];
  if (!current) throw notFound('医院提醒计划');
  if (Number(version) !== Number(current.planVersion)) {
    throw conflict('version-conflict', '医院提醒计划已变化，请刷新后重试。', { currentVersion: current.planVersion });
  }
  if (state === 'active') {
    assertPlanEligible(current, { status: current.prescription_status, dispensed_status: current.dispensed_status });
  }
  await connection.execute(
    `UPDATE reminder_plans SET state = ?,
            pause_from = CASE WHEN ? = 'paused' THEN UTC_TIMESTAMP(3) ELSE NULL END,
            pause_until = NULL,
            stop_reason = CASE WHEN ? = 'stopped' THEN 'user-stopped-reminder' ELSE NULL END,
            version = version + 1 WHERE id = ?`,
    [state, state, state, current.planId]
  );
  if (state === 'active') {
    await connection.execute(
      `UPDATE reminder_instances SET state = CASE WHEN due_at <= UTC_TIMESTAMP(3) THEN 'due' ELSE 'scheduled' END,
              version = version + 1 WHERE plan_id = ? AND state = 'paused'`,
      [current.planId]
    );
    await generateInstancesForPlan(connection, current.planId);
  } else {
    const instanceState = state === 'paused' ? 'paused' : 'cancelled';
    await connection.execute(
      `UPDATE reminder_instances SET state = ?, version = version + 1
        WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
      [instanceState, current.planId]
    );
    await connection.execute(
      `UPDATE message_outbox SET state = 'cancelled'
        WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
          AND state IN ('pending','processing','retry-scheduled')`,
      [current.planId]
    );
  }
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: `hospital-reminder.${state}`,
    resourceType: 'reminder-plan',
    resourceId: current.planId
  });
  return { id: current.planId, state, version: Number(current.planVersion) + 1 };
}
