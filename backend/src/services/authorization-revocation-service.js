import { notFound } from '../errors.js';
import { writeAudit } from './audit-service.js';

export async function revokeAuthorization(connection, { actor, authorizationId, requestId }) {
  const [rows] = await connection.execute(
    `SELECT id, caregiver_user_id AS caregiverUserId, subject_id AS subjectId, status
       FROM family_authorizations WHERE id = ? FOR UPDATE`,
    [authorizationId]
  );
  const authorization = rows[0];
  if (!authorization) throw notFound('亲情授权');
  await connection.execute(
    `UPDATE family_authorizations SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3),
            version = version + 1 WHERE id = ?`,
    [authorizationId]
  );
  const [plans] = await connection.execute(
    `SELECT rp.id FROM personal_reminders pr JOIN reminder_plans rp ON rp.personal_reminder_id = pr.id
      WHERE pr.created_under_authorization_id = ? AND rp.state NOT IN ('archived','stopped')`,
    [authorizationId]
  );
  for (const plan of plans) {
    await connection.execute(
      `UPDATE reminder_plans SET state = 'archived', stop_reason = 'authorization-revoked', version = version + 1 WHERE id = ?`,
      [plan.id]
    );
    await connection.execute(
      `UPDATE personal_reminders SET status = 'archived', version = version + 1
        WHERE id = (SELECT personal_reminder_id FROM reminder_plans WHERE id = ?)`,
      [plan.id]
    );
    await connection.execute(
      `UPDATE reminder_instances SET state = 'cancelled', version = version + 1
        WHERE plan_id = ? AND state IN ('scheduled','due','snoozed','paused')`,
      [plan.id]
    );
  }
  const [cancelled] = await connection.execute(
    `UPDATE message_outbox SET state = 'cancelled'
      WHERE recipient_user_id = ? AND subject_id = ?
        AND state IN ('pending','processing','retry-scheduled')`,
    [authorization.caregiverUserId, authorization.subjectId]
  );
  await writeAudit(connection, {
    requestId,
    actorUserId: actor.id,
    subjectId: authorization.subjectId,
    eventType: 'family-authorization.revoked',
    resourceType: 'family-authorization',
    resourceId: authorizationId,
    metadata: { archivedPlans: plans.length, cancelledMessages: cancelled.affectedRows, clientCacheDirective: 'clear-sensitive-cache' }
  });
  return {
    id: authorizationId,
    status: 'revoked',
    archivedPlans: plans.length,
    cancelledMessages: cancelled.affectedRows,
    cacheDirective: 'clear-sensitive-cache'
  };
}
