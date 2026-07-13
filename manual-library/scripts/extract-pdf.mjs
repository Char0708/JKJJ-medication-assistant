#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const headingMap = [
  ['genericName', ['药品名称', '通用名称']],
  ['ingredients', ['成份', '成分']],
  ['description', ['性状']],
  ['functionalIndications', ['功能主治', '适应症']],
  ['specification', ['规格']],
  ['dosage', ['用法用量']],
  ['adverseReactions', ['不良反应']],
  ['contraindications', ['禁忌']],
  ['precautions', ['注意事项']],
  ['pregnancyLactation', ['孕妇及哺乳期妇女用药']],
  ['pediatric', ['儿童用药']],
  ['geriatric', ['老年用药', '老年患者用药']],
  ['interactions', ['药物相互作用']],
  ['overdose', ['药物过量']],
  ['clinicalTrials', ['临床试验']],
  ['pharmacologyToxicology', ['药理毒理']],
  ['pharmacokinetics', ['药代动力学']],
  ['storage', ['贮藏', '储藏']],
  ['packaging', ['包装']],
  ['shelfLife', ['有效期']],
  ['standard', ['执行标准']],
  ['approvalNumber', ['批准文号']],
  ['marketingAuthorizationHolder', ['药品上市许可持有人', '上市许可持有人']],
  ['manufacturer', ['生产企业', '生产厂家']]
];

function usage() {
  console.error('用法：node scripts/extract-pdf.mjs <输入.pdf> [输出.json]');
  process.exit(2);
}

function normalizeText(value) {
  return value
    .replace(/\u0000/g, '')
    .replace(/第\s*\d+\s*页\s*\/\s*共\s*\d+\s*页/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function headingPattern(alias) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)\\s*(?:【|\\[|〔)\\s*${escaped}\\s*(?:】|\\]|〕)`, 'gm');
}

function extractSections(pages) {
  const matches = [];
  for (const page of pages) {
    for (const [key, aliases] of headingMap) {
      for (const alias of aliases) {
        const pattern = headingPattern(alias);
        for (const match of page.text.matchAll(pattern)) {
          const following = page.text.slice(match.index + match[0].length).trimStart();
          if (/^(?:和|、|及|或|）|\))/.test(following)) continue;
          matches.push({ key, heading: alias, page: page.page, index: match.index, length: match[0].length });
        }
      }
    }
  }
  matches.sort((a, b) => a.page - b.page || a.index - b.index);

  function textBetween(current, next) {
    const chunks = [];
    const lastPage = next?.page || pages.length;
    for (let pageNumber = current.page; pageNumber <= lastPage; pageNumber += 1) {
      const pageText = pages[pageNumber - 1]?.text || '';
      const start = pageNumber === current.page ? current.index + current.length : 0;
      const end = next && pageNumber === next.page ? next.index : pageText.length;
      if (end > start) chunks.push(pageText.slice(start, end));
    }
    return normalizeText(chunks.join('\n'));
  }

  const bestByKey = new Map();
  for (let index = 0; index < matches.length; index += 1) {
    const candidate = matches[index];
    const candidateText = textBetween(candidate, matches[index + 1]);
    const existing = bestByKey.get(candidate.key);
    if (!existing || candidateText.length > existing.candidateText.length) {
      bestByKey.set(candidate.key, { ...candidate, candidateText });
    }
  }
  const selectedMatches = [...bestByKey.values()]
    .sort((a, b) => a.page - b.page || a.index - b.index);

  const sections = {};
  for (let index = 0; index < selectedMatches.length; index += 1) {
    const current = selectedMatches[index];
    const next = selectedMatches[index + 1];
    const text = textBetween(current, next);
    if (!text) continue;
    sections[current.key] = {
      heading: current.heading,
      text,
      pageStart: current.page,
      pageEnd: next?.page || pages.length,
      extractionMethod: 'native-text',
      confidence: 0.9,
      reviewStatus: 'pending'
    };
  }
  return sections;
}

const [inputArg, outputArg] = process.argv.slice(2);
if (!inputArg) usage();
const inputPath = path.resolve(inputArg);
const outputPath = path.resolve(outputArg || `${inputPath}.extraction.json`);
const bytes = new Uint8Array(await readFile(inputPath));
const pdf = await getDocument({ data: bytes }).promise;
const metadata = await pdf.getMetadata();
const pages = [];

for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const text = normalizeText(content.items.map((item) => `${item.str}${item.hasEOL ? '\n' : ' '}`).join(''));
  pages.push({ page: pageNumber, text, characterCount: text.replace(/\s/g, '').length });
}

const averageCharactersPerPage = Math.round(
  pages.reduce((sum, page) => sum + page.characterCount, 0) / Math.max(pages.length, 1)
);
const sourceFormat = averageCharactersPerPage < 30
  ? 'scanned'
  : pages.some((page) => page.characterCount < 30)
    ? 'mixed'
    : 'native-text';
const sections = sourceFormat === 'scanned' ? {} : extractSections(pages);
const parseStatus = sourceFormat === 'scanned'
  ? 'ocr-candidate'
  : Object.keys(sections).length >= 3
    ? 'native-text-extracted'
    : 'partial';

await writeFile(outputPath, `${JSON.stringify({
  inputFile: inputPath,
  pageCount: pdf.numPages,
  pdfMetadata: {
    creationDateRaw: metadata.info?.CreationDate || null,
    modificationDateRaw: metadata.info?.ModDate || null,
    producer: metadata.info?.Producer || null,
    creator: metadata.info?.Creator || null,
    fingerprint: pdf.fingerprints?.[0] || null
  },
  sourceFormat,
  averageCharactersPerPage,
  parseStatus,
  presentationStatus: 'pdf-only',
  sections,
  pages
}, null, 2)}\n`, 'utf8');

console.log(`已输出候选解析结果：${outputPath}`);
console.log('解析结果默认仍为 pdf-only；完成身份字段和章节人工核对后方可改为 structured。');
