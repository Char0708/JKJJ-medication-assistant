import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationDir = path.resolve(here, '..', 'migrations');
const admin = await mysql.createConnection({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  multipleStatements: true,
  charset: 'utf8mb4'
});

try {
  await admin.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(180) PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  const files = (await fs.readdir(migrationDir)).filter((name) => name.endsWith('.sql')).sort();
  for (const filename of files) {
    const [existing] = await admin.execute('SELECT filename FROM schema_migrations WHERE filename = ?', [filename]);
    if (existing.length) continue;
    const sql = await fs.readFile(path.join(migrationDir, filename), 'utf8');
    const { createHash } = await import('node:crypto');
    const checksum = createHash('sha256').update(sql).digest('hex');
    await admin.beginTransaction();
    try {
      await admin.query(sql);
      await admin.execute('INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)', [filename, checksum]);
      await admin.commit();
      console.log(`applied ${filename}`);
    } catch (error) {
      await admin.rollback();
      throw error;
    }
  }
} finally {
  await admin.end();
}
