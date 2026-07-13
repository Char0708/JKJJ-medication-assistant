import { createHash } from 'node:crypto';
import { badRequest, conflict } from '../errors.js';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function requestHash(operation, body) {
  return createHash('sha256').update(JSON.stringify({ operation, body: stable(body) })).digest('hex');
}

export function requireIdempotencyKey(request) {
  const key = String(request.headers['idempotency-key'] || '').trim();
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw badRequest('idempotency-key-required', '写操作必须提供 8～100 位 Idempotency-Key。');
  }
  return key;
}

export async function findIdempotentResult(connection, actorUserId, key, operation, body) {
  const hash = requestHash(operation, body);
  const [rows] = await connection.execute(
    `SELECT operation, request_hash AS requestHash, response_status AS responseStatus, response_json AS responseJson
       FROM api_idempotency WHERE actor_user_id = ? AND idempotency_key = ? AND expires_at > UTC_TIMESTAMP(3)
       FOR UPDATE`,
    [actorUserId, key]
  );
  if (!rows[0]) return { hash, cached: null };
  if (rows[0].operation !== operation || rows[0].requestHash !== hash) {
    throw conflict('idempotency-key-reused', '同一幂等键不能用于不同请求。');
  }
  const response = typeof rows[0].responseJson === 'string' ? JSON.parse(rows[0].responseJson) : rows[0].responseJson;
  return { hash, cached: { status: rows[0].responseStatus, response } };
}

export async function storeIdempotentResult(connection, actorUserId, key, operation, hash, status, response) {
  await connection.execute(
    `INSERT INTO api_idempotency
      (actor_user_id, idempotency_key, operation, request_hash, response_status, response_json, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 24 HOUR))`,
    [actorUserId, key, operation, hash, status, JSON.stringify(response)]
  );
}
