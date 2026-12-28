import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const assets = require('../server/assets');
const templates = require('../server/templates');
function setup(t) {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-cleanup-barrier-'));
  const db = new DatabaseSync(join(temp, 'test.db'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=0; PRAGMA foreign_keys=ON;
    CREATE TABLE maps(id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT 'owner');
    CREATE TABLE nodes(id TEXT PRIMARY KEY, map_id TEXT);
    CREATE TABLE version_changes(map_id TEXT, before_data TEXT, after_data TEXT);
    INSERT INTO maps(id) VALUES ('map');`);
  assets.initialize(db);
  templates.initialize(db);
  templates.initializeFiles(db);
  const config = assets.configuration({ TURBO_ASSET_DIR: join(temp, 'files'), TURBO_ASSET_GRACE_SECONDS: '60' });
  const store = assets.createStore(db, config);
  t.after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  return { temp, db, config, store };
}

test('busy readers defer project file cleanup until FULL checkpoint completes', (t) => {
  const { temp, db, config, store } = setup(t);
  const file = store.upload('map', 'file.txt', Buffer.from('durable file'));
  const reader = new DatabaseSync(join(temp, 'test.db'));
  t.after(() => reader.close());
  reader.exec('BEGIN');
  assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM assets').get().n, 1);
  db.exec("DELETE FROM maps WHERE id='map'");
  assert.equal(store.drain(), 1, 'a busy checkpoint retains the queued deletion');
  assert.equal(fs.existsSync(assets.filePath(config.directory, file.id)), true);
  fs.utimesSync(assets.filePath(config.directory, file.id), new Date(0), new Date(0));
  store.maintenance();
  assert.equal(fs.existsSync(assets.filePath(config.directory, file.id)), true, 'orphan sweeping cannot bypass a busy barrier');
  reader.exec('COMMIT');
  assert.equal(store.drain(), 0);
  assert.equal(fs.existsSync(assets.filePath(config.directory, file.id)), false);
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 1, 'ordinary graph writes keep NORMAL synchronization');
});

for (const outcome of ['busy', 'partial', 'error']) {
  test(`${outcome} checkpoint never authorizes queued or orphan file unlink; retry preserves ordering`, (t) => {
    const { db, config, store } = setup(t);
    const file = store.upload('map', 'file.txt', Buffer.from('durable file'));
    const orphan = assets.filePath(config.directory, assets.generatedId());
    fs.writeFileSync(orphan, 'orphan');
    fs.utimesSync(orphan, new Date(0), new Date(0));
    let failing = true;
    const events = [];
    const observed = {
      exec: (sql) => db.exec(sql),
      prepare(sql) {
        if (sql.includes('wal_checkpoint')) return { get() {
          events.push('checkpoint');
          if (!failing) return db.prepare(sql).get();
          if (outcome === 'error') throw new Error('injected checkpoint I/O failure');
          return { busy: outcome === 'busy' ? 1 : 0, log: 10, checkpointed: 9 };
        } };
        if (sql.startsWith('DELETE FROM asset_deletions')) events.push('acknowledge');
        return db.prepare(sql);
      }
    };
    const guarded = assets.createStore(observed, config, { ...fs, unlinkSync(target) {
      events.push('unlink');
      assert.equal(failing, false);
      fs.unlinkSync(target);
    } });
    assert.equal(guarded.remove(file), 1);
    guarded.maintenance();
    assert.equal(events.includes('unlink'), false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM asset_deletions').get().n, 1);
    assert.equal(fs.existsSync(orphan), true);
    failing = false;
    events.length = 0;
    assert.equal(guarded.drain(), 0);
    assert.deepEqual(events, ['checkpoint', 'unlink', 'acknowledge']);
    guarded.maintenance();
    assert.equal(fs.existsSync(orphan), false);
    assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 1);
  });
}
