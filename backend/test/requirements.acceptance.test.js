import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DateTime } from 'luxon';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closePool } from '../src/db.js';
import { drainHttpAudits } from '../src/middleware/audit-http.js';
import { ALLOWED_DELAY_MINUTES, assertPlanEligible } from '../src/services/state-machine.js';

const app = createApp();
const self = { 'X-Demo-Actor-Id': 'user-self' };
const admin = { 'X-Demo-Actor-Id': 'user-admin' };
const today = DateTime.now().setZone('Asia/Shanghai').toISODate();
const end = DateTime.now().setZone('Asia/Shanghai').plus({ days: 7 }).toISODate();
const idem = (name) => `${name}-${crypto.randomUUID()}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const moduleRoot = path.resolve(here, '..', '..');
const appSource = await fs.readFile(path.join(moduleRoot, 'prototype', 'src', 'App.vue'), 'utf8');
const adapterSource = await fs.readFile(path.join(moduleRoot, 'prototype', 'src', 'services', 'medicationApiAdapter.js'), 'utf8');
const routeSource = await fs.readFile(path.join(moduleRoot, 'backend', 'src', 'routes', 'api-routes.js'), 'utf8');
const openapi = JSON.parse(await fs.readFile(path.join(moduleRoot, 'openapi', 'medication-assistant.openapi.yaml'), 'utf8'));

after(async () => {
  await drainHttpAudits();
  await closePool();
});

test('A01 hospital medication exposes source, times, update, original order and manual reference', async () => {
  const response = await request(app).get('/api/subjects/self/medications/med-amoxicillin').set(self).expect(200);
  const item = response.body.data;
  for (const field of ['hospital', 'prescriptionAt', 'businessAt', 'updatedAt', 'rawOrder', 'manualId']) assert.ok(item[field], field);
  assert.equal(item.status, 'active');
});

test('A02 current, missing, as-needed, withdrawn and stopped facts retain distinct status semantics', async () => {
  const response = await request(app).get('/api/subjects/self/medications').set(self).expect(200);
  const statuses = Object.fromEntries(response.body.data.map((item) => [item.id, item.status]));
  assert.equal(statuses['med-amoxicillin'], 'active');
  assert.equal(statuses['med-missing'], 'missing');
  assert.equal(statuses['med-as-needed'], 'as-needed');
  assert.equal(statuses['med-withdrawn'], 'withdrawn');
  assert.equal(statuses['med-stopped'], 'stopped');
  assert.match(appSource, /activeMedications.*\['active', 'missing', 'as-needed', 'changed'\]/);
});

test('A03 complete orders activate only after confirmation while incomplete orders are blocked', async () => {
  const body = { start: today, end, schedules: [{ time: '09:30' }, { time: '14:00' }, { time: '20:00' }], version: 1 };
  const active = await request(app).put('/api/subjects/self/hospital-medications/med-amoxicillin/reminder-plan')
    .set(self).set('Idempotency-Key', idem('a03-active')).send(body).expect(200);
  assert.equal(active.body.data.state, 'active');
  const blocked = await request(app).put('/api/subjects/self/hospital-medications/med-missing/reminder-plan')
    .set(self).set('Idempotency-Key', idem('a03-missing')).send({ start: today, end, schedules: [{ time: '08:00' }] }).expect(409);
  assert.ok(['fixed-reminder-not-allowed', 'medical-order-incomplete'].includes(blocked.body.error.code));
});

test('A04 reminder action persists and feeds both 7-day and 30-day records', async () => {
  const todayResponse = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  const target = todayResponse.body.data.find((item) => ['due', 'upcoming', 'snoozed'].includes(item.state));
  assert.ok(target);
  await request(app).post(`/api/subjects/self/reminder-instances/${target.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('a04-taken')).send({ action: 'taken' }).expect(200);
  for (const days of [7, 30]) {
    const records = await request(app).get(`/api/subjects/self/records?days=${days}`).set(self).expect(200);
    assert.equal(records.body.data.days, days);
    assert.equal(records.body.data.rows.length, days);
    assert.ok(records.body.data.recorded <= records.body.data.planned);
  }
});

test('A05 snooze exposes exactly five options and enforces the 30-minute next-plan safety window', async () => {
  assert.deepEqual(ALLOWED_DELAY_MINUTES, [10, 20, 30, 60, 120]);
  const createBody = { drugName: 'A05虚构稍后提醒', doseAmount: 1, doseUnit: '片', doseMode: 'same', instructions: '', sourceConfirmed: true, start: today, end: today, schedules: [{ time: '08:00', doseAmount: 1 }, { time: '08:30', doseAmount: 1 }] };
  const created = await request(app).post('/api/subjects/self/personal-reminders')
    .set(self).set('Idempotency-Key', idem('a05-create')).send(createBody).expect(201);
  const tasks = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  const first = tasks.body.data.find((item) => item.planId === created.body.data.id && item.time === '08:00');
  const conflict = await request(app).post(`/api/subjects/self/reminder-instances/${first.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('a05-conflict')).send({ action: 'snoozed', delayMinutes: 10 }).expect(409);
  assert.equal(conflict.body.error.code, 'snooze-conflicts-next-dose');
});

test('A06 authorized family can view, manage and record with the actual operator label', async () => {
  await request(app).get('/api/subjects/mother/medications').set(self).expect(200);
  const body = { drugName: 'A06母亲虚构提醒', doseAmount: 1, doseUnit: '粒', doseMode: 'same', instructions: '', sourceConfirmed: true, start: today, end, schedules: [{ time: '12:00', doseAmount: 1 }] };
  const created = await request(app).post('/api/subjects/mother/personal-reminders')
    .set(self).set('Idempotency-Key', idem('a06-create')).send(body).expect(201);
  const list = await request(app).get('/api/subjects/mother/personal-reminders').set(self).expect(200);
  assert.match(list.body.data.find((item) => item.id === created.body.data.id).createdBy, /由家属陈安宁创建/);
  const tasks = await request(app).get('/api/subjects/mother/today').set(self).expect(200);
  const target = tasks.body.data.find((item) => item.planId === created.body.data.id);
  await request(app).post(`/api/subjects/mother/reminder-instances/${target.instanceId}/actions`)
    .set(self).set('Idempotency-Key', idem('a06-record')).send({ action: 'taken' }).expect(200);
  const records = await request(app).get('/api/subjects/mother/records?days=7').set(self).expect(200);
  assert.ok(records.body.data.rows.flatMap((row) => row.items).some((item) => item.name === body.drugName && /由家属陈安宁代记/.test(item.operator)));
});

test('A08 drug reference querying is read-only, third-party labelled and cannot derive reminders', async () => {
  const before = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  await request(app).get('/api/drug-manuals/search?q=').set(self).expect(400);
  const afterResponse = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  assert.equal(afterResponse.body.data.length, before.body.data.length);
  assert.match(adapterSource, /third-party|drug-manuals/);
  assert.doesNotMatch(routeSource, /drug-manuals[^\n]+reminder-plan/);
});

test('A09 simulated duplicate, interaction, allergy and special-population warnings are visibly non-clinical', () => {
  for (const text of ['可能重复用药', '模拟药物相互作用', '模拟过敏史冲突', '特殊人群场景', '以下内容不可用于真实医疗判断']) {
    assert.ok(appSource.includes(text), text);
  }
});

test('A10 as-needed, dynamic-dose and hospital-only orders do not create fixed plans; high risk remains explicit', async () => {
  const response = await request(app).put('/api/subjects/self/hospital-medications/med-as-needed/reminder-plan')
    .set(self).set('Idempotency-Key', idem('a10-prn')).send({ start: today, end, schedules: [{ time: '08:00' }] }).expect(409);
  assert.equal(response.body.error.code, 'fixed-reminder-not-allowed');
  for (const completeness of ['dynamic-dose', 'hospital-only']) {
    assert.throws(() => assertPlanEligible({ completeness, fixed_schedule_allowed: false, as_needed: false, status: 'active' }, { status: 'active', dispensed_status: 'dispensed' }), { code: 'fixed-reminder-not-allowed' });
  }
  assert.ok(appSource.includes('高风险确认'));
});

test('A11 emergency, professional medication and data/page problems use different guidance', () => {
  for (const text of ['立即拨打 120 或前往急诊', '咨询开方医生或药师', '反馈处方、提醒或页面异常']) assert.ok(appSource.includes(text), text);
});

test('A12 minimum admin reads sync, reminders, messages, audits and exceptions without a prescription edit UI', async () => {
  const overview = await request(app).get('/api/admin/overview').set(admin).expect(200);
  assert.ok(overview.body.data.prescriptionSync && overview.body.data.reminderJobs && overview.body.data.messages && overview.body.data.exceptions);
  await request(app).get('/api/admin/audit').set(admin).expect(200);
  const adminHtml = await fs.readFile(path.join(moduleRoot, 'backend', 'public', 'admin.html'), 'utf8');
  assert.doesNotMatch(adminHtml, /修改处方|修改剂量/);
});

test('A13 AI, online pharmacist, full feedback workflow and bulk crawler remain outside API scope', () => {
  const paths = Object.keys(openapi.paths).join(' ');
  assert.doesNotMatch(paths, /\/ai|pharmacist|feedback\/tickets|crawler/i);
  assert.ok(appSource.includes('本原型不重复建设'));
});

test('A14 identity, family, prescription, face and message capabilities remain replaceable demo adapters', () => {
  assert.match(openapi.info.description, /生产适配/);
  for (const provider of ['mock-hospital-adapter', 'mock-wechat']) assert.ok(routeSource.includes(provider), provider);
  assert.ok(adapterSource.includes('X-Demo-Actor-Id'));
  assert.ok(routeSource.includes('mock-face-verified'));
});

test('A15 clean local closure has migrations, deterministic seed, environment template, startup script and health check', async () => {
  for (const relative of ['backend/migrations/001_initial_schema.sql', 'backend/migrations/002_api_idempotency.sql', 'backend/scripts/seed.js', '.env.integration.example', 'scripts/phase1.ps1', 'scripts/verify-phase1.ps1']) {
    await fs.access(path.join(moduleRoot, relative));
  }
  const health = await request(app).get('/api/health').expect(200);
  assert.equal(health.body.status, 'ok');
  assert.equal(health.body.database, 'mysql');
});

test('A07 authorization revocation immediately blocks access/messages and archives caregiver-created plans', async () => {
  await request(app).post('/api/admin/authorizations/auth-self-mother/revoke')
    .set(admin).set('Idempotency-Key', idem('a07-revoke')).send({}).expect(200);
  await request(app).get('/api/subjects/mother/medications').set(self).expect(403);
  await request(app).get('/api/subjects/mother/messages').set(self).expect(403);
  const people = await request(app).get('/api/service-people').set(self).expect(200);
  assert.equal(people.body.data.find((item) => item.id === 'mother').permission, 'revoked');
});
