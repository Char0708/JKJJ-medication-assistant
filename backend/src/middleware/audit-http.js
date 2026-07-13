import { getPool } from '../db.js';
import { logServerError } from '../errors.js';
import { writeAudit } from '../services/audit-service.js';

const pendingAudits = new Set();

function subjectFromPath(pathname) {
  const match = String(pathname || '').match(/^\/subjects\/([^/]+)/);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

async function existingSubjectId(subjectId) {
  if (!subjectId) return null;
  const [rows] = await getPool().execute('SELECT id FROM service_subjects WHERE id = ? LIMIT 1', [subjectId]);
  return rows[0]?.id || null;
}

export function auditHttpRequests(request, response, next) {
  const startedAt = Date.now();
  const subjectCandidate = subjectFromPath(request.path)
    || subjectFromPath(String(request.originalUrl || '').replace(/^\/api/, '').split('?')[0]);
  response.once('finish', () => {
    const method = request.method.toUpperCase();
    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(method);
    const statusCode = response.statusCode;
    const outcome = statusCode < 400 ? 'success' : [401, 403].includes(statusCode) ? 'denied' : 'failure';
    const route = request.route?.path || request.path || 'unknown';
    const actorUserId = request.actor?.id || null;

    const pending = existingSubjectId(subjectCandidate)
      .then((subjectId) => writeAudit(getPool(), {
        requestId: request.requestId,
        actorUserId,
        subjectId,
        eventType: isRead ? 'api-request.read' : 'api-request.mutation',
        resourceType: 'api-route',
        resourceId: `${method} ${route}`,
        outcome,
        reasonCode: response.locals.auditReasonCode || null,
        metadata: { method, statusCode, durationMs: Date.now() - startedAt }
      }))
      .catch((error) => logServerError('audit-http', error, request.requestId));
    pendingAudits.add(pending);
    void pending.finally(() => pendingAudits.delete(pending));
  });
  next();
}

export async function drainHttpAudits() {
  await Promise.allSettled([...pendingAudits]);
}
