import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const libraryRoot = path.resolve(moduleDir, '..');
export const showapiSchemaPath = path.join(libraryRoot, 'schema', 'showapi-pilot.schema.json');
export const showapiRegistryPath = path.join(libraryRoot, 'api-samples', 'pilot-registry.json');

function safePath(relativePath, rootDir) {
  const resolved = path.resolve(rootDir, relativePath);
  const relative = path.relative(rootDir, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('文件路径必须位于样本库内');
  return resolved;
}
export async function createShowapiValidator() {
  const schema = JSON.parse(await readFile(showapiSchemaPath, 'utf8'));
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  return ajv.compile(schema);
}

export function validateShowapiBusinessRules(registry) {
  const errors = [];
  const push = (pathName, message) => errors.push({ path: pathName, message });
  const ranks = registry.samples.map((sample) => sample.rank);
  const names = registry.samples.map((sample) => sample.queryName);
  const ids = registry.samples.map((sample) => sample.representativeRecord.drugId);
  if (new Set(ranks).size !== 10 || [...ranks].sort((a, b) => a - b).some((rank, index) => rank !== index + 1)) {
    push('/samples', '排名必须唯一且完整覆盖 1～10');
  }
  if (new Set(names).size !== names.length) push('/samples', '查询药名必须唯一');
  if (new Set(ids).size !== ids.length) push('/samples', '代表记录 drugId 必须唯一');
  if (registry.selectionPolicy.runtimeAutoSelect !== false) push('/selectionPolicy/runtimeAutoSelect', '代表记录不能成为运行时默认选择');

  for (const [index, sample] of registry.samples.entries()) {
    const base = `/samples/${index}`;
    const text = `${sample.queryName} ${sample.representativeRecord.drugName} ${sample.representativeRecord.dosageForm}`;
    if (/疫苗|注射|粉针|冻干粉针/.test(text)) push(`${base}/eligibility`, '一期十药语料不得纳入疫苗或注射剂');
    if (sample.eligibility.vaccine || sample.eligibility.injectable || sample.eligibility.hospitalAdministrationOnly) {
      if (sample.eligibility.selfMedicationSearch !== 'hidden') push(`${base}/eligibility/selfMedicationSearch`, '过滤药品必须隐藏');
    }
    if (sample.eligibility.fixedReminder !== 'not-derived-from-drug-reference') {
      push(`${base}/eligibility/fixedReminder`, '药品参考信息不得生成固定提醒');
    }
    const expected = sample.expectedDosageForm.replace(/^口服/, '');
    if (!sample.representativeRecord.dosageForm.includes(expected) && !expected.includes(sample.representativeRecord.dosageForm)) {
      push(`${base}/representativeRecord/dosageForm`, `代表记录剂型与预期 ${sample.expectedDosageForm} 不符`);
    }
  }
  return errors;
}

export async function validateShowapiRegistry(registry, options = {}) {
  const rootDir = options.rootDir || libraryRoot;
  const validator = options.validator || await createShowapiValidator();
  const schemaValid = validator(registry);
  const errors = [];
  if (!schemaValid) {
    errors.push(...validator.errors.map((error) => ({ path: error.instancePath || '/', message: error.message })));
  }
  if (schemaValid) errors.push(...validateShowapiBusinessRules(registry));

  if (schemaValid && options.checkFiles !== false) {
    for (const [index, sample] of registry.samples.entries()) {
      try {
        const rawPath = safePath(sample.capture.rawResponseFile, rootDir);
        const bytes = await readFile(rawPath);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        if (sha256 !== sample.capture.sha256) {
          errors.push({ path: `/samples/${index}/capture/sha256`, message: `原始响应 SHA-256 不一致（实际 ${sha256}）` });
        }
        const raw = JSON.parse(bytes.toString('utf8'));
        if (Object.hasOwn(raw, 'appKey') || bytes.includes(Buffer.from('SHOWAPI_DRUG_API_APPKEY'))) {
          errors.push({ path: `/samples/${index}/capture/rawResponseFile`, message: '原始响应不得包含 AppKey' });
        }
        if (Number(raw.showapi_res_code) !== 0 || String(raw.showapi_res_body?.ret_code) !== '0') {
          errors.push({ path: `/samples/${index}/capture/rawResponseFile`, message: '原始响应不是成功结果' });
        }
        const sourceItem = raw.showapi_res_body?.drugList?.find((item) => item.drugId === sample.representativeRecord.drugId);
        if (!sourceItem) errors.push({ path: `/samples/${index}/representativeRecord/drugId`, message: '代表记录不在原始响应中' });
        if (Number(raw.showapi_res_body?.count) !== sample.capture.resultCount) {
          errors.push({ path: `/samples/${index}/capture/resultCount`, message: '结果总数与原始响应不一致' });
        }
      } catch (error) {
        errors.push({ path: `/samples/${index}/capture/rawResponseFile`, message: `无法校验原始响应：${error.message}` });
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
