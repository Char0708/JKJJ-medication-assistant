import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { showapiRegistryPath, validateShowapiRegistry } from '../lib/showapi-contract-validator.mjs';

const loadRegistry = async () => JSON.parse(await readFile(showapiRegistryPath, 'utf8'));

test('ShowAPI 十药语料通过 Schema、业务规则和原始响应校验', async () => {
  const registry = await loadRegistry();
  const result = await validateShowapiRegistry(registry);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});
test('代表记录不得成为运行时自动选择', async () => {
  const registry = await loadRegistry();
  registry.selectionPolicy.runtimeAutoSelect = true;
  const result = await validateShowapiRegistry(registry, { checkFiles: false });
  assert.equal(result.valid, false);
});

test('疫苗或注射剂不能进入一期十药语料', async () => {
  const registry = await loadRegistry();
  registry.samples[0].representativeRecord.drugName = '合成测试注射液';
  const result = await validateShowapiRegistry(registry, { checkFiles: false });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.message.includes('疫苗或注射剂')));
});

test('药品参考信息不能生成固定提醒', async () => {
  const registry = await loadRegistry();
  registry.samples[0].eligibility.fixedReminder = 'eligible';
  const result = await validateShowapiRegistry(registry, { checkFiles: false });
  assert.equal(result.valid, false);
});
