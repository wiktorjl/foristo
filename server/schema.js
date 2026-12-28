// Small helpers for idempotent schema changes. Table, column and trigger names
// always come from this codebase, never from requests.

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((info) => info.name === column);
}

// Returns whether the column was added, so callers can backfill it once.
function addColumnIfMissing(db, table, column, definition) {
  if (hasColumn(db, table, column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

// Triggers generated from code are dropped and recreated, so their definition
// always matches the code that generated them.
function replaceTriggers(db, triggers) {
  for (const { name, sql } of triggers) {
    db.exec(`DROP TRIGGER IF EXISTS ${name}`);
    db.exec(sql);
  }
}

module.exports = { hasTable, hasColumn, addColumnIfMissing, replaceTriggers };
