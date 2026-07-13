import assert from 'node:assert/strict';
import test from 'node:test';
import { DrugApiError, normalizeDrug, queryDrugById, queryDrugs } from './showapiDrugApi.js';

const sample = {
  drugId: '6501a6b2d0852021cea1334b',
  drugName: '阿莫西林胶囊',
  tymc: '阿莫西林胶囊',
  pzwh: '国药准字H13020726',
  gg: '0.25g*24粒',
  manu: '华北制药股份有限公司',
  lx: '处方药',
  syz: '适应症示例',
  yfyl: '用法用量示例',
  zc: '遮光，密封保存。',
  jj: '禁忌示例',
  zysx: '注意事项示例',
  blfy: '不良反应示例',
  ywxhzy: '相互作用示例',
  yxq: '24个月'
};

test('maps ShowAPI fields and only links an exact known official PDF match', () => {
  const item = normalizeDrug(sample);
  assert.equal(item.id, 'showapi:6501a6b2d0852021cea1334b');
  assert.equal(item.sections.functionalIndications, '适应症示例');
  assert.equal(item.sections.dosage, '用法用量示例');
  assert.equal(item.sections.storage, '遮光，密封保存。');
  assert.equal(item.sourceKind, 'third-party-structured-api');
  assert.equal(item.pdfAvailable, true);

  const otherPackage = normalizeDrug({ ...sample, drugId: 'other', gg: '0.25g*50粒' });
  assert.equal(otherPackage.pdfAvailable, false);
});

test('requires HTTPS for the upstream endpoint', async () => {
  await assert.rejects(
    queryDrugs({ query: '阿莫西林胶囊', baseUrl: 'http://example.test', appKey: 'secret', fetchImpl: async () => new Response() }),
    (error) => error instanceof DrugApiError && error.code === 'insecure-upstream-blocked'
  );
});

test('searches directly by name without a classification or approval number', async () => {
  let requestedUrl = '';
  let authorization = null;
  const result = await queryDrugs({
    query: '阿莫西林胶囊',
    page: 2,
    baseUrl: 'https://route.showapi.test',
    appKey: 'test-app-key',
    fetchImpl: async (url, options) => {
      requestedUrl = String(url);
      authorization = options.headers.Authorization;
      return new Response(JSON.stringify({
        showapi_res_code: 0,
        showapi_fee_num: 1,
        showapi_res_body: {
          ret_code: '0', page: 2, maxResult: 10, count: 18, drugList: [sample]
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });

  const parsed = new URL(requestedUrl);
  assert.equal(parsed.pathname, '/1468-4');
  assert.equal(parsed.searchParams.get('searchKey'), '阿莫西林胶囊');
  assert.equal(parsed.searchParams.get('page'), '2');
  assert.equal(parsed.searchParams.get('appKey'), 'test-app-key');
  assert.equal(authorization, undefined);
  assert.equal(result.total, 18);
  assert.equal(result.items[0].name, '阿莫西林胶囊');
});

test('rejects missing local configuration before calling upstream', async () => {
  let called = false;
  await assert.rejects(
    queryDrugs({
      query: '阿莫西林胶囊',
      baseUrl: 'https://route.showapi.test',
      appKey: '',
      fetchImpl: async () => { called = true; return new Response(); }
    }),
    (error) => error instanceof DrugApiError && error.code === 'not-configured'
  );
  assert.equal(called, false);
});

test('loads an uncached detail through endpoint 1468-3 with searchType 4', async () => {
  let requestedUrl = '';
  const item = await queryDrugById({
    id: sample.drugId,
    baseUrl: 'https://route.showapi.test',
    appKey: 'test-app-key',
    fetchImpl: async (url) => {
      requestedUrl = String(url);
      return new Response(JSON.stringify({
        showapi_res_code: 0,
        showapi_fee_num: 1,
        showapi_res_body: { ret_code: '0', count: 1, drugList: [sample] }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const parsed = new URL(requestedUrl);
  assert.equal(parsed.pathname, '/1468-3');
  assert.equal(parsed.searchParams.get('searchType'), '4');
  assert.equal(parsed.searchParams.get('searchKey'), sample.drugId);
  assert.equal(item.upstreamId, sample.drugId);
});

test('rejects upstream business errors instead of returning an empty success', async () => {
  await assert.rejects(
    queryDrugs({
      query: '阿莫西林胶囊',
      baseUrl: 'https://route.showapi.test',
      appKey: 'test-app-key',
      fetchImpl: async () => new Response(JSON.stringify({
        showapi_res_code: -1007,
        showapi_res_error: '没有订购套餐',
        showapi_res_body: { ret_code: '-1', msg: '查询失败' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }),
    (error) => error instanceof DrugApiError && error.code === 'upstream-business-error'
  );
});
