import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localRoot = path.join(backendRoot, '.local');
const stdoutPath = path.join(localRoot, 'backend.stdout.log');
const stderrPath = path.join(localRoot, 'backend.stderr.log');

function render(value) {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function write(file, values) {
  appendFileSync(file, `${new Date().toISOString()} ${values.map(render).join(' ')}\n`, 'utf8');
}

console.log = (...values) => write(stdoutPath, values);
console.info = (...values) => write(stdoutPath, values);
console.warn = (...values) => write(stderrPath, values);
console.error = (...values) => write(stderrPath, values);
process.on('uncaughtException', (error) => {
  write(stderrPath, ['uncaughtException', error?.stack || error?.message || 'unknown']);
  process.exit(1);
});
process.on('unhandledRejection', (error) => {
  write(stderrPath, ['unhandledRejection', error?.stack || error?.message || 'unknown']);
  process.exit(1);
});

await import('../src/server.js');
