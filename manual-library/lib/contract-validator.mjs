import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const libraryRoot = path.resolve(moduleDir, '..');
export const schemaPath = path.join(libraryRoot, 'schema', 'manual-import.schema.json');

export async function createSchemaValidator() {
  const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
  addFormats(ajv);
  return ajv.compile(schema);
}

function isCdeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'cde.org.cn' || url.hostname.endsWith('.cde.org.cn'));
  } catch {
    return false;
  }
}

function safeOriginalPath(originalFile, rootDir) {
  const resolved = path.resolve(rootDir, originalFile);
  const relative = path.relative(rootDir, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('document.originalFile 必须位于说明书样本库目录内');
  }
  return resolved;
}

export function validateBusinessRules(manifest, rootDir = libraryRoot) {
  const errors = [];
  const push = (pathName, message) => errors.push({ path: pathName, message });

  if (!isCdeUrl(manifest.source?.pageUrl)) {
    push('/source/pageUrl', '必须是 CDE 官方 HTTPS 地址');
  }
  if (manifest.source?.pdfUrl !== null && !isCdeUrl(manifest.source?.pdfUrl)) {
    push('/source/pdfUrl', '必须是 CDE 官方 HTTPS 地址');
  }
  if (manifest.source?.pdfUrl === null && !manifest.source?.sourceRecordId) {
    push('/source/sourceRecordId', '无法保留直接 PDF URL 时必须记录 CDE 来源记录标识');
  }

  try {
    safeOriginalPath(manifest.document?.originalFile || '', rootDir);
  } catch (error) {
    push('/document/originalFile', error.message);
  }
  if (!String(manifest.document?.originalFile || '').toLowerCase().endsWith('.pdf')) {
    push('/document/originalFile', '原文件扩展名必须为 .pdf');
  }

  const shaPrefix = String(manifest.document?.sha256 || '').slice(0, 12);
  if (shaPrefix && !String(manifest.version?.manualVersionId || '').endsWith(shaPrefix)) {
    push('/version/manualVersionId', '版本标识必须以 PDF SHA-256 前 12 位结尾');
  }

  for (const [key, section] of Object.entries(manifest.sections || {})) {
    if (section.pageEnd < section.pageStart) {
      push(`/sections/${key}/pageEnd`, '结束页不能早于开始页');
    }
    if (section.pageEnd > (manifest.document?.pageCount || 0)) {
      push(`/sections/${key}/pageEnd`, '章节页码不能超过 PDF 总页数');
    }
    if (manifest.processing?.presentationStatus === 'structured' && section.confidence < 0.85) {
      push(`/sections/${key}/confidence`, '结构化展示章节置信度不得低于 0.85');
    }
    if (manifest.processing?.presentationStatus === 'structured' && section.reviewStatus !== 'verified') {
      push(`/sections/${key}/reviewStatus`, '结构化展示章节必须人工核对为 verified');
    }
  }

  if ((manifest.eligibility?.vaccine || manifest.eligibility?.hospitalAdministrationOnly)
      && manifest.eligibility?.selfMedicationSearch !== 'hidden') {
    push('/eligibility/selfMedicationSearch', '疫苗或仅限院内操作药品必须从自备药查询隐藏');
  }
  if (manifest.eligibility?.selfMedicationSearch === 'hidden'
      && manifest.eligibility?.fixedReminder === 'eligible-with-complete-order') {
    push('/eligibility/fixedReminder', '隐藏药品不能被标记为可自动生成固定提醒');
  }
  if (manifest.eligibility?.prescriptionOnly
      && manifest.eligibility?.selfMedicationSearch === 'allowed') {
    push('/eligibility/selfMedicationSearch', '处方药至少应为 allowed-with-warning');
  }

  if (manifest.processing?.presentationStatus === 'structured') {
    const requiredUiSections = ['functionalIndications', 'dosage', 'storage'];
    for (const key of requiredUiSections) {
      if (!manifest.sections?.[key]) {
        push(`/sections/${key}`, '页面摘要要求的三个章节必须齐全');
      }
    }
  }

  return errors;
}

export async function verifyOriginalPdf(manifest, rootDir = libraryRoot) {
  const originalPath = safeOriginalPath(manifest.document.originalFile, rootDir);
  const bytes = await readFile(originalPath);
  const fileStat = await stat(originalPath);
  const errors = [];
  const signature = bytes.subarray(0, 5).toString('ascii');
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  if (signature !== '%PDF-') {
    errors.push({ path: '/document/originalFile', message: '文件头不是有效 PDF 标识' });
  }
  if (fileStat.size !== manifest.document.byteSize) {
    errors.push({ path: '/document/byteSize', message: `记录值 ${manifest.document.byteSize} 与文件大小 ${fileStat.size} 不一致` });
  }
  if (sha256 !== manifest.document.sha256) {
    errors.push({ path: '/document/sha256', message: `记录值与重算 SHA-256 不一致（实际 ${sha256}）` });
  }
  return { originalPath, sha256, byteSize: fileStat.size, errors };
}

export async function validateManifest(manifest, options = {}) {
  const validator = options.validator || await createSchemaValidator();
  const schemaValid = validator(manifest);
  const errors = [];

  if (!schemaValid) {
    errors.push(...validator.errors.map((error) => ({
      path: error.instancePath || '/',
      message: error.message
    })));
  }
  errors.push(...validateBusinessRules(manifest, options.rootDir || libraryRoot));

  let fileVerification = null;
  if (options.checkFiles !== false && schemaValid) {
    try {
      fileVerification = await verifyOriginalPdf(manifest, options.rootDir || libraryRoot);
      errors.push(...fileVerification.errors);
    } catch (error) {
      errors.push({ path: '/document/originalFile', message: `无法读取原 PDF：${error.message}` });
    }
  }

  return { valid: errors.length === 0, errors, fileVerification };
}
