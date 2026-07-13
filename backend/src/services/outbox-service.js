import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db.js';
import { logServerError } from '../errors.js';
import { writeAudit } from './audit-service.js';

export async function enqueueUpcomingMessages(connection) {
  const [instances] = await connection.execute(
    `SELECT i.id, i.subject_id AS subjectId, i.due_at AS dueAt,
            s.owner_user_id AS ownerUserId
       FROM reminder_instances i
       JOIN reminder_plans p ON p.id = i.plan_id
       JOIN service_subjects s ON s.id = i.subject_id
      WHERE i.state IN ('scheduled','due','snoozed') AND p.state = 'active'
        AND i.due_at <= DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)
        AND i.due_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 HOUR)`
  );
  let created = 0;
  for (const instance of instances) {
    const recipients = new Set([instance.ownerUserId]);
    const [family] = await connection.execute(
      `SELECT caregiver_user_id AS caregiverUserId, scopes
         FROM family_authorizations
        WHERE subject_id = ? AND status = 'active'
          AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(3))`,
      [instance.subjectId]
    );
    for (const authorization of family) {
      const scopes = typeof authorization.scopes === 'string' ? JSON.parse(authorization.scopes) : authorization.scopes;
      if (Array.isArray(scopes) && scopes.includes('receive-messages')) recipients.add(authorization.caregiverUserId);
    }
    for (const recipient of recipients) {
      const key = `reminder|${instance.id}|${recipient}|${instance.dueAt}`;
      const [result] = await connection.execute(
        `INSERT IGNORE INTO message_outbox
          (id, idempotency_key, instance_id, subject_id, recipient_user_id, channel,
           message_type, payload, state, max_attempts, next_attempt_at)
         VALUES (?, ?, ?, ?, ?, 'mock-wechat', 'medication-reminder', ?, 'pending', ?, ?)`,
        [`outbox-${randomUUID()}`, key, instance.id, instance.subjectId, recipient,
          JSON.stringify({ instanceRef: instance.id, medicalContentExcluded: true }),
          config.outbox.maxAttempts, instance.dueAt]
      );
      created += result.affectedRows;
    }
  }
  return created;
}

async function claimOne() {
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT * FROM message_outbox
        WHERE state IN ('pending','retry-scheduled') AND next_attempt_at <= UTC_TIMESTAMP(3)
        ORDER BY next_attempt_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED`
    );
    const item = rows[0];
    if (!item) return null;
    await connection.execute(
      `UPDATE message_outbox SET state = 'processing', locked_at = UTC_TIMESTAMP(3) WHERE id = ?`,
      [item.id]
    );
    return item;
  });
}

export async function processOutboxBatch(limit = 20) {
  await withTransaction(enqueueUpcomingMessages);
  const results = [];
  for (let index = 0; index < limit; index += 1) {
    const claimed = await claimOne();
    if (!claimed) break;
    results.push(await deliverMockMessage(claimed.id));
  }
  return results;
}

async function deliverMockMessage(outboxId) {
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT * FROM message_outbox WHERE id = ? FOR UPDATE', [outboxId]);
    const item = rows[0];
    if (!item || item.state !== 'processing') return { id: outboxId, state: item?.state || 'missing' };
    const attemptNo = Number(item.attempt_count) + 1;
    const shouldFail = item.simulate_outcome === 'always-fail'
      || (item.simulate_outcome === 'fail-once' && attemptNo === 1);
    if (!shouldFail) {
      const providerRef = `mock-${randomUUID()}`;
      await connection.execute(
        `INSERT INTO message_attempts
          (outbox_id, attempt_no, state, provider_message_ref, attempted_at, response_metadata)
         VALUES (?, ?, 'sent', ?, UTC_TIMESTAMP(3), ?)`,
        [item.id, attemptNo, providerRef, JSON.stringify({ provider: 'mock-wechat', delivered: true })]
      );
      await connection.execute(
        `UPDATE message_outbox SET state = 'sent', attempt_count = ?, sent_at = UTC_TIMESTAMP(3),
                locked_at = NULL, last_error_code = NULL WHERE id = ?`,
        [attemptNo, item.id]
      );
      return { id: item.id, state: 'sent', attemptNo, providerRef };
    }
    const terminal = attemptNo >= Number(item.max_attempts);
    const delaySeconds = config.outbox.retryBaseSeconds * (2 ** Math.max(0, attemptNo - 1));
    await connection.execute(
      `INSERT INTO message_attempts
        (outbox_id, attempt_no, state, error_code, attempted_at, response_metadata)
       VALUES (?, ?, 'failed', 'mock-provider-failure', UTC_TIMESTAMP(3), ?)`,
      [item.id, attemptNo, JSON.stringify({ retryable: !terminal })]
    );
    await connection.execute(
      `UPDATE message_outbox SET state = ?, attempt_count = ?,
              next_attempt_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND),
              locked_at = NULL, last_error_code = 'mock-provider-failure' WHERE id = ?`,
      [terminal ? 'failed' : 'retry-scheduled', attemptNo, delaySeconds, item.id]
    );
    return { id: item.id, state: terminal ? 'failed' : 'retry-scheduled', attemptNo };
  });
}

export async function retryFailedOutbox(connection, { actor, outboxId, requestId, subjectId = null }) {
  const [rows] = await connection.execute(
    `SELECT id, subject_id AS subjectId, recipient_user_id AS recipientUserId, state,
            attempt_count AS attemptCount, max_attempts AS maxAttempts
       FROM message_outbox WHERE id = ? FOR UPDATE`,
    [outboxId]
  );
  const item = rows[0];
  if (!item) return null;
  if (subjectId && (item.subjectId !== subjectId || item.recipientUserId !== actor.id)) return null;
  if (!['failed', 'retry-scheduled'].includes(item.state) || Number(item.attemptCount) >= Number(item.maxAttempts)) {
    return { id: item.id, state: item.state, retryAccepted: false, reason: 'retry-limit-or-state' };
  }
  await connection.execute(
    `UPDATE message_outbox SET state = 'retry-scheduled', next_attempt_at = UTC_TIMESTAMP(3),
            last_error_code = NULL WHERE id = ?`,
    [outboxId]
  );
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId: item.subjectId,
    eventType: 'outbox.retry-requested',
    resourceType: 'message-outbox',
    resourceId: outboxId
  });
  return { id: item.id, state: 'retry-scheduled', retryAccepted: true };
}

export async function getOutboxStatus(limit = 100) {
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 100)));
  const [rows] = await getPool().execute(
    `SELECT o.id, o.idempotency_key AS idempotencyKey, o.instance_id AS instanceId,
            o.subject_id AS subjectId, o.recipient_user_id AS recipientUserId,
            o.channel, o.message_type AS messageType, o.state,
            o.attempt_count AS attemptCount, o.max_attempts AS maxAttempts,
            o.next_attempt_at AS nextAttemptAt, o.sent_at AS sentAt,
            o.last_error_code AS lastErrorCode, o.created_at AS createdAt
       FROM message_outbox o ORDER BY o.created_at DESC LIMIT ${safeLimit}`
  );
  return rows;
}

export async function getSubjectMessages(subjectId, recipientUserId, limit = 50) {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const [rows] = await getPool().execute(
    `SELECT id, instance_id AS instanceId, channel, message_type AS messageType, state,
            attempt_count AS attemptCount, max_attempts AS maxAttempts,
            next_attempt_at AS nextAttemptAt, sent_at AS sentAt,
            last_error_code AS lastErrorCode, created_at AS createdAt
       FROM message_outbox
      WHERE subject_id = ? AND recipient_user_id = ?
      ORDER BY created_at DESC LIMIT ${safeLimit}`,
    [subjectId, recipientUserId]
  );
  return rows;
}

export function startOutboxWorker() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await processOutboxBatch(); } catch (error) { logServerError('outbox-worker', error); }
    finally { running = false; }
  };
  const timer = setInterval(run, config.outbox.pollMs);
  timer.unref();
  run();
  return () => clearInterval(timer);
}
