import { createHash } from 'node:crypto';

function hashResource(resourceId) {
  return resourceId ? createHash('sha256').update(String(resourceId)).digest('hex') : null;
}

export async function writeAudit(connection, {
  requestId,
  actorUserId,
  subjectId,
  eventType,
  resourceType,
  resourceId,
  outcome = 'success',
  reasonCode = null,
  metadata = null
}) {
  await connection.execute(
    `INSERT INTO audit_logs
      (request_id, actor_user_id, subject_id, event_type, resource_type, resource_id_hash, outcome, reason_code, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [requestId || null, actorUserId || null, subjectId || null, eventType, resourceType,
      hashResource(resourceId), outcome, reasonCode, metadata ? JSON.stringify(metadata) : null]
  );
}
