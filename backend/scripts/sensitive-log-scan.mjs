import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from '../src/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const moduleRoot = path.resolve(backendRoot, '..');
const envPath = path.join(backendRoot, '.env');
const violations = [];

async function secretValues() {
  let text = '';
  try { text = await fs.readFile(envPath, 'utf8'); } catch { return []; }
  return text.split(/\r?\n/)
    .map((line) => line.match(/^(?:DB_PASSWORD|DB_ADMIN_PASSWORD|SHOWAPI_DRUG_API_APPKEY)=(.+)$/)?.[1])
    .filter((value) => value && value.length >= 8);
}

async function collectLogs(directory, output = []) {
  let entries = [];
  try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return output; }
  for (const entry of entries) {
    if (['node_modules', 'dist', 'mysql-data'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectLogs(full, output);
    else if (/\.(?:log|stdout|stderr|txt)$/i.test(entry.name)) output.push(full);
  }
  return output;
}

function scanText(label, text, secrets) {
  for (const secret of secrets) if (text.includes(secret)) violations.push(`${label}: configured secret value`);
  if (/\b1\d{10}\b/.test(text)) violations.push(`${label}: full mobile number`);
  if (/\b\d{17}[\dXx]\b/.test(text)) violations.push(`${label}: full identity number`);
  if (/(?:Authorization:\s*Bearer\s+|[?&](?:appKey|token|access_token)=)(?!\[REDACTED\])[^\s&]+/i.test(text)) {
    violations.push(`${label}: unredacted token-like value`);
  }
}

const secrets = await secretValues();
const logs = await collectLogs(moduleRoot);
for (const file of logs) {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  scanText(path.relative(moduleRoot, file), text, secrets);
}

const sourceChecks = [
  ['src/errors.js', /console\.error\([^\n]*(?:request\.headers|request\.body|process\.env|appKey)/],
  ['src/services/outbox-service.js', /console\.error\([^\n]*error\)/]
];
for (const [relative, pattern] of sourceChecks) {
  const text = await fs.readFile(path.join(backendRoot, relative), 'utf8');
  if (pattern.test(text)) violations.push(`${relative}: unsafe logging expression`);
}

try {
  const [audits] = await getPool().execute('SELECT request_id AS requestId, metadata FROM audit_logs');
  const auditText = JSON.stringify(audits);
  scanText('audit_logs', auditText, secrets);
  if (/"(?:drugName|dose|rawOrder|prescriptionContent|phone|idCard|token|appKey)"\s*:/i.test(auditText)) {
    violations.push('audit_logs: prohibited sensitive metadata key');
  }
} finally {
  await closePool();
}

if (violations.length) {
  for (const violation of [...new Set(violations)]) console.error(`Sensitive log scan failed: ${violation}`);
  process.exit(1);
}
console.log(`Sensitive log scan passed: ${logs.length} log/evidence files and audit metadata checked; configured secret values were never printed.`);
