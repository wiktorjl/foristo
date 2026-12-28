import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { brand } from '../shared/branding.mjs';
const require = createRequire(import.meta.url);
const { createBackup, describeMissing } = require('../server/backups.js');
const args = process.argv.slice(2);
if (args.length !== 2) throw new Error('Usage: node scripts/backup-database.mjs <database> <backup-directory> (set TURBO_ASSET_DIR for custom uploads)');
const db = new DatabaseSync(resolve(args[0]), { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout = 5000');
  // Recognize the common schema even on a pre-migration installation.
  const tables = db.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE type = 'table' AND name IN ('users', 'maps', 'nodes', 'edges')").get();
  if (tables.count !== 4) throw new Error(`The source is not a ${brand.name} database. Check the database path.`);
  db.prepare('SELECT u.username, m.root_node_id, n.label, e.target_node_id FROM users u, maps m, nodes n, edges e LIMIT 0');
  const backup = createBackup(db, { directory: resolve(args[1]) });
  console.log(JSON.stringify(backup, null, 2));
  if (!backup.complete) {
    console.error(describeMissing(backup));
    process.exitCode = 2;
  }
} finally { db.close(); }
