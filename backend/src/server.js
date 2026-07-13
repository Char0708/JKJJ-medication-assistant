import { config } from './config.js';
import { closePool } from './db.js';
import { createApp } from './app.js';
import { startOutboxWorker } from './services/outbox-service.js';

const app = createApp();
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`medication-assistant backend listening on http://127.0.0.1:${config.port}`);
});
const stopWorker = startOutboxWorker();

async function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  stopWorker();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
