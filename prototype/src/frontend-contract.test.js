import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const appSource = await fs.readFile(path.join(root, 'App.vue'), 'utf8');
const adapterSource = await fs.readFile(path.join(root, 'services', 'medicationApiAdapter.js'), 'utf8');

test('resident runtime imports only the local API adapter and does not persist business state in browser memory storage', () => {
  assert.match(appSource, /from '\.\/services\/medicationApiAdapter'/);
  assert.doesNotMatch(appSource, /mockMedicationAdapter/);
  assert.doesNotMatch(appSource, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(adapterSource, /mockMedicationAdapter/);
});

test('resident page has explicit loading failure, timeout, empty, authorization and upstream degradation states', () => {
  for (const evidence of [
    '正在加载今日用药',
    '读取请求已超时',
    '读取失败，不代表没有处方',
    '暂无符合条件的当前用药',
    '家属授权已失效',
    '说明书服务暂时不可用',
    '未生成替代内容'
  ]) assert.ok(appSource.includes(evidence), evidence);
});

test('resident page keeps hospital facts, user statements and simulated safety content visibly separate', () => {
  for (const evidence of ['医疗事实', '用户自述', '模拟安全场景，不可用于真实医疗判断', '暂停提醒不等同于医生停药']) {
    assert.ok(appSource.includes(evidence), evidence);
  }
  assert.ok(appSource.includes('latestSourceUpdate'));
  assert.doesNotMatch(appSource, /医院数据已更新于 2026-/);
});
