import { Router } from 'express';
import { createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db.js';
import { AppError, badRequest, forbidden, notFound } from '../errors.js';
import { demoIdentity } from '../middleware/request-context.js';
import { auditHttpRequests } from '../middleware/audit-http.js';
import { resolveSubjectAccess, listServicePeople } from '../services/authorization-service.js';
import { revokeAuthorization } from '../services/authorization-revocation-service.js';
import { findIdempotentResult, requireIdempotencyKey, storeIdempotentResult } from '../services/idempotency-service.js';
import { getOutboxStatus, getSubjectMessages, processOutboxBatch, retryFailedOutbox } from '../services/outbox-service.js';
import {
  createPersonalReminder,
  deletePersonalReminder,
  setPersonalReminderStatus,
  updatePersonalReminder
} from '../services/personal-reminder-service.js';
import { getRecords, listMedications, listPersonalReminders, listToday } from '../services/query-service.js';
import { actOnInstance, applyPrescriptionStatus, setHospitalPlanState, upsertHospitalPlan } from '../services/reminder-service.js';
import { DrugApiError, queryDrugById, queryDrugs } from '../../../prototype/server/showapiDrugApi.js';

export const apiRouter = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):(00|30)$/);
const scheduleSchema = z.object({
  time: timeSchema,
  doseAmount: z.coerce.number().positive().max(100000).optional()
});
const hospitalPlanSchema = z.object({
  start: dateSchema,
  end: dateSchema,
  schedules: z.array(scheduleSchema.pick({ time: true })).min(1).max(4),
  highRiskConfirmed: z.boolean().optional(),
  version: z.coerce.number().int().positive().optional()
}).superRefine((value, context) => {
  if (value.end < value.start) context.addIssue({ code: 'custom', message: '结束日期不能早于开始日期', path: ['end'] });
  if (new Set(value.schedules.map((item) => item.time)).size !== value.schedules.length) {
    context.addIssue({ code: 'custom', message: '用药时间不能重复', path: ['schedules'] });
  }
});
const doseUnits = ['片', '粒', '毫克（mg）', '毫升（ml）', '滴', '包', '单位（U）', '克（g）'];
const personalBaseSchema = z.object({
  drugName: z.string().trim().min(1).max(80),
  doseAmount: z.coerce.number().positive().max(100000),
  doseUnit: z.enum(doseUnits),
  doseMode: z.enum(['same', 'different']),
  instructions: z.string().trim().max(500).optional().default(''),
  sourceConfirmed: z.literal(true),
  start: dateSchema,
  end: dateSchema,
  schedules: z.array(scheduleSchema).min(1).max(4),
  version: z.coerce.number().int().positive().optional()
});
const validatePersonal = (value, context) => {
  if (value.end < value.start) context.addIssue({ code: 'custom', message: '结束日期不能早于开始日期', path: ['end'] });
  if (new Set(value.schedules.map((item) => item.time)).size !== value.schedules.length) {
    context.addIssue({ code: 'custom', message: '用药时间不能重复', path: ['schedules'] });
  }
  if (value.doseMode === 'different' && value.schedules.some((item) => !item.doseAmount)) {
    context.addIssue({ code: 'custom', message: '不同剂量模式下每个时间都必须填写剂量', path: ['schedules'] });
  }
};
const personalCreateSchema = personalBaseSchema.omit({ version: true }).superRefine(validatePersonal);
const personalUpdateSchema = personalBaseSchema.extend({ version: z.coerce.number().int().positive() }).superRefine(validatePersonal);

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw badRequest('validation-failed', '输入内容不符合接口合同。', result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })));
  }
  return result.data;
}

function assertDemoAdmin(request) {
  if (config.env === 'production' || request.actor.id !== 'user-admin') {
    throw forbidden('demo-admin-required', '该操作仅限本地演示管理员。');
  }
}

async function idempotentMutation({ request, operation, body, status = 200, work }) {
  const key = requireIdempotencyKey(request);
  return withTransaction(async (connection) => {
    const lockName = `idem:${createHash('sha256').update(`${request.actor.id}|${key}`).digest('hex').slice(0, 56)}`;
    const [lockRows] = await connection.execute('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
    if (Number(lockRows[0]?.acquired) !== 1) throw new AppError(409, 'idempotency-in-progress', '相同请求正在处理中，请稍后查询结果。');
    try {
      const existing = await findIdempotentResult(connection, request.actor.id, key, operation, body);
      if (existing.cached) return { ...existing.cached, replay: true };
      const response = await work(connection, key);
      await storeIdempotentResult(connection, request.actor.id, key, operation, existing.hash, status, response);
      return { status, response, replay: false };
    } finally {
      await connection.execute('SELECT RELEASE_LOCK(?)', [lockName]);
    }
  });
}

apiRouter.get('/health', async (_request, response) => {
  await getPool().query('SELECT 1');
  response.json({ status: 'ok', database: 'mysql', timezone: config.timezone, now: new Date().toISOString() });
});

apiRouter.use(auditHttpRequests);
apiRouter.use(demoIdentity);

apiRouter.get('/service-people', async (request, response) => {
  response.json({ data: await listServicePeople(request.actor.id) });
});

apiRouter.post('/service-people/:subjectId/verify-access', async (request, response) => {
  const access = await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  response.json({ data: { ok: true, result: 'mock-face-verified', permissions: access.scopes } });
});

apiRouter.get('/subjects/:subjectId/medications', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  response.json({ data: await listMedications(request.params.subjectId) });
});

apiRouter.get('/subjects/:subjectId/medications/:itemId', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  const items = await listMedications(request.params.subjectId);
  const item = items.find((entry) => entry.id === request.params.itemId);
  if (!item) throw notFound('医院用药');
  response.json({ data: item });
});

apiRouter.get('/subjects/:subjectId/personal-reminders', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  response.json({ data: await listPersonalReminders(request.params.subjectId) });
});

apiRouter.get('/subjects/:subjectId/today', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  response.json({ data: await listToday(request.params.subjectId) });
});

apiRouter.get('/subjects/:subjectId/records', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  const days = parse(z.coerce.number().pipe(z.union([z.literal(7), z.literal(30)])), request.query.days || 7);
  response.json({ data: await getRecords(request.params.subjectId, days) });
});

apiRouter.put('/subjects/:subjectId/hospital-medications/:itemId/reminder-plan', async (request, response) => {
  const payload = parse(hospitalPlanSchema, request.body);
  const result = await idempotentMutation({
    request,
    operation: 'hospital-reminder.upsert',
    body: { ...payload, subjectId: request.params.subjectId, itemId: request.params.itemId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return upsertHospitalPlan(connection, {
        actor: request.actor,
        subjectId: request.params.subjectId,
        itemId: request.params.itemId,
        payload,
        requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.patch('/subjects/:subjectId/hospital-medications/:itemId/reminder-plan/status', async (request, response) => {
  const payload = parse(z.object({ state: z.enum(['active', 'paused', 'stopped']), version: z.coerce.number().int().positive() }), request.body);
  const result = await idempotentMutation({
    request,
    operation: 'hospital-reminder.status',
    body: { ...payload, subjectId: request.params.subjectId, itemId: request.params.itemId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return setHospitalPlanState(connection, {
        actor: request.actor,
        subjectId: request.params.subjectId,
        itemId: request.params.itemId,
        state: payload.state,
        version: payload.version,
        requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.post('/subjects/:subjectId/personal-reminders', async (request, response) => {
  const payload = parse(personalCreateSchema, request.body);
  const result = await idempotentMutation({
    request,
    operation: 'personal-reminder.create',
    body: { ...payload, subjectId: request.params.subjectId },
    status: 201,
    work: async (connection) => {
      const access = await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return createPersonalReminder(connection, {
        actor: request.actor,
        subjectId: request.params.subjectId,
        authorizationId: access.authorizationId,
        payload,
        requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.put('/subjects/:subjectId/personal-reminders/:reminderId', async (request, response) => {
  const payload = parse(personalUpdateSchema, request.body);
  const result = await idempotentMutation({
    request,
    operation: 'personal-reminder.update',
    body: { ...payload, subjectId: request.params.subjectId, reminderId: request.params.reminderId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return updatePersonalReminder(connection, {
        actor: request.actor,
        subjectId: request.params.subjectId,
        reminderId: request.params.reminderId,
        payload,
        requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.patch('/subjects/:subjectId/personal-reminders/:reminderId/status', async (request, response) => {
  const payload = parse(z.object({ status: z.enum(['active', 'paused']), version: z.coerce.number().int().positive() }), request.body);
  const result = await idempotentMutation({
    request,
    operation: 'personal-reminder.status',
    body: { ...payload, subjectId: request.params.subjectId, reminderId: request.params.reminderId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return setPersonalReminderStatus(connection, {
        actor: request.actor, subjectId: request.params.subjectId, reminderId: request.params.reminderId,
        status: payload.status, version: payload.version, requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.delete('/subjects/:subjectId/personal-reminders/:reminderId', async (request, response) => {
  const payload = parse(z.object({ version: z.coerce.number().int().positive() }), request.body);
  const result = await idempotentMutation({
    request,
    operation: 'personal-reminder.delete',
    body: { ...payload, subjectId: request.params.subjectId, reminderId: request.params.reminderId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'manage-reminders', connection);
      return deletePersonalReminder(connection, {
        actor: request.actor, subjectId: request.params.subjectId, reminderId: request.params.reminderId,
        version: payload.version, requestId: request.requestId
      });
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.post('/subjects/:subjectId/reminder-instances/:instanceId/actions', async (request, response) => {
  const payload = parse(z.object({
    action: z.enum(['taken', 'snoozed', 'skipped', 'paused']),
    delayMinutes: z.coerce.number().int().optional(),
    reason: z.string().trim().max(240).optional(),
    pauseUntil: z.string().datetime({ offset: true }).optional()
  }).superRefine((value, context) => {
    if (value.action === 'snoozed' && value.delayMinutes == null) context.addIssue({ code: 'custom', message: '稍后提醒必须提供延后分钟数', path: ['delayMinutes'] });
    if (value.action === 'paused' && !value.pauseUntil) context.addIssue({ code: 'custom', message: '暂停必须提供结束时间', path: ['pauseUntil'] });
  }), request.body);
  const result = await idempotentMutation({
    request,
    operation: 'reminder-instance.action',
    body: { ...payload, subjectId: request.params.subjectId, instanceId: request.params.instanceId },
    work: async (connection, key) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, payload.action === 'paused' ? 'manage-reminders' : 'record', connection);
      return actOnInstance(connection, {
        actor: request.actor,
        subjectId: request.params.subjectId,
        instanceId: request.params.instanceId,
        ...payload,
        idempotencyKey: key,
        requestId: request.requestId
      });
    }
  });
  const data = { ...result.response, idempotentReplay: result.replay || Boolean(result.response.idempotentReplay) };
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data });
});

apiRouter.get('/subjects/:subjectId/messages', async (request, response) => {
  await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view');
  response.json({ data: await getSubjectMessages(request.params.subjectId, request.actor.id, Math.min(100, Number(request.query.limit) || 50)) });
});

apiRouter.post('/subjects/:subjectId/messages/:outboxId/retry', async (request, response) => {
  const result = await idempotentMutation({
    request,
    operation: 'message.retry',
    body: { subjectId: request.params.subjectId, outboxId: request.params.outboxId },
    work: async (connection) => {
      await resolveSubjectAccess(request.actor.id, request.params.subjectId, 'view', connection);
      const data = await retryFailedOutbox(connection, {
        actor: request.actor,
        outboxId: request.params.outboxId,
        subjectId: request.params.subjectId,
        requestId: request.requestId
      });
      if (!data) throw notFound('模拟消息');
      return data;
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.get('/admin/outbox', async (request, response) => {
  assertDemoAdmin(request);
  response.json({ data: await getOutboxStatus(Math.min(200, Number(request.query.limit) || 100)) });
});

apiRouter.get('/admin/audit', async (request, response) => {
  assertDemoAdmin(request);
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(request.query.limit) || 100)));
  const [rows] = await getPool().execute(
    `SELECT id, request_id AS requestId, actor_user_id AS actorUserId, subject_id AS subjectId,
            event_type AS eventType, resource_type AS resourceType, resource_id_hash AS resourceIdHash,
            outcome, reason_code AS reasonCode, metadata, occurred_at AS occurredAt
       FROM audit_logs ORDER BY occurred_at DESC LIMIT ${limit}`
  );
  response.json({ data: rows });
});

apiRouter.get('/admin/overview', async (request, response) => {
  assertDemoAdmin(request);
  const pool = getPool();
  const [[prescriptionCounts], [planCounts], [instanceCounts], [messageCounts], [migrationRows]] = await Promise.all([
    pool.execute(`SELECT status, COUNT(*) AS count FROM hospital_prescriptions GROUP BY status ORDER BY status`),
    pool.execute(`SELECT state, COUNT(*) AS count FROM reminder_plans GROUP BY state ORDER BY state`),
    pool.execute(`SELECT state, COUNT(*) AS count FROM reminder_instances GROUP BY state ORDER BY state`),
    pool.execute(`SELECT state, COUNT(*) AS count FROM message_outbox GROUP BY state ORDER BY state`),
    pool.execute('SELECT filename, checksum, applied_at AS appliedAt FROM schema_migrations ORDER BY filename')
  ]);
  const [syncRows] = await pool.execute(
    `SELECT id, status, dispensed_status AS dispensedStatus, source_updated_at AS sourceUpdatedAt,
            source_version AS sourceVersion
       FROM hospital_prescriptions ORDER BY source_updated_at DESC LIMIT 20`
  );
  const [exceptionRows] = await pool.execute(
    `SELECT 'medical-order-incomplete' AS code, COUNT(*) AS count
       FROM prescription_items WHERE completeness NOT IN ('complete','complete-high-risk','as-needed')
     UNION ALL
     SELECT 'message-final-failure' AS code, COUNT(*) AS count FROM message_outbox WHERE state = 'failed'
     UNION ALL
     SELECT 'authorization-invalid' AS code, COUNT(*) AS count FROM family_authorizations WHERE status <> 'active'`
  );
  const countMap = (rows) => Object.fromEntries(rows.map((row) => [row.state || row.status, Number(row.count)]));
  const ref = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
  response.json({
    data: {
      simulation: true,
      simulationLabel: '虚构演示运行数据，不连接真实医院、身份或微信',
      prescriptionSync: {
        provider: 'mock-hospital-adapter',
        byStatus: countMap(prescriptionCounts),
        latest: syncRows.map((row) => ({
          recordRef: ref(row.id),
          status: row.status,
          dispensedStatus: row.dispensedStatus,
          sourceUpdatedAt: row.sourceUpdatedAt,
          sourceVersionRef: ref(row.sourceVersion)
        }))
      },
      reminderJobs: { plansByState: countMap(planCounts), instancesByState: countMap(instanceCounts) },
      messages: { provider: 'mock-wechat', byState: countMap(messageCounts) },
      exceptions: exceptionRows.map((row) => ({ code: row.code, count: Number(row.count) })),
      migrations: migrationRows.map((row) => ({ filename: row.filename, checksum: row.checksum, appliedAt: row.appliedAt }))
    }
  });
});

apiRouter.post('/admin/outbox/process', async (request, response) => {
  assertDemoAdmin(request);
  const limit = Math.min(100, Number(request.body?.limit) || 20);
  const result = await idempotentMutation({
    request,
    operation: 'admin-outbox.process',
    body: { limit },
    work: () => processOutboxBatch(limit)
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.post('/admin/outbox/:outboxId/retry', async (request, response) => {
  assertDemoAdmin(request);
  const result = await idempotentMutation({
    request,
    operation: 'admin-outbox.retry',
    body: { outboxId: request.params.outboxId },
    work: async (connection) => {
      const data = await retryFailedOutbox(connection, {
        actor: request.actor, outboxId: request.params.outboxId, requestId: request.requestId
      });
      if (!data) throw notFound('消息发件箱记录');
      return data;
    }
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.post('/admin/prescriptions/:prescriptionId/state', async (request, response) => {
  assertDemoAdmin(request);
  const payload = parse(z.object({
    status: z.enum(['withdrawn', 'stopped', 'changed']),
    sourceVersion: z.string().min(1).max(64),
    reason: z.string().trim().max(240).optional()
  }), request.body);
  const result = await idempotentMutation({
    request,
    operation: 'demo-prescription.state',
    body: { ...payload, prescriptionId: request.params.prescriptionId },
    work: (connection) => applyPrescriptionStatus(connection, {
      actor: request.actor, prescriptionId: request.params.prescriptionId, ...payload, requestId: request.requestId
    })
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

apiRouter.post('/admin/authorizations/:authorizationId/revoke', async (request, response) => {
  assertDemoAdmin(request);
  const result = await idempotentMutation({
    request,
    operation: 'demo-authorization.revoke',
    body: { authorizationId: request.params.authorizationId },
    work: (connection) => revokeAuthorization(connection, {
      actor: request.actor, authorizationId: request.params.authorizationId, requestId: request.requestId
    })
  });
  response.setHeader('Idempotent-Replay', String(result.replay)).status(result.status).json({ data: result.response });
});

const drugLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const drugSearchCache = new Map();
const drugDetailCache = new Map();
const cacheTtlMs = 10 * 60 * 1000;

apiRouter.get('/drug-manuals/search', drugLimiter, async (request, response) => {
  const query = String(request.query.q || '').trim();
  const page = Math.max(1, Number(request.query.page) || 1);
  const maxResult = Math.min(20, Math.max(1, Number(request.query.maxResult) || 10));
  const key = `${query.toLowerCase()}|${page}|${maxResult}`;
  const cached = drugSearchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return response.json({ ...cached.data, cached: true });
  try {
    const data = await queryDrugs({ query, page, maxResult, baseUrl: config.showApi.baseUrl, appKey: config.showApi.appKey });
    const expiresAt = Date.now() + cacheTtlMs;
    drugSearchCache.set(key, { data, expiresAt });
    for (const item of data.items) drugDetailCache.set(item.upstreamId, { data: item, expiresAt });
    response.json({ ...data, cached: false });
  } catch (error) {
    if (error instanceof DrugApiError) throw new AppError(error.status, error.code, error.message);
    throw error;
  }
});

apiRouter.get('/drug-manuals/detail/:drugId', drugLimiter, async (request, response) => {
  const cached = drugDetailCache.get(request.params.drugId);
  if (cached && cached.expiresAt > Date.now()) return response.json({ item: cached.data, cached: true });
  try {
    const item = await queryDrugById({ id: request.params.drugId, baseUrl: config.showApi.baseUrl, appKey: config.showApi.appKey });
    if (!item) throw notFound('药品信息');
    drugDetailCache.set(item.upstreamId, { data: item, expiresAt: Date.now() + cacheTtlMs });
    response.json({ item, cached: false });
  } catch (error) {
    if (error instanceof DrugApiError) throw new AppError(error.status, error.code, error.message);
    throw error;
  }
});
