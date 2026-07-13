import { DrugApiError, queryDrugById, queryDrugs } from './showapiDrugApi.js';

const CACHE_TTL_MS = 10 * 60 * 1000;

function sendJson(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(payload));
}

export function drugApiPlugin(env) {
  const searches = new Map();
  const details = new Map();

  function purgeExpired() {
    const now = Date.now();
    for (const [key, entry] of searches) if (entry.expiresAt <= now) searches.delete(key);
    for (const [key, entry] of details) if (entry.expiresAt <= now) details.delete(key);
  }

  return {
    name: 'jkjj-drug-api-proxy',
    configureServer(server) {
      server.middlewares.use('/api/drug-manuals', async (request, response) => {
        if (request.method !== 'GET') {
          sendJson(response, 405, { error: { code: 'method-not-allowed', message: '仅支持 GET。' } });
          return;
        }

        purgeExpired();
        const requestUrl = new URL(request.url || '/', 'http://localhost');

        try {
          if (requestUrl.pathname.startsWith('/detail/')) {
            const id = decodeURIComponent(requestUrl.pathname.slice('/detail/'.length));
            const cached = details.get(id);
            if (cached) {
              sendJson(response, 200, { item: cached.item, cached: true });
              return;
            }

            const item = await queryDrugById({
              id,
              baseUrl: env.SHOWAPI_DRUG_API_BASE_URL,
              appKey: env.SHOWAPI_DRUG_API_APPKEY
            });
            if (!item) {
              sendJson(response, 404, { error: { code: 'not-found', message: '未找到该药品信息。' } });
              return;
            }
            details.set(item.upstreamId, { item, expiresAt: Date.now() + CACHE_TTL_MS });
            sendJson(response, 200, { item, cached: false });
            return;
          }

          if (requestUrl.pathname !== '/search') {
            sendJson(response, 404, { error: { code: 'not-found', message: '接口不存在。' } });
            return;
          }

          const query = (requestUrl.searchParams.get('q') || '').trim();
          const page = Math.max(1, Number(requestUrl.searchParams.get('page')) || 1);
          const maxResult = Math.min(20, Math.max(1, Number(requestUrl.searchParams.get('maxResult')) || 10));
          const cacheKey = `${query.toLowerCase()}|${page}|${maxResult}`;
          const cached = searches.get(cacheKey);
          if (cached) {
            sendJson(response, 200, { ...cached.result, cached: true });
            return;
          }

          const result = await queryDrugs({
            query,
            page,
            maxResult,
            baseUrl: env.SHOWAPI_DRUG_API_BASE_URL,
            appKey: env.SHOWAPI_DRUG_API_APPKEY
          });
          const expiresAt = Date.now() + CACHE_TTL_MS;
          searches.set(cacheKey, { result, expiresAt });
          for (const item of result.items) details.set(item.upstreamId, { item, expiresAt });
          sendJson(response, 200, { ...result, cached: false });
        } catch (error) {
          const normalized = error instanceof DrugApiError
            ? error
            : new DrugApiError('药品信息服务暂时不可用。');
          sendJson(response, normalized.status, {
            error: { code: normalized.code, message: normalized.message }
          });
        }
      });
    }
  };
}
