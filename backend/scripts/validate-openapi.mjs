import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const moduleRoot = path.resolve(here, '..', '..');
const specPath = path.join(moduleRoot, 'openapi', 'medication-assistant.openapi.yaml');
const examplesPath = path.join(moduleRoot, 'examples', 'sanitized-api-examples.json');
const routePath = path.join(moduleRoot, 'backend', 'src', 'routes', 'api-routes.js');

function fail(message) {
  throw new Error(`OpenAPI contract validation failed: ${message}`);
}

function normalizeExpressPath(route) {
  return route.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function operationEntries(spec) {
  const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  return Object.entries(spec.paths || {}).flatMap(([route, pathItem]) =>
    Object.entries(pathItem).filter(([method]) => methods.has(method)).map(([method, operation]) => ({
      method: method.toUpperCase(), route, operation
    }))
  );
}

function resolveLocalRef(spec, ref) {
  if (!ref.startsWith('#/')) fail(`external or invalid reference ${ref}`);
  return ref.slice(2).split('/').reduce((value, segment) => value?.[segment.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
}

function walkRefs(spec, value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string' && !resolveLocalRef(spec, value.$ref)) fail(`missing reference ${value.$ref}`);
  for (const child of Object.values(value)) walkRefs(spec, child);
}

const [specText, examplesText, routeSource] = await Promise.all([
  fs.readFile(specPath, 'utf8'),
  fs.readFile(examplesPath, 'utf8'),
  fs.readFile(routePath, 'utf8')
]);

let spec;
let examples;
try { spec = JSON.parse(specText); } catch (error) { fail(`syntax error: ${error.message}`); }
try { examples = JSON.parse(examplesText); } catch (error) { fail(`example syntax error: ${error.message}`); }

if (spec.openapi !== '3.1.0') fail('openapi must be 3.1.0');
if (!spec.info?.title || !spec.info?.version) fail('info title/version are required');
if (!spec.components?.securitySchemes?.demoActor) fail('demoActor security scheme is required');
walkRefs(spec, spec);

const documented = operationEntries(spec);
const operationIds = documented.map((entry) => entry.operation.operationId);
if (operationIds.some((value) => !value)) fail('every operation requires operationId');
if (new Set(operationIds).size !== operationIds.length) fail('operationId values must be unique');

const implemented = [...routeSource.matchAll(/apiRouter\.(get|post|put|patch|delete)\('([^']+)'/g)]
  .map((match) => `${match[1].toUpperCase()} ${normalizeExpressPath(match[2])}`);
const described = documented.map((entry) => `${entry.method} ${entry.route}`);
for (const route of implemented) if (!described.includes(route)) fail(`implemented route is undocumented: ${route}`);
for (const route of described) if (!implemented.includes(route)) fail(`documented route is not implemented: ${route}`);

const idempotentPostExemption = 'POST /service-people/{subjectId}/verify-access';
for (const { method, route, operation } of documented) {
  const responses = Object.keys(operation.responses || {});
  if (!responses.some((status) => /^2\d\d$/.test(status))) fail(`${method} ${route} has no 2xx response`);
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && `${method} ${route}` !== idempotentPostExemption) {
    const parameters = operation.parameters || [];
    if (!parameters.some((parameter) => parameter.$ref === '#/components/parameters/IdempotencyKey')) {
      fail(`${method} ${route} is missing Idempotency-Key`);
    }
  }
}

for (const example of examples.examples || []) {
  if (!operationIds.includes(example.operationId)) fail(`example references unknown operationId ${example.operationId}`);
}
const exampleText = JSON.stringify(examples);
for (const pattern of [/\b1\d{10}\b/, /\b\d{17}[\dXx]\b/, /SHOWAPI_DRUG_API_APPKEY/i, /DB_PASSWORD/i, /-----BEGIN .*PRIVATE KEY-----/i]) {
  if (pattern.test(exampleText)) fail(`sensitive example pattern detected: ${pattern}`);
}

console.log(`OpenAPI PASS: 3.1 syntax, ${documented.length} operations, ${implemented.length} routes, ${operationIds.length} unique operationIds, sanitized examples verified.`);
