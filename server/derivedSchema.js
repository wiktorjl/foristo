const { createHash } = require('node:crypto');
const { IDEA_FIELDS, IDEA_CONTENT_FIELDS, IDEA_DEFAULTS } = require('../shared/ideaFields.mjs');
const history = require('./history');
const fingerprint = require('./historyFingerprint');
const { replaceTriggers } = require('./schema');
const { immediateTransaction } = require('./transaction');

// Database objects generated from the idea-field registry. Migrations run once,
// so a registry change would leave an existing database with old triggers, which
// silently stop recording history and revisions for the new field. reconcile()
// compares what the current code would generate with what the database was built
// from, on every start, and repairs the difference.

function revisionTriggers() {
  const changed = IDEA_CONTENT_FIELDS.filter((name) => !['id', 'map_id'].includes(name));
  return [
    { name: 'node_revision_insert', sql: `
    CREATE TRIGGER node_revision_insert AFTER INSERT ON nodes BEGIN
      INSERT INTO node_revision_clock(map_id, node_id, revision) VALUES (NEW.map_id, NEW.id, 1)
        ON CONFLICT(map_id, node_id) DO UPDATE SET revision = revision + 1;
      UPDATE nodes SET content_revision = (SELECT revision FROM node_revision_clock WHERE map_id = NEW.map_id AND node_id = NEW.id) WHERE id = NEW.id;
    END;` },
    { name: 'node_revision_update', sql: `
    CREATE TRIGGER node_revision_update AFTER UPDATE OF ${changed.join(', ')} ON nodes
    WHEN ${changed.map((name) => `OLD.${name} IS NOT NEW.${name}`).join(' OR ')}
    BEGIN
      UPDATE node_revision_clock SET revision = revision + 1 WHERE map_id = NEW.map_id AND node_id = NEW.id;
      UPDATE nodes SET content_revision = (SELECT revision FROM node_revision_clock WHERE map_id = NEW.map_id AND node_id = NEW.id) WHERE id = NEW.id;
    END;` }
  ];
}

const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function reconcile(db) {
  const triggers = [...history.versionTriggers(), ...revisionTriggers()];
  const signatures = {
    triggers: sha(triggers.map(({ name, sql }) => [name, sql.replace(/\s+/g, ' ').trim()])),
    // Anything that changes what a stored idea or edge hashes to.
    content: sha([IDEA_CONTENT_FIELDS, fingerprint.EDGE_FIELDS, IDEA_DEFAULTS])
  };
  db.exec('CREATE TABLE IF NOT EXISTS schema_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const stored = Object.fromEntries(db.prepare('SELECT key, value FROM schema_state').all().map((row) => [row.key, row.value]));
  const columns = new Set(db.prepare('PRAGMA table_info(nodes)').all().map((column) => column.name));
  const missingColumns = IDEA_FIELDS.filter((field) => !columns.has(field.name));
  const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all().map((row) => row.name));
  const current = stored.triggers === signatures.triggers && triggers.every(({ name }) => present.has(name))
    && stored.content === signatures.content && !missingColumns.length;
  if (current) return { changed: false };

  immediateTransaction(db, () => {
    for (const field of missingColumns) {
      if (!Object.hasOwn(field, 'default')) throw new Error(`Idea field ${field.name} needs a default to be added to an existing database.`);
      db.exec(`ALTER TABLE nodes ADD COLUMN ${field.name} ${field.column}`);
    }
    replaceTriggers(db, triggers);
    // Stored fingerprints are sums over the hashes of every idea and edge in
    // their current shape. When the shape changed, or was never recorded (the
    // first start with this mechanism), check each one and repair differences.
    if (stored.content !== signatures.content) {
      for (const { id, version, content_fingerprint: previous } of db.prepare('SELECT id, version, content_fingerprint FROM maps').all()) {
        const next = fingerprint.recompute(db, id);
        if (next === previous) continue;
        db.prepare('UPDATE maps SET content_fingerprint = ? WHERE id = ?').run(next, id);
        // Older versions keep the identity they were saved with; the current
        // one must match the new fingerprint so Undo can still recognise it.
        db.prepare('UPDATE map_versions SET content_hash = ? WHERE map_id = ? AND version = ? AND content_hash IS ?').run(next, id, version, previous);
      }
    }
    const save = db.prepare('INSERT INTO schema_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [key, value] of Object.entries(signatures)) save.run(key, value);
  });
  return { changed: true, addedColumns: missingColumns.map((field) => field.name) };
}

module.exports = { revisionTriggers, reconcile };
