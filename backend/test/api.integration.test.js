import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closePool, getPool } from '../src/db.js';
import { drainHttpAudits } from '../src/middleware/audit-http.js';

const app = createApp();
const self = { 'X-Demo-Actor-Id': 'user-self' };
const admin = { 'X-Demo-Actor-Id': 'user-admin' };
const today = DateTime.now().setZone('Asia/Shanghai').toISODate();
const end = DateTime.now().setZone('Asia/Shanghai').plus({ days: 7 }).toISODate();
const idem = (name) => `${name}-${crypto.randomUUID()}`;

after(async () => {
  await drainHttpAudits();
  await closePool();
});

test('service people and family permissions come from the server', async () => {
  const response = await request(app).get('/api/service-people').set(self).expect(200);
  assert.equal(response.body.data.length, 3);
  assert.equal(response.body.data.find((person) => person.id === 'mother').permission, 'active');
  assert.equal(response.body.data.find((person) => person.id === 'father').permission, 'expired');
  await request(app).get('/api/subjects/mother/medications').set(self).expect(200);
  const denied = await request(app).get('/api/subjects/mother/medications').set({ 'X-Demo-Actor-Id': 'user-father' }).expect(403);
  assert.equal(denied.body.error.code, 'family-authorization-invalid');
});

test('current medication query exposes missing, as-needed, withdrawn and stopped states', async () => {
  const response = await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  const statuses = new Map(response.body.data.map((item) => [item.id, item.status]));
  assert.equal(statuses.get('med-missing'), 'missing');
  assert.equal(statuses.get('med-as-needed'), 'as-needed');
  assert.equal(statuses.get('med-withdrawn'), 'withdrawn');
  assert.equal(statuses.get('med-stopped'), 'stopped');
});

test('incomplete orders and as-needed drugs cannot create fixed reminder plans', async () => {
  const body = { start: today, end, schedules: [{ time: '08:00' }] };
  const missing = await request(app)
    .put('/api/subjects/self/hospital-medications/med-missing/reminder-plan')
    .set(self).set('Idempotency-Key', idem('missing')).send(body).expect(409);
  assert.ok(['fixed-reminder-not-allowed', 'medical-order-incomplete'].includes(missing.body.error.code));
  const asNeeded = await request(app)
    .put('/api/subjects/self/hospital-medications/med-as-needed/reminder-plan')
    .set(self).set('Idempotency-Key', idem('as-needed')).send(body).expect(409);
  assert.equal(asNeeded.body.error.code, 'fixed-reminder-not-allowed');
});

test('high-risk hospital plans require explicit dose confirmation', async () => {
  const body = { start: today, end, schedules: [{ time: '07:30' }], version: 1 };
  const blocked = await request(app)
    .put('/api/subjects/mother/hospital-medications/med-insulin/reminder-plan')
    .set(self).set('Idempotency-Key', idem('insulin-blocked')).send(body).expect(409);
  assert.equal(blocked.body.error.code, 'high-risk-confirmation-required');
});

test('hospital reminder update is optimistic and idempotent', async () => {
  const key = idem('hospital-plan');
  const body = { start: today, end, schedules: [{ time: '09:30' }, { time: '14:00' }, { time: '20:00' }], version: 1 };
  const first = await request(app)
    .put('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan')
    .set(self).set('Idempotency-Key', key).send(body).expect(200);
  const replay = await request(app)
    .put('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan')
    .set(self).set('Idempotency-Key', key).send(body).expect(200);
  assert.equal(first.headers['idempotent-replay'], 'false');
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(replay.body.data.id, first.body.data.id);
});

test('hospital reminder plan can pause, resume and stop without changing the prescription', async () => {
  const medications = await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  const currentVersion = medications.body.data.find((item) => item.id === 'med-amoxicillin').reminder.version;
  const paused = await request(app).patch('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan/status')
    .set(self).set('Idempotency-Key', idem('hospital-pause')).send({ state: 'paused', version: currentVersion }).expect(200);
  assert.equal(paused.body.data.state, 'paused');
  const resumed = await request(app).patch('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan/status')
    .set(self).set('Idempotency-Key', idem('hospital-resume')).send({ state: 'active', version: paused.body.data.version }).expect(200);
  assert.equal(resumed.body.data.state, 'active');
  const stopped = await request(app).patch('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan/status')
    .set(self).set('Idempotency-Key', idem('hospital-stop')).send({ state: 'stopped', version: resumed.body.data.version }).expect(200);
  assert.equal(stopped.body.data.state, 'stopped');
  const [prescriptions] = await getPool().execute("SELECT status FROM hospital_prescriptions WHERE id = 'rx-amoxicillin'");
  assert.equal(prescriptions[0].status, 'active');
});

test('personal reminder create, edit, pause, resume and delete persist as user statements', async () => {
  const createBody = {
    drugName: '虚构个人提醒药品', doseAmount: 1, doseUnit: '片', doseMode: 'same',
    instructions: '用户自述测试', sourceConfirmed: true, start: today, end,
    schedules: [{ time: '08:00', doseAmount: 1 }]
  };
  const created = await request(app).post('/api/subjects/self/personal-reminders')
    .set(self).set('Idempotency-Key', idem('personal-create')).send(createBody).expect(201);
  const reminderId = created.body.data.id;
  assert.equal(created.body.data.sourceLabel, '用户自述');
  const updated = await request(app).put(`/api/subjects/self/personal-reminders/${reminderId}`)
    .set(self).set('Idempotency-Key', idem('personal-update'))
    .send({ ...createBody, drugName: '虚构个人提醒药品（修改）', version: 1 }).expect(200);
  assert.equal(updated.body.data.version, 2);
  const paused = await request(app).patch(`/api/subjects/self/personal-reminders/${reminderId}/status`)
    .set(self).set('Idempotency-Key', idem('personal-pause')).send({ status: 'paused', version: 2 }).expect(200);
  const resumed = await request(app).patch(`/api/subjects/self/personal-reminders/${reminderId}/status`)
    .set(self).set('Idempotency-Key', idem('personal-resume')).send({ status: 'active', version: paused.body.data.version }).expect(200);
  await request(app).delete(`/api/subjects/self/personal-reminders/${reminderId}`)
    .set(self).set('Idempotency-Key', idem('personal-delete')).send({ version: resumed.body.data.version }).expect(200);
  const list = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  assert.equal(list.body.data.some((item) => item.id === reminderId), false);
});

test('simultaneous requests with one idempotency key create only one personal reminder', async () => {
  const body = {
    drugName: '并发幂等虚构提醒', doseAmount: 1, doseUnit: '片', doseMode: 'same',
    instructions: '', sourceConfirmed: true, start: today, end,
    schedules: [{ time: '10:00', doseAmount: 1 }]
  };
  const key = idem('concurrent-create');
  const send = () => request(app).post('/api/subjects/self/personal-reminders')
    .set(self).set('Idempotency-Key', key).send(body);
  const [first, second] = await Promise.all([send(), send()]);
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(first.body.data.id, second.body.data.id);
  assert.ok([first.headers['idempotent-replay'], second.headers['idempotent-replay']].includes('true'));
  const [count] = await getPool().execute("SELECT COUNT(*) AS count FROM personal_reminders WHERE drug_name = '并发幂等虚构提醒'");
  assert.equal(count[0].count, 1);
});

test('authorized family member can create and record, unauthorized actor is denied', async () => {
  const body = {
    drugName: '母亲的虚构用户自述', doseAmount: 1, doseUnit: '粒', doseMode: 'same',
    instructions: '', sourceConfirmed: true, start: today, end,
    schedules: [{ time: '12:00', doseAmount: 1 }]
  };
  const created = await request(app).post('/api/subjects/mother/personal-reminders')
    .set(self).set('Idempotency-Key', idem('family-create')).send(body).expect(201);
  assert.equal(created.body.data.status, 'active');
  const familyList = await request(app).get('/api/subjects/mother/personal-reminders').set(self).expect(200);
  assert.equal(familyList.body.data.find((item) => item.id === created.body.data.id).createdBy, '由家属陈安宁创建');
  const familyToday = await request(app).get('/api/subjects/mother/today').set(self).expect(200);
  const familyInstance = familyToday.body.data.find((item) => item.planId === created.body.data.id);
  await request(app).post(`/api/subjects/mother/reminder-instances/${familyInstance.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('family-record')).send({ action: 'taken' }).expect(200);
  const familyRecords = await request(app).get('/api/subjects/mother/records?days=7').set(self).expect(200);
  const recordedByFamily = familyRecords.body.data.rows.flatMap((row) => row.items)
    .find((item) => item.name === body.drugName && item.action === '已服');
  assert.equal(recordedByFamily.operator, '由家属陈安宁代记');
  await request(app).post('/api/subjects/mother/personal-reminders')
    .set({ 'X-Demo-Actor-Id': 'user-father' }).set('Idempotency-Key', idem('family-denied')).send(body).expect(403);
});

test('same-day reminders are ordered and a taken action is durable and idempotent', async () => {
  const todayResponse = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  const times = todayResponse.body.data.map((item) => item.time);
  assert.deepEqual(times, [...times].sort());
  const instance = todayResponse.body.data.find((item) => ['upcoming', 'due'].includes(item.state));
  const key = idem('taken');
  const first = await request(app).post(`/api/subjects/self/reminder-instances/${instance.instanceId}/actions`)
    .set(self).set('Idempotency-Key', key).send({ action: 'taken' }).expect(200);
  const replay = await request(app).post(`/api/subjects/self/reminder-instances/${instance.instanceId}/actions`)
    .set(self).set('Idempotency-Key', key).send({ action: 'taken' }).expect(200);
  assert.equal(first.body.data.resultState, 'taken');
  assert.equal(replay.body.data.idempotentReplay, true);
});

test('snooze that approaches the next schedule is blocked', async () => {
  const createBody = {
    drugName: '稍后冲突测试', doseAmount: 1, doseUnit: '片', doseMode: 'same', instructions: '',
    sourceConfirmed: true, start: today, end: today,
    schedules: [{ time: '08:00', doseAmount: 1 }, { time: '08:30', doseAmount: 1 }]
  };
  const created = await request(app).post('/api/subjects/self/personal-reminders')
    .set(self).set('Idempotency-Key', idem('conflict-create')).send(createBody).expect(201);
  const todayResponse = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  const first = todayResponse.body.data.find((item) => item.planId === created.body.data.id && item.time === '08:00');
  const blocked = await request(app).post(`/api/subjects/self/reminder-instances/${first.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('snooze-conflict')).send({ action: 'snoozed', delayMinutes: 10 }).expect(409);
  assert.equal(blocked.body.error.code, 'snooze-conflicts-next-dose');
});

test('7-day and 30-day API statistics equal persisted instance/action counts', async () => {
  for (const days of [7, 30]) {
    const response = await request(app).get(`/api/subjects/self/records?days=${days}`).set(self).expect(200);
    assert.equal(response.body.data.rows.length, days);
    assert.equal(response.body.data.planned, response.body.data.rows.reduce((sum, row) => sum + row.planned, 0));
    assert.equal(response.body.data.recorded, response.body.data.rows.reduce((sum, row) => sum + row.recorded, 0));
    assert.ok(response.body.data.recorded <= response.body.data.planned);
  }
});

test('drug reference input validation cannot change reminder data', async () => {
  const before = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  await request(app).get('/api/drug-manuals/search?q=').set(self).expect(400);
  const afterResponse = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  assert.equal(afterResponse.body.data.length, before.body.data.length);
});

test('outbox failure stops after the configured maximum and never duplicates attempts', async () => {
  const [rows] = await getPool().execute("SELECT id FROM message_outbox WHERE simulate_outcome = 'always-fail' LIMIT 1");
  assert.ok(rows[0]);
  const outboxId = rows[0].id;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await getPool().execute("UPDATE message_outbox SET next_attempt_at = UTC_TIMESTAMP(3) WHERE id = ? AND state IN ('pending','retry-scheduled')", [outboxId]);
    await request(app).post('/api/admin/outbox/process').set(admin).set('Idempotency-Key', idem('outbox-process')).send({ limit: 50 }).expect(200);
  }
  const [outbox] = await getPool().execute('SELECT state, attempt_count AS attemptCount FROM message_outbox WHERE id = ?', [outboxId]);
  const [attempts] = await getPool().execute('SELECT attempt_no AS attemptNo FROM message_attempts WHERE outbox_id = ? ORDER BY attempt_no', [outboxId]);
  assert.equal(outbox[0].state, 'failed');
  assert.equal(outbox[0].attemptCount, 3);
  assert.deepEqual(attempts.map((item) => item.attemptNo), [1, 2, 3]);
  await request(app).post('/api/admin/outbox/process').set(admin).set('Idempotency-Key', idem('outbox-process-final')).send({ limit: 50 }).expect(200);
  const [afterAttempts] = await getPool().execute('SELECT COUNT(*) AS count FROM message_attempts WHERE outbox_id = ?', [outboxId]);
  assert.equal(afterAttempts[0].count, 3);
});

test('subject message status and read-only admin outbox/audit endpoints are queryable', async () => {
  const subjectMessages = await request(app).get('/api/subjects/self/messages').set(self).expect(200);
  assert.ok(subjectMessages.body.data.length > 0);
  const outbox = await request(app).get('/api/admin/outbox').set(admin).expect(200);
  const audit = await request(app).get('/api/admin/audit').set(admin).expect(200);
  assert.ok(outbox.body.data.length > 0);
  assert.ok(Array.isArray(audit.body.data));
});

test('prescription change requires reconfirmation and cancels future instances', async () => {
  const response = await request(app).post('/api/admin/prescriptions/rx-amoxicillin/state')
    .set(admin).set('Idempotency-Key', idem('rx-change'))
    .send({ status: 'changed', sourceVersion: 'rx-amoxicillin-v2', reason: '模拟关键医嘱变化' }).expect(200);
  assert.equal(response.body.data.requiresReconfirmation, true);
  const [plans] = await getPool().execute("SELECT state FROM reminder_plans WHERE prescription_item_id = 'med-amoxicillin'");
  assert.equal(plans[0].state, 'reconfirmation-required');
  const [future] = await getPool().execute("SELECT COUNT(*) AS count FROM reminder_instances WHERE plan_id = 'plan-amoxicillin' AND state IN ('scheduled','due','snoozed')");
  assert.equal(future[0].count, 0);
});

test('authorization revocation immediately blocks access and cancels caregiver messages', async () => {
  const response = await request(app).post('/api/admin/authorizations/auth-self-mother/revoke')
    .set(admin).set('Idempotency-Key', idem('auth-revoke')).send({}).expect(200);
  assert.equal(response.body.data.status, 'revoked');
  await request(app).get('/api/subjects/mother/medications').set(self).expect(403);
  const [messages] = await getPool().execute(
    "SELECT COUNT(*) AS count FROM message_outbox WHERE recipient_user_id = 'user-self' AND subject_id = 'mother' AND state IN ('pending','processing','retry-scheduled')"
  );
  assert.equal(messages[0].count, 0);
});
