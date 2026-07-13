import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { DateTime } from 'luxon';
import { createApp } from '../src/app.js';
import { closePool } from '../src/db.js';
import { drainHttpAudits } from '../src/middleware/audit-http.js';

const app = createApp();
const self = { 'X-Demo-Actor-Id': 'user-self' };
const admin = { 'X-Demo-Actor-Id': 'user-admin' };
const idem = (name) => `${name}-${crypto.randomUUID()}`;

after(async () => {
  await drainHttpAudits();
  await closePool();
});

test('health, service people and medication responses satisfy required contract fields', async () => {
  const health = await request(app).get('/api/health').expect(200);
  assert.deepEqual([health.body.status, health.body.database], ['ok', 'mysql']);
  assert.ok(health.body.timezone);
  const people = await request(app).get('/api/service-people').set(self).expect(200);
  assert.ok(people.body.data.every((item) => item.id && item.name && Array.isArray(item.permissions)));
  const medications = await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  assert.ok(medications.body.data.every((item) => item.id && item.prescriptionId && item.rawOrder && item.reminder));
});

test('contract errors expose only code, safe message and validated request id', async () => {
  const response = await request(app).get('/api/subjects/self/records?days=14').set(self).expect(400);
  assert.deepEqual(Object.keys(response.body.error).sort(), ['code', 'details', 'message', 'requestId'].sort());
  assert.equal(response.body.error.code, 'validation-failed');
  assert.match(response.body.error.requestId, /^[A-Za-z0-9._:-]{8,64}$/);
  assert.equal(JSON.stringify(response.body).includes('SHOWAPI_DRUG_API_APPKEY'), false);
});

test('personal reminder contract persists user-statement ownership', async () => {
  const today = DateTime.now().setZone('Asia/Shanghai').toISODate();
  const body = {
    drugName: 'OpenAPI 合同虚构提醒', doseAmount: 1, doseUnit: '片', doseMode: 'same',
    instructions: '虚构合同样例', sourceConfirmed: true, start: today, end: today,
    schedules: [{ time: '12:00', doseAmount: 1 }]
  };
  const created = await request(app).post('/api/subjects/self/personal-reminders')
    .set(self).set('Idempotency-Key', idem('openapi-personal')).send(body).expect(201);
  assert.equal(created.body.data.sourceLabel, '用户自述');
  const list = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  const saved = list.body.data.find((item) => item.id === created.body.data.id);
  assert.equal(saved.sourceType, 'user-statement');
  assert.equal(saved.sourceLabel, '用户自述');
});

test('admin overview contract stays explicitly simulated and excludes full medical order content', async () => {
  const response = await request(app).get('/api/admin/overview').set(admin).expect(200);
  assert.equal(response.body.data.simulation, true);
  assert.match(response.body.data.simulationLabel, /虚构演示/);
  assert.ok(Array.isArray(response.body.data.migrations));
  assert.equal(JSON.stringify(response.body).includes('rawOrder'), false);
});
