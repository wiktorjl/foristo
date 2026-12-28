// Builds tests/fixtures/release-cdaf057.db with the server code of the checkout
// given as the first argument (the release being fixed as the "previous release").
// Usage: node tests/fixtures/makeReleaseDatabase.mjs <checkout of the release> <output.db>
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const require = createRequire(resolve(process.argv[2]) + '/');
process.env.TURBO_DB_PATH = ':memory:'; process.env.TURBO_SEED_DEMO = '0'; process.env.TURBO_SCRYPT_N = '16384';
// Releases before 1.1.12 opened a database when db.js loaded.
const { createDatabase, db: initial } = require('./server/db'); initial?.close();
const history = require('./server/history');
const directory = mkdtempSync(join(tmpdir(), 'turbo-release-fixture-'));
const db = createDatabase(join(directory, 'turbo.db'), { env: { TURBO_SEED_DEMO: '0' }, release: { buildId: 'fixture' } });
const at = '2026-01-01T00:00:00.000Z';
db.prepare('INSERT INTO users(id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run('fixture-user', 'fixture', 'not-a-password', at);
db.prepare('INSERT INTO maps(id, user_id, title, root_node_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('fixture-map', 'fixture-user', 'Fixture project', 'root', at, at);
db.prepare('INSERT INTO nodes(id, map_id, label, description, is_root, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)').run('root', 'fixture-map', 'Root', 'Written before the upgrade.', at, at);
history.ensureBaseline(db, 'fixture-map');
const edit = (summary, run) => { db.exec('BEGIN IMMEDIATE'); history.beginRevision(db, 'fixture-map', summary); run(); history.finishRevision(db, 'fixture-map', {}); db.exec('COMMIT'); };
edit('Add ideas', () => { for (const id of ['a', 'b']) db.prepare("INSERT INTO nodes(id, map_id, label, created_at, updated_at) VALUES (?, 'fixture-map', ?, ?, ?)").run(id, `Idea ${id}`, at, at); });
edit('Edit note', () => db.prepare("UPDATE nodes SET description = 'Edited before the upgrade.' WHERE id = 'a'").run());
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
copyFileSync(join(directory, 'turbo.db'), resolve(process.argv[3]));
rmSync(directory, { recursive: true, force: true });
