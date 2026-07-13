import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { conflict, notFound } from '../errors.js';
import { writeAudit } from './audit-service.js';
import { generateInstancesForPlan } from './reminder-service.js';

export async function createPersonalReminder(connection, {
  actor,
  subjectId,
  authorizationId,
  payload,
  requestId
}) {
  const reminderId = `personal-${randomUUID()}`;
  const planId = `plan-personal-${randomUUID()}`;
  await connection.execute(
    `INSERT INTO personal_reminders
      (id, subject_id, drug_name, dose_amount, dose_unit, dose_mode, instructions,
       source_confirmed, status, created_by_user_id, created_under_authorization_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, 'active', ?, ?)`,
    [reminderId, subjectId, payload.drugName, payload.doseAmount, payload.doseUnit,
      payload.doseMode, payload.instructions || null, actor.id, authorizationId]
  );
  await connection.execute(
    `INSERT INTO reminder_plans
      (id, subject_id, source_kind, personal_reminder_id, state, timezone, start_date, end_date,
       confirmed_at, confirmed_by_user_id, source_version)
     VALUES (?, ?, 'personal', ?, 'active', ?, ?, ?, UTC_TIMESTAMP(3), ?, 'user-statement-v1')`,
    [planId, subjectId, reminderId, config.timezone, payload.start, payload.end, actor.id]
  );
  await insertSchedules(connection, planId, 1, payload);
  await generateInstancesForPlan(connection, planId);
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: 'personal-reminder.created',
    resourceType: 'personal-reminder',
    resourceId: reminderId,
    metadata: { scheduleCount: payload.schedules.length, sourceKind: 'user-statement' }
  });
  return { id: reminderId, planId, status: 'active', version: 1, sourceLabel: '用户自述' };
}

export async function updatePersonalReminder(connection, {
  actor,
  subjectId,
  reminderId,
  payload,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT pr.id, pr.version, rp.id AS planId, rp.version AS planVersion
       FROM personal_reminders pr JOIN reminder_plans rp ON rp.personal_reminder_id = pr.id
      WHERE pr.id = ? AND pr.subject_id = ? AND pr.deleted_at IS NULL FOR UPDATE`,
    [reminderId, subjectId]
  );
  const current = rows[0];
  if (!current) throw notFound('个人提醒');
  if (Number(payload.version) !== Number(current.version)) {
    throw conflict('version-conflict', '个人提醒已被其他操作更新，请刷新后重试。', { currentVersion: current.version });
  }
  await connection.execute(
    `UPDATE personal_reminders
        SET drug_name = ?, dose_amount = ?, dose_unit = ?, dose_mode = ?, instructions = ?,
            status = 'active', version = version + 1
      WHERE id = ?`,
    [payload.drugName, payload.doseAmount, payload.doseUnit, payload.doseMode,
      payload.instructions || null, reminderId]
  );
  await connection.execute(
    `UPDATE reminder_plans SET state = 'active', start_date = ?, end_date = ?,
            pause_from = NULL, pause_until = NULL, version = version + 1 WHERE id = ?`,
    [payload.start, payload.end, current.planId]
  );
  await connection.execute('UPDATE reminder_plan_schedules SET active = FALSE WHERE plan_id = ? AND active = TRUE', [current.planId]);
  await connection.execute(
    `UPDATE reminder_instances SET state = 'cancelled', version = version + 1
      WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
    [current.planId]
  );
  await connection.execute(
    `UPDATE message_outbox SET state = 'cancelled'
      WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
        AND state IN ('pending','processing','retry-scheduled')`,
    [current.planId]
  );
  await insertSchedules(connection, current.planId, Number(current.planVersion) + 1, payload);
  await generateInstancesForPlan(connection, current.planId);
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: 'personal-reminder.updated',
    resourceType: 'personal-reminder',
    resourceId: reminderId,
    metadata: { previousVersion: current.version }
  });
  return { id: reminderId, status: 'active', version: Number(current.version) + 1, sourceLabel: '用户自述' };
}

export async function setPersonalReminderStatus(connection, {
  actor,
  subjectId,
  reminderId,
  status,
  version,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT pr.version, pr.status, rp.id AS planId
       FROM personal_reminders pr JOIN reminder_plans rp ON rp.personal_reminder_id = pr.id
      WHERE pr.id = ? AND pr.subject_id = ? AND pr.deleted_at IS NULL FOR UPDATE`,
    [reminderId, subjectId]
  );
  const current = rows[0];
  if (!current) throw notFound('个人提醒');
  if (Number(version) !== Number(current.version)) {
    throw conflict('version-conflict', '个人提醒状态已变化，请刷新后重试。', { currentVersion: current.version });
  }
  const planState = status === 'active' ? 'active' : 'paused';
  await connection.execute(
    'UPDATE personal_reminders SET status = ?, version = version + 1 WHERE id = ?',
    [status, reminderId]
  );
  await connection.execute(
    `UPDATE reminder_plans SET state = ?, pause_from = CASE WHEN ? = 'paused' THEN UTC_TIMESTAMP(3) ELSE NULL END,
            pause_until = NULL, version = version + 1 WHERE id = ?`,
    [planState, planState, current.planId]
  );
  if (status === 'paused') {
    await connection.execute(
      `UPDATE reminder_instances SET state = 'paused', version = version + 1
        WHERE plan_id = ? AND state IN ('scheduled','due','snoozed')`,
      [current.planId]
    );
    await connection.execute(
      `UPDATE message_outbox SET state = 'cancelled'
        WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
          AND state IN ('pending','processing','retry-scheduled')`,
      [current.planId]
    );
  } else {
    await connection.execute(
      `UPDATE reminder_instances SET state = CASE WHEN due_at <= UTC_TIMESTAMP(3) THEN 'due' ELSE 'scheduled' END,
              version = version + 1
        WHERE plan_id = ? AND state = 'paused'`,
      [current.planId]
    );
    await generateInstancesForPlan(connection, current.planId);
  }
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: `personal-reminder.${status}`,
    resourceType: 'personal-reminder',
    resourceId: reminderId
  });
  return { id: reminderId, status, version: Number(current.version) + 1 };
}

export async function deletePersonalReminder(connection, {
  actor,
  subjectId,
  reminderId,
  version,
  requestId
}) {
  const [rows] = await connection.execute(
    `SELECT pr.version, rp.id AS planId
       FROM personal_reminders pr JOIN reminder_plans rp ON rp.personal_reminder_id = pr.id
      WHERE pr.id = ? AND pr.subject_id = ? AND pr.deleted_at IS NULL FOR UPDATE`,
    [reminderId, subjectId]
  );
  const current = rows[0];
  if (!current) throw notFound('个人提醒');
  if (Number(version) !== Number(current.version)) {
    throw conflict('version-conflict', '个人提醒已变化，请刷新后重试。', { currentVersion: current.version });
  }
  await connection.execute(
    `UPDATE personal_reminders SET status = 'deleted', deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?`,
    [reminderId]
  );
  await connection.execute(
    `UPDATE reminder_plans SET state = 'archived', stop_reason = 'user-deleted', version = version + 1 WHERE id = ?`,
    [current.planId]
  );
  await connection.execute(
    `UPDATE reminder_instances SET state = 'cancelled', version = version + 1
      WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
    [current.planId]
  );
  await connection.execute(
    `UPDATE message_outbox SET state = 'cancelled'
      WHERE instance_id IN (SELECT id FROM reminder_instances WHERE plan_id = ?)
        AND state IN ('pending','processing','retry-scheduled')`,
    [current.planId]
  );
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId,
    eventType: 'personal-reminder.deleted',
    resourceType: 'personal-reminder',
    resourceId: reminderId
  });
  return { id: reminderId, status: 'deleted' };
}

async function insertSchedules(connection, planId, revision, payload) {
  for (const [index, schedule] of payload.schedules.entries()) {
    const amount = payload.doseMode === 'same' ? payload.doseAmount : schedule.doseAmount;
    await connection.execute(
      `INSERT INTO reminder_plan_schedules
        (plan_id, revision, sequence_no, local_time, dose_amount, dose_unit)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [planId, revision, index + 1, `${schedule.time}:00`, amount, payload.doseUnit]
    );
  }
}
