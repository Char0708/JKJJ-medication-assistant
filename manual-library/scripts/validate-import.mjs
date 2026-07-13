#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createSchemaValidator, libraryRoot, validateManifest } from '../lib/contract-validator.mjs';

function parseArgs(argv) {
  const args = { targets: [], checkFiles: true };
  for (const value of argv) {
    if (value === '--skip-files') args.checkFiles = false;
    else args.targets.push(value);
  }
  return args;
}

async function collectTargets(targets) {
  const resolvedTargets = targets.length ? targets : ['samples/import'];
  const files = [];
  for (const target of resolvedTargets) {
    const resolved = path.resolve(libraryRoot, target);
    try {
      const entries = await readdir(resolved, { withFileTypes: true });
      files.push(...entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => path.join(resolved, entry.name)));
    } catch (error) {
      if (error.code === 'ENOTDIR') files.push(resolved);
      else throw error;
    }
  }
  return files.sort();
}

const args = parseArgs(process.argv.slice(2));
const files = await collectTargets(args.targets);
const validator = await createSchemaValidator();
let failed = 0;

if (!files.length) {
  console.log('没有找到待导入 JSON；合同已加载，但尚无真实样本。');
  process.exit(0);
}

for (const file of files) {
  const label = path.relative(libraryRoot, file);
  try {
    const manifest = JSON.parse(await readFile(file, 'utf8'));
    const result = await validateManifest(manifest, {
      validator,
      rootDir: libraryRoot,
      checkFiles: args.checkFiles
    });
    if (result.valid) {
      console.log(`PASS ${label}`);
      continue;
    }
    failed += 1;
    console.error(`FAIL ${label}`);
    for (const error of result.errors) console.error(`  ${error.path}: ${error.message}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${label}: ${error.message}`);
  }
}

console.log(`校验完成：${files.length - failed} 通过，${failed} 失败。`);
process.exitCode = failed ? 1 : 0;
