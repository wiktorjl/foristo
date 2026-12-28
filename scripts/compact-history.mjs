import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { pruneHistory } = require('../server/historyRetention.js');
const { retentionPolicy } = require('../server/historyMaintenance.js');
const args = process.argv.slice(2);
if (args.length !== 1) throw new Error('Usage: node scripts/compact-history.mjs <database>');
const db = new DatabaseSync(resolve(args[0]));
try {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const policy = retentionPolicy();
  if (policy.dailyDays) for (const { id } of db.prepare("SELECT id FROM maps WHERE import_state = 'ready'").all()) {
    console.log(JSON.stringify({ mapId: id, ...pruneHistory(db, id, policy) }));
  }
} finally { db.close(); }
