import { readFile } from 'node:fs/promises';
import { showapiRegistryPath, validateShowapiRegistry } from '../lib/showapi-contract-validator.mjs';

const registry = JSON.parse(await readFile(showapiRegistryPath, 'utf8'));
const result = await validateShowapiRegistry(registry);
if (!result.valid) {
  console.error('FAIL api-samples/pilot-registry.json');
  for (const error of result.errors) console.error(`  ${error.path}: ${error.message}`);
  process.exitCode = 1;
} else {
  console.log(`PASS api-samples/pilot-registry.json (${registry.samples.length}/10 samples)`);
}
