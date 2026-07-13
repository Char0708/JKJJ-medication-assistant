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
import { normalizeDrug } from '../../prototype/server/showapiDrugApi.js';

const app = createApp();
const self = { 'X-Demo-Actor-Id': 'user-self' };
const idem = (name) => `${name}-${crypto.randomUUID()}`;
const today = DateTime.now().setZone('Asia/Shanghai').toISODate();
const end = DateTime.now().setZone('Asia/Shanghai').plus({ days: 7 }).toISODate();
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

after(async () => {
  await drainHttpAudits();
  await closePool();
});

test('S16 personal reminders remain user statements through create, list, today, edit, pause, resume and delete', async () => {
  const body = { drugName: 'S16虚构个人药品', doseAmount: 1, doseUnit: '片', doseMode: 'same', instructions: '虚构', sourceConfirmed: true, start: today, end, schedules: [{ time: '12:00', doseAmount: 1 }] };
  const created = await request(app).post('/api/subjects/self/personal-reminders').set(self).set('Idempotency-Key', idem('s16-create')).send(body).expect(201);
  assert.equal(created.body.data.sourceLabel, '用户自述');
  const list = await request(app).get('/api/subjects/self/personal-reminders').set(self).expect(200);
  assert.equal(list.body.data.find((item) => item.id === created.body.data.id).sourceType, 'user-statement');
  const todayResponse = await request(app).get('/api/subjects/self/today').set(self).expect(200);
  assert.ok(todayResponse.body.data.some((item) => item.planId === created.body.data.id && item.personal));
  const updated = await request(app).put(`/api/subjects/self/personal-reminders/${created.body.data.id}`).set(self).set('Idempotency-Key', idem('s16-update')).send({ ...body, drugName: 'S16虚构个人药品（修改）', version: 1 }).expect(200);
  const paused = await request(app).patch(`/api/subjects/self/personal-reminders/${created.body.data.id}/status`).set(self).set('Idempotency-Key', idem('s16-pause')).send({ status: 'paused', version: updated.body.data.version }).expect(200);
  const active = await request(app).patch(`/api/subjects/self/personal-reminders/${created.body.data.id}/status`).set(self).set('Idempotency-Key', idem('s16-resume')).send({ status: 'active', version: paused.body.data.version }).expect(200);
  await request(app).delete(`/api/subjects/self/personal-reminders/${created.body.data.id}`).set(self).set('Idempotency-Key', idem('s16-delete')).send({ version: active.body.data.version }).expect(200);
});

test('S17 resident manual summary shows three fields and more details from one third-party record without official-version claims', async () => {
  const appSource = await fs.readFile(path.join(moduleRoot, 'prototype', 'src', 'App.vue'), 'utf8');
  for (const field of ['功能主治', '用法用量', '贮藏条件', '查看更多']) assert.ok(appSource.includes(field), field);
  const normalized = normalizeDrug({ drugId: '000000000000000000000000', drugName: 'S17虚构记录', syz: '字段A', yfyl: '字段B', zc: '字段C' });
  assert.equal(normalized.sourceKind, 'third-party-structured-api');
  assert.equal(normalized.version, '供应商未提供说明书版本');
  assert.deepEqual(Object.values(normalized.sections), ['字段A', '字段B', '字段C']);
  assert.equal(normalized.pdfAvailable, false);
});
