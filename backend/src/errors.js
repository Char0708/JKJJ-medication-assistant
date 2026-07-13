export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code, message, details) => new AppError(400, code, message, details);
export const unauthorized = (message = '演示身份无效。') => new AppError(401, 'unauthorized', message);
export const forbidden = (code = 'forbidden', message = '没有执行该操作的权限。') => new AppError(403, code, message);
export const notFound = (resource = '资源') => new AppError(404, 'not-found', `${resource}不存在。`);
export const conflict = (code, message, details) => new AppError(409, code, message, details);

const secretPatterns = [
  [/([?&](?:appKey|token|access_token|password)=)[^&\s]+/gi, '$1[REDACTED]'],
  [/((?:appKey|token|access[_-]?token|password|secret)\s*[=:]\s*)[^\s,;&]+/gi, '$1[REDACTED]'],
  [/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[REDACTED]'],
  [/\b1\d{10}\b/g, '[REDACTED_PHONE]'],
  [/\b\d{17}[\dXx]\b/g, '[REDACTED_ID]']
];

export function sanitizeForLog(value) {
  let text = String(value ?? '');
  for (const [pattern, replacement] of secretPatterns) text = text.replace(pattern, replacement);
  return text.slice(0, 1000);
}

export function logServerError(scope, error, requestId = 'no-request-id') {
  const summary = {
    scope,
    requestId: sanitizeForLog(requestId),
    name: sanitizeForLog(error?.name || 'Error'),
    code: sanitizeForLog(error?.code || 'internal-error'),
    message: sanitizeForLog(error?.message || 'Unknown error')
  };
  console.error(JSON.stringify(summary));
}

export function errorMiddleware(error, request, response, _next) {
  const status = Number(error.status) || 500;
  const code = error.code || 'internal-error';
  const message = status >= 500 && !error.expose ? '服务暂时不可用，请稍后重试。' : error.message;
  response.locals.auditReasonCode = code;
  if (status >= 500) logServerError('http-request', error, request.requestId);
  response.status(status).json({
    error: {
      code,
      message,
      ...(error.details ? { details: error.details } : {}),
      requestId: request.requestId
    }
  });
}
