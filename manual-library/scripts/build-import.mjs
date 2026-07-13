#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { libraryRoot } from '../lib/contract-validator.mjs';

const [extractionArg, reviewArg, outputArg] = process.argv.slice(2);
if (!extractionArg || !reviewArg || !outputArg) {
  console.error('用法：node scripts/build-import.mjs <提取结果.json> <人工核对.json> <导入输出.json>');
  process.exit(2);
}

const extraction = JSON.parse(await readFile(path.resolve(extractionArg), 'utf8'));
const profile = JSON.parse(await readFile(path.resolve(reviewArg), 'utf8'));
const originalPath = path.resolve(libraryRoot, profile.originalFile);
const originalBytes = await readFile(originalPath);
const originalStat = await stat(originalPath);
const sha256 = createHash('sha256').update(originalBytes).digest('hex');
const verified = new Set(profile.verifiedSections || []);
const rejected = new Set(profile.rejectedSections || []);
const sections = {};

for (const [key, section] of Object.entries(extraction.sections || {})) {
  sections[key] = {
    ...section,
    reviewStatus: rejected.has(key) ? 'rejected' : verified.has(key) ? 'verified' : 'pending'
  };
}

const manifest = {
  schemaVersion: '1.0.0',
  manualId: profile.manualId,
  product: profile.product,
  source: profile.source,
  document: {
    originalFile: profile.originalFile,
    sha256,
    mimeType: 'application/pdf',
    byteSize: originalStat.size,
    pageCount: extraction.pageCount,
    pdfMetadata: extraction.pdfMetadata
  },
  version: {
    ...profile.version,
    manualVersionId: `${profile.version.manualVersionPrefix}-${sha256.slice(0, 12)}`
  },
  sections,
  processing: {
    sourceFormat: extraction.sourceFormat,
    parseStatus: extraction.parseStatus,
    presentationStatus: profile.presentationStatus,
    identityMatch: profile.identityMatch,
    parserName: 'jkjj-local-pdfjs-heading-extractor',
    parserVersion: '0.1.0',
    overallConfidence: profile.overallConfidence,
    issues: profile.processingIssues || []
  },
  eligibility: profile.eligibility,
  review: profile.review
};

delete manifest.version.manualVersionPrefix;
await writeFile(path.resolve(outputArg), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`已生成导入 JSON：${path.resolve(outputArg)}`);
