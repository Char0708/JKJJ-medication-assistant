import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closePool, getPool, withTransaction } from '../src/db.js';
import { drainHttpAudits } from '../src/middleware/audit-http.js';
import { enqueueUpcomingMessages } from '../src/services/outbox-service.js';

const app = createApp();
const self = { 'X-Demo-Actor-Id': 'user-self' };
const mother = { 'X-Demo-Actor-Id': 'user-mother' };
const father = { 'X-Demo-Actor-Id': 'user-father' };
const admin = { 'X-Demo-Actor-Id': 'user-admin' };
const today = DateTime.now().setZone('Asia/Shanghai').toISODate();
const end = DateTime.now().setZone('Asia/Shanghai').plus({ days: 7 }).toISODate();
const idem = (name) => `${name}-${crypto.randomUUID()}`;

after(async () => {
  await drainHttpAudits();
  await closePool();
});

test('trusted server identity enforces self, family and unauthorized boundaries', async () => {
  await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  await request(app).get('/api/subjects/mother/medications').set(self).expect(200);
  const ownerDenied = await request(app).get('/api/subjects/self/medications').set(mother).expect(403);
  assert.equal(ownerDenied.body.error.code, 'family-authorization-invalid');
  const strangerDenied = await request(app).get('/api/subjects/mother/medications').set(father).expect(403);
  assert.equal(strangerDenied.body.error.code, 'family-authorization-invalid');
  await request(app).get('/api/subjects/self/medications').set({ 'X-Demo-Actor-Id': 'client-invented-user' }).expect(401);
});

test('invalid snooze options and reused idempotency keys cannot mutate reminder facts', async () => {
  const todayResponse = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  const candidates = todayResponse.body.data.filter((item) => ['due', 'upcoming', 'snoozed'].includes(item.state));
  assert.ok(candidates.length >= 2);

  const invalid = await request(app)
    .post(`/api/subjects/self/reminder-instances/${candidates[0].instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('invalid-snooze'))
    .send({ action: 'snoozed', delayMinutes: 15 }).expect(400);
  assert.equal(invalid.body.error.code, 'invalid-snooze-delay');

  const key = idem('terminal-action');
  await request(app).post(`/api/subjects/self/reminder-instances/${candidates[0].instanceId}/actions`)
    .set(self).set('Idempotency-Key', key).send({ action: 'taken' }).expect(200);
  const reused = await request(app).post(`/api/subjects/self/reminder-instances/${candidates[1].instanceId}/actions`)
    .set(self).set('Idempotency-Key', key).send({ action: 'skipped' }).expect(409);
  assert.equal(reused.body.error.code, 'idempotency-key-reused');
  const terminal = await request(app).post(`/api/subjects/self/reminder-instances/${candidates[0].instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('terminal-repeat')).send({ action: 'skipped' }).expect(409);
  assert.equal(terminal.body.error.code, 'instance-already-handled');
  const [actions] = await getPool().execute('SELECT COUNT(*) AS count FROM reminder_actions WHERE instance_id = ?', [candidates[0].instanceId]);
  assert.equal(actions[0].count, 1);
});

test('high-risk dose confirmation is mandatory and explicit confirmation succeeds', async () => {
  const plan = { start: today, end, schedules: [{ time: '07:30' }], version: 1 };
  const blocked = await request(app).put('/api/subjects/mother/hospital-medications/med-insulin/reminder-plan')
    .set(self).set('Idempotency-Key', idem('risk-blocked')).send(plan).expect(409);
  assert.equal(blocked.body.error.code, 'high-risk-confirmation-required');
  const accepted = await request(app).put('/api/subjects/mother/hospital-medications/med-insulin/reminder-plan')
    .set(self).set('Idempotency-Key', idem('risk-confirmed')).send({ ...plan, highRiskConfirmed: true }).expect(200);
  assert.equal(accepted.body.data.state, 'active');
});

test('family actions are labelled using the subject owner rather than a fixed demo user', async () => {
  const current = await request(app).get('/api/subjects/mother/today').set(self).expect(200);
  const target = current.body.data.find((item) => ['due', 'upcoming', 'snoozed'].includes(item.state));
  assert.ok(target);
  await request(app).post(`/api/subjects/mother/reminder-instances/${target.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('family-today-label')).send({ action: 'taken' }).expect(200);
  const afterAction = await request(app).get('/api/subjects/mother/today').set(self).expect(200);
  assert.equal(afterAction.body.data.find((item) => item.instanceId === target.instanceId).state, 'done-by-family');
});

test('outbox enqueue is deduplicated and failure retry stops at the configured maximum', async () => {
  await withTransaction(enqueueUpcomingMessages);
  const [before] = await getPool().execute('SELECT COUNT(*) AS count FROM message_outbox');
  await withTransaction(enqueueUpcomingMessages);
  const [after] = await getPool().execute('SELECT COUNT(*) AS count FROM message_outbox');
  assert.equal(after[0].count, before[0].count);

  const [rows] = await getPool().execute("SELECT id, subject_id AS subjectId FROM message_outbox WHERE recipient_user_id = 'user-self' LIMIT 1");
  assert.ok(rows[0]);
  await getPool().execute("UPDATE message_outbox SET simulate_outcome = 'always-fail', state = 'pending', attempt_count = 0, next_attempt_at = UTC_TIMESTAMP(3) WHERE id = ?", [rows[0].id]);
  await getPool().execute('DELETE FROM message_attempts WHERE outbox_id = ?', [rows[0].id]);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await getPool().execute("UPDATE message_outbox SET next_attempt_at = UTC_TIMESTAMP(3) WHERE id = ? AND state IN ('pending','retry-scheduled')", [rows[0].id]);
    await request(app).post('/api/admin/outbox/process').set(admin).set('Idempotency-Key', idem(`worker-${attempt}`)).send({ limit: 100 }).expect(200);
  }
  const retry = await request(app).post(`/api/subjects/${rows[0].subjectId}/messages/${rows[0].id}/retry`)
    .set(self).set('Idempotency-Key', idem('retry-after-limit')).send({}).expect(200);
  assert.equal(retry.body.data.retryAccepted, false);
  const [attempts] = await getPool().execute('SELECT attempt_no AS attemptNo FROM message_attempts WHERE outbox_id = ? ORDER BY attempt_no', [rows[0].id]);
  assert.deepEqual(attempts.map((item) => item.attemptNo), [1, 2, 3]);
});

test('pause, withdrawal, stop and change preserve hospital facts while cancelling future work', async () => {
  const medications = await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  const amlodipine = medications.body.data.find((item) => item.id === 'med-amlodipine');
  const paused = await request(app).patch('/api/subjects/self/hospital-medications/med-amlodipine/reminder-plan/status')
    .set(self).set('Idempotency-Key', idem('pause-not-stop')).send({ state: 'paused', version: amlodipine.reminder.version }).expect(200);
  assert.equal(paused.body.data.state, 'paused');
  const [prescriptionBefore] = await getPool().execute("SELECT status FROM hospital_prescriptions WHERE id = 'rx-amlodipine'");
  assert.equal(prescriptionBefore[0].status, 'active');

  for (const transition of [
    ['rx-amlodipine', 'withdrawn', 'rx-amlodipine-v3'],
    ['rx-metformin', 'stopped', 'rx-metformin-v2'],
    ['rx-amoxicillin', 'changed', 'rx-amoxicillin-v2']
  ]) {
    await request(app).post(`/api/admin/prescriptions/${transition[0]}/state`)
      .set(admin).set('Idempotency-Key', idem(`rx-${transition[1]}`))
      .send({ status: transition[1], sourceVersion: transition[2], reason: '虚构验收状态变化' }).expect(200);
  }
  const [states] = await getPool().execute(
    "SELECT prescription_item_id AS itemId, state FROM reminder_plans WHERE prescription_item_id IN ('med-amlodipine','med-metformin','med-amoxicillin')"
  );
  const stateByItem = Object.fromEntries(states.map((row) => [row.itemId, row.state]));
  assert.equal(stateByItem['med-amlodipine'], 'stopped');
  assert.equal(stateByItem['med-metformin'], 'stopped');
  assert.equal(stateByItem['med-amoxicillin'], 'reconfirmation-required');
  const [future] = await getPool().execute(
    "SELECT COUNT(*) AS count FROM reminder_instances WHERE plan_id IN ('plan-amlodipine','plan-metformin','plan-amoxicillin') AND state IN ('scheduled','due','snoozed','paused')"
  );
  assert.equal(future[0].count, 0);
});

test('admin overview exposes simulated sync, reminder, message, exception and migration evidence', async () => {
  const overview = await request(app).get('/api/admin/overview').set(admin).expect(200);
  assert.equal(overview.body.data.simulation, true);
  assert.equal(overview.body.data.prescriptionSync.provider, 'mock-hospital-adapter');
  assert.equal(overview.body.data.messages.provider, 'mock-wechat');
  assert.ok(overview.body.data.migrations.length >= 2);
  assert.ok(Array.isArray(overview.body.data.exceptions));
  assert.equal(JSON.stringify(overview.body.data).includes('raw_order'), false);
});

test('request and domain audits record actor, subject, outcome and hashed resources without injected secrets', async () => {
  const fakeSecret = 'Bearer fake-sensitive-token-123';
  const response = await request(app).get('/api/subjects/self/records?days=7')
    .set(self).set('X-Request-Id', fakeSecret).expect(200);
  assert.notEqual(response.headers['x-request-id'], fakeSecret);
  await request(app).get('/api/subjects/self/medications').set(father).expect(403);
  await drainHttpAudits();
  const [rows] = await getPool().execute(
    `SELECT actor_user_id AS actorUserId, subject_id AS subjectId, event_type AS eventType,
            resource_id_hash AS resourceIdHash, outcome, reason_code AS reasonCode, metadata, request_id AS requestId
       FROM audit_logs ORDER BY id DESC`
  );
  assert.ok(rows.some((row) => row.actorUserId === 'user-self' && row.subjectId === 'self' && row.eventType === 'api-request.read' && row.outcome === 'success'));
  assert.ok(rows.some((row) => row.actorUserId === 'user-father' && row.subjectId === 'self' && row.outcome === 'denied' && row.reasonCode === 'family-authorization-invalid'));
  assert.ok(rows.filter((row) => row.resourceIdHash).every((row) => /^[a-f\d]{64}$/.test(row.resourceIdHash)));
  assert.equal(JSON.stringify(rows).includes(fakeSecret), false);
});

test('authorization revocation immediately blocks reads, mutations, records and caregiver messages', async () => {
  const body = {
    drugName: '撤权归档虚构提醒', doseAmount: 1, doseUnit: '片', doseMode: 'same', instructions: '',
    sourceConfirmed: true, start: today, end, schedules: [{ time: '12:00', doseAmount: 1 }]
  };
  const created = await request(app).post('/api/subjects/mother/personal-reminders')
    .set(self).set('Idempotency-Key', idem('pre-revoke-create')).send(body).expect(201);
  const beforeRevokeToday = await request(app).get('/api/subjects/mother/today').set(self).expect(200);
  const actionTarget = beforeRevokeToday.body.data.find((item) => item.planId === created.body.data.id);
  assert.ok(actionTarget);
  await request(app).post('/api/admin/authorizations/auth-self-mother/revoke')
    .set(admin).set('Idempotency-Key', idem('revoke-now')).send({}).expect(200);
  await request(app).get('/api/subjects/mother/medications').set(self).expect(403);
  await request(app).get('/api/subjects/mother/records?days=7').set(self).expect(403);
  await request(app).get('/api/subjects/mother/messages').set(self).expect(403);
  await request(app).post('/api/subjects/mother/personal-reminders')
    .set(self).set('Idempotency-Key', idem('post-revoke-create')).send(body).expect(403);
  await request(app).post(`/api/subjects/mother/reminder-instances/${actionTarget.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('post-revoke-record')).send({ action: 'taken' }).expect(403);
  const [plan] = await getPool().execute('SELECT state FROM reminder_plans WHERE personal_reminder_id = ?', [created.body.data.id]);
  assert.equal(plan[0].state, 'archived');
  const [messages] = await getPool().execute(
    "SELECT COUNT(*) AS count FROM message_outbox WHERE recipient_user_id = 'user-self' AND subject_id = 'mother' AND state IN ('pending','processing','retry-scheduled')"
  );
  assert.equal(messages[0].count, 0);
});
