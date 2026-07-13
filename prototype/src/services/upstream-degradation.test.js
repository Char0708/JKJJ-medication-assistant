import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDrug, queryDrugs } from '../../server/showapiDrugApi.js';

test('ShowAPI network failure returns an explicit upstream error instead of fabricated content', async () => {
  await assert.rejects(
    queryDrugs({
      query: '虚构药品',
      baseUrl: 'https://route.showapi.test',
      appKey: 'test-key',
      fetchImpl: async () => { throw new TypeError('network failed'); }
    }),
    (error) => error.code === 'upstream-unavailable' && error.status === 502
  );
});

test('missing supplier fields remain explicitly missing and are not combined with another record', () => {
  const normalized = normalizeDrug({ drugId: 'record-only', drugName: '虚构药品' });
  assert.equal(normalized.sourceKind, 'third-party-structured-api');
  assert.equal(normalized.sections.dosage, '供应商未提供用法用量字段。');
  assert.equal(normalized.sections.storage, '供应商未提供贮藏条件字段。');
  assert.equal(normalized.pdfAvailable, false);
  assert.equal(JSON.stringify(normalized).includes('AI补齐'), false);
});
