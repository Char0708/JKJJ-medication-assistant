import { getPool } from '../db.js';
import { forbidden, notFound } from '../errors.js';

function parseScopes(scopes) {
  if (Array.isArray(scopes)) return scopes;
  try { return JSON.parse(scopes || '[]'); } catch { return []; }
}

export async function resolveSubjectAccess(actorUserId, subjectId, requiredScope = 'view', connection = getPool()) {
  const [subjects] = await connection.execute(
    `SELECT s.id, s.owner_user_id AS ownerUserId, s.display_name AS displayName,
            s.relation_label AS relationLabel, s.initials, s.status
       FROM service_subjects s WHERE s.id = ? LIMIT 1`,
    [subjectId]
  );
  const subject = subjects[0];
  if (!subject || subject.status !== 'active') throw notFound('服务对象');
  if (subject.ownerUserId === actorUserId) {
    return { subject, authorizationId: null, scopes: ['view', 'manage-reminders', 'record'], isSelf: true };
  }
  const [rows] = await connection.execute(
    `SELECT id, status, scopes, expires_at AS expiresAt
       FROM family_authorizations
      WHERE caregiver_user_id = ? AND subject_id = ? LIMIT 1`,
    [actorUserId, subjectId]
  );
  const authorization = rows[0];
  if (!authorization || authorization.status !== 'active' || (authorization.expiresAt && new Date(`${authorization.expiresAt}Z`) <= new Date())) {
    throw forbidden('family-authorization-invalid', '亲情授权已失效，不能访问该服务对象。');
  }
  const scopes = parseScopes(authorization.scopes);
  if (!scopes.includes(requiredScope)) {
    throw forbidden('family-scope-denied', `亲情授权不包含 ${requiredScope} 权限。`);
  }
  return { subject, authorizationId: authorization.id, scopes, isSelf: false };
}

export async function listServicePeople(actorUserId) {
  const [rows] = await getPool().execute(
    `SELECT s.id, s.display_name AS name, s.relation_label AS relation, s.initials,
            CASE WHEN s.owner_user_id = ? THEN 'active' ELSE COALESCE(a.status, 'expired') END AS permission,
            CASE WHEN s.owner_user_id = ? THEN JSON_ARRAY('view','manage-reminders','record') ELSE COALESCE(a.scopes, JSON_ARRAY()) END AS permissions,
            CASE WHEN s.owner_user_id = ? THEN '当前账号'
                 WHEN a.status = 'active' THEN '已授权查看、管理提醒和代记'
                 ELSE '授权已失效' END AS subtitle
       FROM service_subjects s
       LEFT JOIN family_authorizations a ON a.subject_id = s.id AND a.caregiver_user_id = ?
      WHERE s.owner_user_id = ? OR a.id IS NOT NULL
      ORDER BY s.owner_user_id = ? DESC, s.created_at`,
    [actorUserId, actorUserId, actorUserId, actorUserId, actorUserId, actorUserId]
  );
  return rows.map((row) => ({ ...row, permissions: parseScopes(row.permissions) }));
}
