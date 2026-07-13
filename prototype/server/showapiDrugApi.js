const SOURCE_PAGE_URL = 'https://www.showapi.com/apiGateway/view/1468/4';
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RESULTS = 10;

export class DrugApiError extends Error {
  constructor(message, code = 'upstream-error', status = 502) {
    super(message);
    this.name = 'DrugApiError';
    this.code = code;
    this.status = status;
  }
}

function clean(value, fallback = '') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function first(item, fields, fallback = '') {
  for (const field of fields) {
    const value = clean(item?.[field]);
    if (value) return value;
  }
  return fallback;
}

function exactKnownOfficialPdf(item) {
  const approval = clean(item.pzwh).replace(/\s+/g, '');
  const spec = first(item, ['gg', 'bz']).replace(/\s+/g, '').toLowerCase();
  const manufacturer = clean(item.manu);

  if (
    approval === '国药准字H13020726'
    && manufacturer.includes('华北制药股份有限公司')
    && /0\.25g\*24(粒|胶囊)/.test(spec)
  ) {
    return '/manuals/gyzz-h13020726-amoxicillin-capsules.pdf';
  }
  return null;
}

export function normalizeDrug(item) {
  const drugId = clean(item.drugId);
  const pdfHref = exactKnownOfficialPdf(item);

  return {
    id: `showapi:${drugId}`,
    upstreamId: drugId,
    name: first(item, ['drugName', 'tymc', 'spmc'], '名称未提供'),
    spec: first(item, ['gg', 'bz'], '规格未提供'),
    manufacturer: clean(item.manu, '生产厂家未提供'),
    approval: clean(item.pzwh, '批准文号未提供'),
    dosageForm: clean(item.jx, '剂型未提供'),
    category: clean(item.fl, '分类未提供'),
    prescriptionOnly: clean(item.lx).includes('处方'),
    sourceKind: 'third-party-structured-api',
    source: 'ShowAPI·万维易源药品信息 API（第三方）',
    sourcePageUrl: SOURCE_PAGE_URL,
    version: '供应商未提供说明书版本',
    executionStandard: clean(item.zxbz, '未提供'),
    presentationStatus: 'third-party-structured-unverified',
    matched: false,
    pdfAvailable: Boolean(pdfHref),
    pdfHref,
    sections: {
      functionalIndications: first(item, ['syz', 'zylb'], '供应商未提供功能主治/适应症字段。'),
      dosage: first(item, ['yfyl', 'lryy'], '供应商未提供用法用量字段。'),
      storage: clean(item.zc, '供应商未提供贮藏条件字段。')
    },
    guide: {
      genericName: first(item, ['tymc', 'drugName'], '未提供'),
      brandName: first(item, ['spmc', 'pp'], '未提供'),
      contraindications: clean(item.jj, '未提供'),
      precautions: clean(item.zysx, '未提供'),
      adverseReactions: clean(item.blfy, '未提供'),
      interactions: clean(item.ywxhzy, '未提供'),
      shelfLife: clean(item.yxq, '未提供'),
      packaging: first(item, ['bz', 'gg'], '未提供'),
      marketingAuthorizationHolder: '供应商未区分上市许可持有人与生产企业',
      pregnancyAndLactation: first(item, ['yfjbrqfnyy', 'yfyy'], '未提供'),
      pediatricUse: clean(item.etyy, '未提供'),
      pharmacology: first(item, ['ywdl', 'yldl'], '未提供')
    },
    warnings: [
      '第三方结构化摘要，不是 CDE 官方 PDF 的逐字结构化版本。',
      '供应商未提供说明书版本、更新时间和逐字段原始来源。'
    ]
  };
}

function validateConfig({ baseUrl, appKey }) {
  if (!appKey) {
    throw new DrugApiError('服务端未配置 ShowAPI AppKey。', 'not-configured', 503);
  }
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new DrugApiError('ShowAPI 地址配置无效。', 'invalid-config', 503);
  }
  if (url.protocol !== 'https:') {
    throw new DrugApiError('ShowAPI 生产调用必须使用 HTTPS。', 'insecure-upstream-blocked', 503);
  }
  return url;
}

async function fetchUpstreamJson({ endpoint, timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
  } catch (error) {
    const code = error?.name === 'AbortError' ? 'upstream-timeout' : 'upstream-unavailable';
    throw new DrugApiError(code === 'upstream-timeout' ? '药品 API 请求超时。' : '药品 API 暂时不可用。', code, 502);
  } finally {
    clearTimeout(timer);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new DrugApiError('药品 API 返回了无效 JSON。', 'invalid-upstream-response', 502);
  }

  const body = payload?.showapi_res_body;
  if (!response.ok) {
    throw new DrugApiError(
      clean(body?.msg || payload?.showapi_res_error, `药品 API 返回 HTTP ${response.status}。`),
      body?.msg ? 'upstream-business-error' : 'upstream-http-error',
      502
    );
  }
  if (Number(payload?.showapi_res_code) !== 0 || String(body?.ret_code ?? '') !== '0') {
    throw new DrugApiError(clean(payload?.showapi_res_error || body?.msg, '药品 API 查询失败。'), 'upstream-business-error', 502);
  }
  return { payload, body };
}

export async function queryDrugs({
  query,
  page = 1,
  maxResult = DEFAULT_MAX_RESULTS,
  baseUrl = process.env.SHOWAPI_DRUG_API_BASE_URL || 'https://route.showapi.com',
  appKey = process.env.SHOWAPI_DRUG_API_APPKEY,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
} = {}) {
  const normalizedQuery = clean(query);
  if (!normalizedQuery || normalizedQuery.length > 100) {
    throw new DrugApiError('查询词长度必须为 1～100 个字符。', 'invalid-query', 400);
  }

  const endpoint = validateConfig({ baseUrl, appKey });
  endpoint.pathname = `${endpoint.pathname.replace(/\/$/, '')}/1468-4`;
  endpoint.search = new URLSearchParams({
    appKey,
    searchKey: normalizedQuery,
    page: String(Math.max(1, Number(page) || 1)),
    maxResult: String(Math.min(20, Math.max(1, Number(maxResult) || DEFAULT_MAX_RESULTS)))
  });

  const { payload, body } = await fetchUpstreamJson({ endpoint, timeoutMs, fetchImpl });
  const items = Array.isArray(body.drugList) ? body.drugList : [];
  return {
    query: normalizedQuery,
    total: Number(body.count) || items.length,
    page: Number(body.page) || 1,
    maxResult: Number(body.maxResult) || DEFAULT_MAX_RESULTS,
    feeCount: Number(payload.showapi_fee_num) || 0,
    items: items.map(normalizeDrug).filter((item) => item.upstreamId)
  };
}

export async function queryDrugById({
  id,
  baseUrl = process.env.SHOWAPI_DRUG_API_BASE_URL || 'https://route.showapi.com',
  appKey = process.env.SHOWAPI_DRUG_API_APPKEY,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
} = {}) {
  const normalizedId = clean(id);
  if (!/^[a-f\d]{24}$/i.test(normalizedId)) {
    throw new DrugApiError('药品 ID 格式无效。', 'invalid-query', 400);
  }

  const endpoint = validateConfig({ baseUrl, appKey });
  endpoint.pathname = `${endpoint.pathname.replace(/\/$/, '')}/1468-3`;
  endpoint.search = new URLSearchParams({
    appKey,
    searchType: '4',
    searchKey: normalizedId,
    page: '1',
    maxResult: '10'
  });

  const { body } = await fetchUpstreamJson({ endpoint, timeoutMs, fetchImpl });
  const items = Array.isArray(body.drugList) ? body.drugList : [];
  const item = items.find((entry) => clean(entry.drugId) === normalizedId) || items[0];
  return item ? normalizeDrug(item) : null;
}
