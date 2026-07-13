import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchemaValidator, validateManifest, verifyOriginalPdf } from '../lib/contract-validator.mjs';

const sha = 'a'.repeat(64);
const verifiedSection = (heading, text) => ({
  heading,
  text,
  pageStart: 1,
  pageEnd: 1,
  extractionMethod: 'native-text',
  confidence: 0.95,
  reviewStatus: 'verified'
});

function validManifest() {
  return {
    schemaVersion: '1.0.0',
    manualId: 'demo-oral-tablet',
    product: {
      drugName: '演示口服片',
      genericName: '演示口服片',
      brandName: null,
      approvalNumber: '国药准字H20260001',
      dosageForm: '片剂',
      specification: '演示规格',
      marketingAuthorizationHolder: '演示持有人（虚构）',
      manufacturer: '演示生产企业（虚构）'
    },
    source: {
      authority: 'CDE',
      pageUrl: 'https://www.cde.org.cn/example/record',
      pdfUrl: 'https://www.cde.org.cn/example/manual.pdf',
      sourceRecordId: 'synthetic-test-only',
      retrievedAt: '2026-07-12T12:00:00+08:00',
      downloadFileName: 'synthetic-test-only.pdf',
      accessMethod: 'manual-browser-download',
      usageScope: 'internal-pilot-only',
      licenseStatus: 'pending'
    },
    document: {
      originalFile: 'samples/original/demo.pdf',
      sha256: sha,
      mimeType: 'application/pdf',
      byteSize: 123,
      pageCount: 1
    },
    version: {
      manualVersionId: `gyzzh20260001-20260712-${sha.slice(0, 12)}`,
      versionLabel: '合成合同测试版本，非真实药品资料',
      officialApprovedAt: null,
      officialRevisedAt: [],
      effectiveAt: null,
      supersedesVersionId: null,
      isCurrentAtRetrieval: true
    },
    sections: {
      functionalIndications: verifiedSection('功能主治', '仅用于合同测试，不是药品说明书。'),
      dosage: verifiedSection('用法用量', '仅用于合同测试，不是用药建议。'),
      storage: verifiedSection('贮藏', '仅用于合同测试。')
    },
    processing: {
      sourceFormat: 'native-text',
      parseStatus: 'native-text-extracted',
      presentationStatus: 'structured',
      identityMatch: 'matched',
      parserName: 'contract-test',
      parserVersion: '1.0.0',
      overallConfidence: 0.95,
      issues: []
    },
    eligibility: {
      vaccine: false,
      injectable: false,
      hospitalAdministrationOnly: false,
      prescriptionOnly: false,
      selfMedicationSearch: 'allowed',
      fixedReminder: 'eligible-with-complete-order',
      reasons: ['合成合同测试记录']
    },
    review: {
      status: 'completed',
      result: 'approved',
      reviewedAt: '2026-07-12T13:00:00+08:00',
      reviewerRole: '合同自动化测试',
      identityFieldsVerified: true,
      pdfOpened: true,
      pageCountVerified: true,
      sectionChecks: [{ section: 'functionalIndications', page: 1, result: 'matched', note: '合成测试' }],
      notes: ['不含真实药品信息']
    }
  };
}

test('结构化说明书合同通过 Schema 和业务规则', async () => {
  const result = await validateManifest(validManifest(), { checkFiles: false });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test('疫苗或院内药品必须从自备药查询隐藏', async () => {
  const manifest = validManifest();
  manifest.eligibility.vaccine = true;
  const result = await validateManifest(manifest, { checkFiles: false });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.path === '/eligibility/selfMedicationSearch'));
});

test('处方药不能无警示进入自备药查询', async () => {
  const manifest = validManifest();
  manifest.eligibility.prescriptionOnly = true;
  const result = await validateManifest(manifest, { checkFiles: false });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.message.includes('处方药')));
});

test('低置信度章节不能作为结构化摘要展示', async () => {
  const manifest = validManifest();
  manifest.sections.storage.confidence = 0.7;
  const validator = await createSchemaValidator();
  const result = await validateManifest(manifest, { validator, checkFiles: false });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.path.includes('/sections/storage/confidence')));
});

test('PDF 文件头、大小和 SHA-256 可以重算核验', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'jkjj-manual-'));
  const relative = 'samples/original/synthetic.pdf';
  const file = path.join(root, relative);
  await import('node:fs/promises').then(({ mkdir }) => mkdir(path.dirname(file), { recursive: true }));
  const bytes = Buffer.from('%PDF-1.7\nsynthetic contract test only\n%%EOF\n');
  await writeFile(file, bytes);
  const manifest = validManifest();
  manifest.document.originalFile = relative;
  manifest.document.byteSize = bytes.length;
  manifest.document.sha256 = createHash('sha256').update(bytes).digest('hex');
  const result = await verifyOriginalPdf(manifest, root);
  assert.deepEqual(result.errors, []);
});
