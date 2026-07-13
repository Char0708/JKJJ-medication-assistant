import { randomUUID } from 'node:crypto';
import { getPool } from '../db.js';
import { unauthorized } from '../errors.js';

export function requestContext(request, response, next) {
  const supplied = String(request.headers['x-request-id'] || '').trim();
  request.requestId = /^[A-Za-z0-9._:-]{8,64}$/.test(supplied) ? supplied : randomUUID();
  response.setHeader('X-Request-Id', request.requestId);
  next();
}

export async function demoIdentity(request, _response, next) {
  try {
    const actorId = String(request.headers['x-demo-actor-id'] || '').trim();
    if (!actorId) throw unauthorized('缺少 X-Demo-Actor-Id 演示身份头。');
    const [rows] = await getPool().execute(
      'SELECT id, display_name AS displayName, status FROM users WHERE id = ? LIMIT 1',
      [actorId]
    );
    if (!rows[0] || rows[0].status !== 'active') throw unauthorized();
    request.actor = rows[0];
    next();
  } catch (error) {
    next(error);
  }
}
