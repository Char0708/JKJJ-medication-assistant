import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest } from './medicationApiAdapter.js';

test('local API request uses demo identity and returns JSON data', async () => {
  let requestOptions;
  const payload = await apiRequest('/api/test', {
    fetchImpl: async (_path, options) => {
      requestOptions = options;
      return new Response(JSON.stringify({ data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  assert.equal(requestOptions.headers['X-Demo-Actor-Id'], 'user-self');
  assert.equal(payload.data.ok, true);
});

test('local API request aborts on timeout and exposes a safe page error', async () => {
  await assert.rejects(
    apiRequest('/api/slow', {
      timeoutMs: 5,
      fetchImpl: async (_path, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      })
    }),
    (error) => error.code === 'request-timeout' && error.status === 0 && error.message.includes('超时')
  );
});

test('local API request preserves safe server error codes without exposing unknown response bodies', async () => {
  await assert.rejects(
    apiRequest('/api/failed', {
      fetchImpl: async () => new Response(JSON.stringify({
        error: { code: 'upstream-timeout', message: '服务暂时不可用，请稍后重试。' }
      }), { status: 502, headers: { 'Content-Type': 'application/json' } })
    }),
    (error) => error.code === 'upstream-timeout' && error.status === 502 && !error.message.includes('appKey')
  );
});
