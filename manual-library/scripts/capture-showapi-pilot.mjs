import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const moduleRoot = path.resolve(root, '..');
const envPath = path.join(moduleRoot, 'prototype', '.env.local');
const candidatesPath = path.join(root, 'data', 'showapi-pilot-candidates.json');
const rawDir = path.join(root, 'api-samples', 'raw');
const registryPath = path.join(root, 'api-samples', 'pilot-registry.json');

const slugs = [
  'amlodipine-tablets',
  'metformin-extended-release-tablets',
  'amoxicillin-capsules',
  'cefixime-granules',
  'ibuprofen-suspension',
  'acetaminophen-tablets',
  'budesonide-inhalation-powder',
  'levofloxacin-eye-drops',
  'mupirocin-ointment',
  'compound-ganmaoling-tablets'
];

function parseEnv(text) {
  return Object.fromEntries(text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => line.split(/=(.*)/s).slice(0, 2)));
}

function clean(value) {
  return String(value ?? '').trim();
}

function includesDoseForm(actual, expected) {
  const normalized = clean(actual);
  const target = clean(expected).replace(/^口服/, '');
  return normalized.includes(target) || target.includes(normalized);
}

function isComplete(item) {
  return [
    item.drugId,
    item.drugName || item.tymc,
    item.tymc || item.drugName,
    item.pzwh,
    item.gg || item.bz,
    item.manu,
    item.jx,
    item.syz || item.zylb,
    item.yfyl || item.lryy,
    item.zc
  ].every((value) => clean(value));
}

function score(item, candidate) {
  let value = 0;
  if (clean(item.tymc) === candidate.queryName) value += 100;
  if (clean(item.drugName) === candidate.queryName) value += 80;
  if (clean(item.drugName).includes(candidate.queryName)) value += 40;
  if (includesDoseForm(item.jx, candidate.expectedDosageForm)) value += 30;
  if (isComplete(item)) value += 1000;
  return value;
}

function selectRepresentative(items, candidate) {
  return items.map((item, index) => ({ item, index, score: score(item, candidate) }))
    .filter(({ item }) => isComplete(item))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.item || null;
}

function normalizeRecord(item) {
  return {
    drugId: clean(item.drugId),
    drugName: clean(item.drugName || item.tymc),
    genericName: clean(item.tymc || item.drugName),
    approvalNumber: clean(item.pzwh),
    specification: clean(item.gg || item.bz),
    manufacturer: clean(item.manu),
    dosageForm: clean(item.jx),
    functionalIndications: clean(item.syz || item.zylb),
    dosage: clean(item.yfyl || item.lryy),
    storage: clean(item.zc)
  };
}

function eligibility(item) {
  const identityText = `${clean(item.drugName)} ${clean(item.tymc)} ${clean(item.jx)}`;
  const vaccine = /疫苗/.test(identityText);
  const injectable = /注射|粉针|冻干粉针/.test(identityText);
  const hospitalAdministrationOnly = injectable;
  const prescriptionOnly = clean(item.lx) ? /处方/.test(clean(item.lx)) : null;
  const hidden = vaccine || injectable || hospitalAdministrationOnly;
  return {
    vaccine,
    injectable,
    hospitalAdministrationOnly,
    prescriptionOnly,
    selfMedicationSearch: hidden ? 'hidden' : prescriptionOnly ? 'allowed-with-warning' : 'allowed',
    fixedReminder: 'not-derived-from-drug-reference',
    reasons: [hidden ? '疫苗、注射剂或院内操作药品不进入自备药查询' : '本记录仅用于说明书查询，不能生成固定提醒']
  };
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function fetchSample(baseUrl, appKey, candidate) {
  const endpoint = new URL('/1468-4', baseUrl);
  endpoint.search = new URLSearchParams({
    appKey,
    searchKey: candidate.queryName,
    page: '1',
    maxResult: '10'
  });
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await fetch(endpoint, { headers: { Accept: 'application/json' } });
    const payload = await response.json();
    if (response.ok && Number(payload.showapi_res_code) === 0 && String(payload.showapi_res_body?.ret_code) === '0') {
      return payload;
    }
    const message = payload.showapi_res_error || payload.showapi_res_body?.msg || String(response.status);
    const rateLimited = Number(payload.showapi_res_code) === -1009 || /过于频繁|member-limit/.test(message);
    if (!rateLimited || attempt === 4) throw new Error(`${candidate.queryName} 查询失败：${message}`);
    await delay(attempt * 2000);
  }
  throw new Error(`${candidate.queryName} 查询失败`);
}

const env = parseEnv(await readFile(envPath, 'utf8'));
if (!env.SHOWAPI_DRUG_API_APPKEY) throw new Error('prototype/.env.local 未配置 SHOWAPI_DRUG_API_APPKEY');
const source = JSON.parse(await readFile(candidatesPath, 'utf8'));
await mkdir(rawDir, { recursive: true });

const samples = [];
for (const [index, candidate] of source.candidates.entries()) {
  if (index > 0) await delay(1200);
  const retrievedAt = new Date().toISOString();
  const payload = await fetchSample(env.SHOWAPI_DRUG_API_BASE_URL || 'https://route.showapi.com', env.SHOWAPI_DRUG_API_APPKEY, candidate);
  const rawBytes = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  const rawFileName = `${String(candidate.rank).padStart(2, '0')}-${slugs[index]}.json`;
  const rawPath = path.join(rawDir, rawFileName);
  await writeFile(rawPath, rawBytes);
  const rawSha256 = createHash('sha256').update(rawBytes).digest('hex');
  const items = Array.isArray(payload.showapi_res_body.drugList) ? payload.showapi_res_body.drugList : [];
  const representative = selectRepresentative(items, candidate);
  if (!representative) throw new Error(`${candidate.queryName} 第一页没有同时具备身份字段和三项摘要的代表记录`);

  samples.push({
    ...candidate,
    capture: {
      retrievedAt,
      rawResponseFile: `api-samples/raw/${rawFileName}`,
      sha256: rawSha256,
      resultCount: Number(payload.showapi_res_body.count) || items.length,
      page: 1,
      maxResult: 10,
      feeCount: Number(payload.showapi_fee_num) || 0
    },
    representativeRecord: normalizeRecord(representative),
    quality: {
      identityComplete: true,
      requiredSectionsPresent: true,
      versionStatus: 'supplier-not-provided',
      reviewStatus: 'representative-captured-for-contract',
      issues: ['代表记录只用于合同回归，不作为用户搜索的默认选择', '供应商未提供说明书版本和逐字段官方来源']
    },
    eligibility: eligibility(representative)
  });
}

const registry = {
  schemaVersion: '1.0.0',
  generatedAt: new Date().toISOString(),
  source: {
    provider: 'ShowAPI/万维易源',
    productId: '1468',
    searchEndpoint: 'https://route.showapi.com/1468-4',
    detailEndpoint: 'https://route.showapi.com/1468-3',
    usageScope: 'internal-pilot-and-contract-regression',
    licenseStatus: 'pending-production-confirmation'
  },
  selectionPolicy: {
    runtimeAutoSelect: false,
    representativeRecordPurpose: 'contract-regression-only',
    excludedFromPilot: source.excludedFromPilot
  },
  samples
};
await mkdir(path.dirname(registryPath), { recursive: true });
await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
for (const sample of samples) {
  console.log(`CAPTURED ${sample.rank}. ${sample.queryName} -> ${sample.representativeRecord.drugId} (${sample.capture.resultCount} results)`);
}
console.log(`WROTE ${path.relative(root, registryPath)}`);
