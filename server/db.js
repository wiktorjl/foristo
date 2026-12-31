// Opens the application database and brings it to the current schema: runs
// the numbered migrations, repairs objects derived from code, recovers work an
// earlier process left unfinished, and applies account settings from the
// environment. The server's startServer() decides when; tests open their own.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const aiStore = require('./aiStore');
const { loadRelease } = require('./appInfo');
const assets = require('./assets');
const { newestBackupFolder } = require('./backups');
const { revisionTriggers, reconcile } = require('./derivedSchema');
const hierarchy = require('./hierarchy');
const history = require('./history');
const { migrate } = require('./migrations');
const noteMigrations = require('./noteMigrations');
const { hashPasswordSync, verifyPasswordSync } = require('./passwords');
const projectTransfer = require('./projectTransfer');
const stagedImports = require('./stagedImports');
const tasks = require('./tasks');
const templates = require('./templates');
const { DURABLE_COMMITS } = require('./durableFiles');
const { generateId } = require('./ids');
const { addColumnIfMissing, hasTable, replaceTriggers } = require('./schema');
const { demoEnabled, demoHoldsWork, seedDemoUserAndMaps, upgradeDemoDescriptionsToMarkdown } = require('./seed');
const { setSignupAllowed } = require('./settings');
const { explainDatabaseError } = require('./startupErrors');
const { NODE_COLORS } = require('../shared/formatting.mjs');
const { IDEA_FIELDS } = require('../shared/ideaFields.mjs');

// The API once stored any color string. Colors become CSS class names and the
// API now accepts only the palette, so reset unknown stored colors (idempotent).
function normalizeNodeColors(database) {
  const ids = NODE_COLORS.map((choice) => choice.id);
  return database.prepare(`UPDATE nodes SET color = 'default' WHERE color NOT IN (${ids.map(() => '?').join(', ')})`).run(...ids).changes;
}

function initializeLegacySchema(db, env) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS maps (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      root_node_id TEXT,
      last_edited_node_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS nodes (${IDEA_FIELDS.map(({ name, column }) => `${name} ${column}`).join(', ')});

    CREATE TABLE IF NOT EXISTS edges (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL,
      source_node_id TEXT NOT NULL,
      target_node_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (map_id) REFERENCES maps(id) ON DELETE CASCADE,
      FOREIGN KEY (source_node_id) REFERENCES nodes(id) ON DELETE CASCADE,
      FOREIGN KEY (target_node_id) REFERENCES nodes(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_nodes_map_id ON nodes(map_id);
    CREATE INDEX IF NOT EXISTS idx_edges_map_id ON edges(map_id);
    CREATE INDEX IF NOT EXISTS idx_edges_source_node_id ON edges(source_node_id);
    CREATE INDEX IF NOT EXISTS idx_edges_target_node_id ON edges(target_node_id);
    CREATE INDEX IF NOT EXISTS idx_maps_user_id ON maps(user_id);
  `);

  // Add registry-backed fields to unversioned historical schemas. Required
  // identity/timestamp columns already exist in every supported legacy schema.
  const nodeColumns = new Set(db.prepare('PRAGMA table_info(nodes)').all().map((column) => column.name));
  for (const field of IDEA_FIELDS) {
    if (!nodeColumns.has(field.name) && Object.hasOwn(field, 'default')) db.exec(`ALTER TABLE nodes ADD COLUMN ${field.name} ${field.column};`);
  }
  addColumnIfMissing(db, 'edges', 'label', "TEXT NOT NULL DEFAULT ''");
  normalizeNodeColors(db);

  // Only administrators may change server-wide settings.
  addColumnIfMissing(db, 'users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0');

  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);');
  // Sessions slide with use (see authenticate in index.js); existing ones
  // start from their creation time.
  addColumnIfMissing(db, 'sessions', 'last_seen_at', 'TEXT');
  db.exec('UPDATE sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL;');

  const now = new Date().toISOString();

  // Default setting: allow_signups = '1' (can be set to '0' or 'false' in DB to disable signups)
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);
  insertSetting.run('allow_signups', '1', now);

  // The demo account (demo / demo) is created only when asked for.
  const existingDemo = db.prepare('SELECT id FROM users WHERE username = ?').get('demo');
  if (existingDemo) {
    if (env.TURBO_SEED_DEMO !== '0' && !hasTable(db, 'map_versions')) upgradeDemoDescriptionsToMarkdown(db);
  } else if (demoEnabled(env)) {
    seedDemoUserAndMaps(db, hashPasswordSync);
  }
  hierarchy.initialize(db);
  assets.initialize(db);
  tasks.initialize(db);
  aiStore.initialize(db);
  history.initialize(db);
  projectTransfer.initialize(db);
}

function initializeConcurrency(db) {
  addColumnIfMissing(db, 'nodes', 'content_revision', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_edges_source_node_id ON edges(source_node_id);
    CREATE INDEX IF NOT EXISTS idx_edges_target_node_id ON edges(target_node_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_edges_hierarchy_parent ON edges(target_node_id) WHERE kind = 'hierarchy';
    CREATE INDEX IF NOT EXISTS idx_edges_siblings ON edges(map_id, source_node_id, kind, sort_order);
    CREATE TABLE IF NOT EXISTS node_revision_clock (
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL, revision INTEGER NOT NULL,
      PRIMARY KEY(map_id, node_id)
    );
    CREATE TABLE IF NOT EXISTS node_mutations (
      node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      operation_id TEXT NOT NULL, request_hash TEXT NOT NULL,
      content_revision INTEGER NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(node_id, operation_id)
    );
    INSERT OR IGNORE INTO node_revision_clock SELECT map_id, id, content_revision FROM nodes;
  `);
  replaceTriggers(db, revisionTriggers());
}

function configureAccounts(database, env, logger = console) {
  const username = env.TURBO_ADMIN_USERNAME?.trim();
  const password = env.TURBO_ADMIN_PASSWORD;
  if (Boolean(username) !== Boolean(password)) throw new Error('Set both TURBO_ADMIN_USERNAME and TURBO_ADMIN_PASSWORD to bootstrap an administrator.');
  if (username) {
    if (username.toLowerCase() === 'demo' || username.length < 3 || username.length > 40 || !/^[a-zA-Z0-9_-]+$/.test(username) || password.length < 8) {
      throw new Error('Administrator bootstrap requires a non-demo username of 3–40 letters, digits, underscores or hyphens and a password of at least 8 characters.');
    }
    const existing = database.prepare('SELECT is_admin, password_hash FROM users WHERE username = ?').get(username);
    if (existing && !existing.is_admin) throw new Error('Administrator bootstrap will not elevate an existing account. Choose an unused administrator username.');
    if (!existing) database.prepare('INSERT INTO users(id, username, password_hash, is_admin, created_at) VALUES (?, ?, ?, 1, ?)')
      .run(generateId('user'), username, hashPasswordSync(password), new Date().toISOString());
    else if (!verifyPasswordSync(password, existing.password_hash)) {
      logger.warn(`TURBO_ADMIN_PASSWORD is not the password of the administrator "${username}". It only sets the password of a new account, so it was ignored and the current password still applies. `
        + 'To change the password, use the account settings or scripts/reset-password.mjs. To stop this message, clear TURBO_ADMIN_USERNAME and TURBO_ADMIN_PASSWORD.');
    }
  }
  const demo = !demoEnabled(env) && database.prepare("SELECT password_hash FROM users WHERE username = 'demo'").get();
  if (demo && verifyPasswordSync('demo', demo.password_hash)) {
    logger.warn(demoHoldsWork(database)
      ? 'Anyone who can reach this server can sign in with the public password demo/demo, and that account holds projects of its own. Change its password in the account settings or with scripts/reset-password.mjs.'
      : 'The demo account holds only the samples, so signing in as demo/demo is now off. Set TURBO_SEED_DEMO=1 to offer the demo.');
  }
  if (env.TURBO_ALLOW_SIGNUPS !== undefined && env.TURBO_ALLOW_SIGNUPS !== '') {
    if (!['0', '1', 'true', 'false'].includes(env.TURBO_ALLOW_SIGNUPS)) throw new Error('TURBO_ALLOW_SIGNUPS must be 0, 1, true or false.');
    setSignupAllowed(database, ['1', 'true'].includes(env.TURBO_ALLOW_SIGNUPS));
  }
}

// A new database is readable by its owner only, like the keys and uploads beside
// it. SQLite gives its -wal and -shm files the same permissions. An existing file
// keeps the ones it has: a backup job of another user may depend on them.
function createPrivateFile(filename) {
  if (filename === ':memory:') return;
  // Opening the database reports whatever is wrong with the path.
  try { fs.closeSync(fs.openSync(filename, 'wx', 0o600)); } catch { /* exists, or cannot be created */ }
}

// busyTimeoutMs: how long a statement waits for another program's lock.
function createDatabase(filename, { env = process.env, release = loadRelease(), busyTimeoutMs = 5000 } = {}) {
  let database;
  try {
    createPrivateFile(filename);
    database = new DatabaseSync(filename);
    database.exec(`PRAGMA busy_timeout = ${Number(busyTimeoutMs)}; PRAGMA journal_mode = WAL; ${DURABLE_COMMITS} PRAGMA foreign_keys = ON;`);
    migrate(database, [
      { version: 1, up: (connection) => initializeLegacySchema(connection, env) },
      { version: 2, up: initializeConcurrency },
      { version: 3, up: history.initializeFingerprintSchema },
      { version: 4, up: stagedImports.initialize },
      // Upload retry receipts previously trusted a filename and byte count; a
      // same-sized replacement was silently treated as the original bytes.
      { version: 5, up: assets.initializeReceipts },
      // Markdown notes and their folders.
      { version: 6, up: noteMigrations.initialize },
      // Notes belong to projects; existing notes move into a new "Notes" project.
      { version: 7, up: noteMigrations.attachToProjects },
      // Every idea is a note; existing notes and folders become ideas.
      { version: 8, up: noteMigrations.mergeIntoIdeas },
      // Personal templates.
      { version: 9, up: templates.initialize },
      // Copies of the files that templates keep.
      { version: 10, up: templates.initializeFiles }
    ], { release, env });
    reconcile(database);
    stagedImports.cleanupAbandonedImports(database);
    aiStore.recoverInterrupted(database);
    configureAccounts(database, env);
    return database;
  } catch (error) {
    database?.close();
    const backups = path.resolve(env.TURBO_BACKUP_DIR || `${filename}.backups`);
    throw explainDatabaseError(error, { filename, backups, backup: newestBackupFolder(backups) });
  }
}

// TURBO_DB_PATH, or turbo.db beside the server directory.
function databasePath(env = process.env) {
  return env.TURBO_DB_PATH || path.join(__dirname, '..', 'turbo.db');
}

module.exports = { createDatabase, databasePath, normalizeNodeColors };
