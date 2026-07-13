import { closePool } from '../src/db.js';
import { processOutboxBatch } from '../src/services/outbox-service.js';

try {
  const results = await processOutboxBatch(100);
  console.log(JSON.stringify({ processed: results.length, results }, null, 2));
} finally {
  await closePool();
}
