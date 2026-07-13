import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeForLog } from '../src/errors.js';

test('server log sanitizer removes credentials, phones and identity numbers', () => {
  const input = 'https://example.test/path?appKey=showapi-secret-123&token=token-secret password=db-secret 13812345678 360101199001011234';
  const output = sanitizeForLog(input);
  for (const secret of ['showapi-secret-123', 'token-secret', 'db-secret', '13812345678', '360101199001011234']) {
    assert.equal(output.includes(secret), false);
  }
  assert.match(output, /REDACTED/);
});

test('server log sanitizer limits untrusted error text length', () => {
  assert.equal(sanitizeForLog('x'.repeat(2000)).length, 1000);
});
