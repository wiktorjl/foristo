// Limits on the text an account can store, beside the upload quota. The project
// limit bounds the memory that opening, restoring or compacting one project
// takes; the account limit bounds the disk that notes and their version history
// use. Only writes that add text are refused, so a project that was already over
// a limit still opens, exports and can be shortened or deleted.
const { IDEA_BYTES, ideaTextBytes } = require('./history');
const { retentionPolicy } = require('./historyRetention');
const { httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

const MIB = 1024 * 1024;
// Sizes are measured again after this long, because imports, compaction and
// other processes change them without telling this one.
const MEASURED_FOR_MS = 60_000;

function limitSetting(env, name, fallback) {
  const value = env[name] === undefined || env[name] === '' ? fallback : Number(env[name]);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer.`);
  return value;
}

function configuration(env = process.env) {
  return {
    maxPerProject: limitSetting(env, 'TURBO_PROJECT_TEXT_BYTES', 64 * MIB),
    maxPerAccount: limitSetting(env, 'TURBO_ACCOUNT_TEXT_BYTES', 1024 * MIB),
    // Without automatic compaction the operator keeps every version for good,
    // so history cannot make room for itself and is not counted.
    countsHistory: retentionPolicy(env).dailyDays > 0
  };
}

// octet_length reads a value's size from its row header, never the text itself.
const NOTE_BYTES = `octet_length(n.label) + octet_length(n.description) + ${IDEA_BYTES}`;
const CHANGE_BYTES = 'ifnull(octet_length(c.before_data), 0) + octet_length(ifnull(c.after_data, \'\'))';

function projectTextBytes(db, mapId) {
  return db.prepare(`SELECT ifnull(SUM(${NOTE_BYTES}), 0) AS bytes FROM nodes n WHERE n.map_id = ?`).get(mapId).bytes;
}

function accountNoteBytes(db, userId) {
  return db.prepare(`SELECT ifnull(SUM(${NOTE_BYTES}), 0) AS bytes FROM nodes n JOIN maps m ON m.id = n.map_id WHERE m.user_id = ?`).get(userId).bytes;
}

function accountHistoryBytes(db, userId) {
  return ['version_changes', 'tour_version_changes'].reduce((sum, table) => sum
    + db.prepare(`SELECT ifnull(SUM(${CHANGE_BYTES}), 0) AS bytes FROM ${table} c JOIN maps m ON m.id = c.map_id WHERE m.user_id = ?`).get(userId).bytes, 0);
}

function accountTemplateBytes(db, userId) {
  return db.prepare('SELECT ifnull(SUM(octet_length(content)), 0) AS bytes FROM templates WHERE user_id = ?').get(userId).bytes;
}

function accountTextBytes(db, userId, { countsHistory }) {
  return accountNoteBytes(db, userId) + accountTemplateBytes(db, userId) + (countsHistory ? accountHistoryBytes(db, userId) : 0);
}

const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / MIB))} MB`;
const refuse = (message) => { throw httpError(413, message, { code: 'TEXT_LIMIT' }); };
const refuseProject = (limits) => refuse(`This project has reached its limit of ${megabytes(limits.maxPerProject)} of notes, so this change was not saved on the server. `
  + 'Shorten or delete some notes, or continue in a new project.');
const refuseAccount = (limits) => refuse(limits.countsHistory
  ? `Your notes and their version history have reached the limit of ${megabytes(limits.maxPerAccount)}, so this change was not saved on the server. `
    + `${brand.name} thins out older versions to make room, so try again in a few minutes. If this message stays, delete projects you no longer need.`
  : `Your notes have reached the limit of ${megabytes(limits.maxPerAccount)}, so this change was not saved on the server. Delete projects you no longer need.`);

// For a project written as a whole, such as an import. Call it inside the
// transaction that reserves the project, before its rows exist. ideas are rows
// with a label and a description; edges and tour are stored beside them.
function assertRoomForProject(db, userId, ideas, { edges = [], tour = '[]', limits = configuration() } = {}) {
  const bytes = ideas.reduce((sum, idea) => sum + ideaTextBytes(idea), 0);
  if (bytes > limits.maxPerProject) {
    refuse(`This project has more than ${megabytes(limits.maxPerProject)} of notes, which is the limit for one project. Split it into smaller projects.`);
  }
  // The first history version repeats the text, and holds the connections and tour.
  const history = limits.countsHistory
    ? bytes + edges.reduce((sum, edge) => sum + Buffer.byteLength(JSON.stringify(edge)), 0) + Buffer.byteLength(tour) : 0;
  if (accountTextBytes(db, userId, limits) + bytes + history > limits.maxPerAccount) refuseAccount(limits);
}

// Checks each write against both limits. Measuring reads a row per idea and per
// recorded change, so between measurements the size is estimated by adding what
// each write records; the estimate ignores what writes remove, so it can only be
// too high, and nothing is refused without measuring first. onPressure(userId)
// is called when an account has used half its limit, so history can be thinned
// out long before a save is refused.
function createTextLimits(db, { env = process.env, now = Date.now, onPressure = () => {} } = {}) {
  const limits = configuration(env);
  const sizes = new Map();

  const forgetOld = (at) => { for (const [key, entry] of sizes) if (at - entry.at >= MEASURED_FOR_MS) sizes.delete(key); };
  const isOver = (key, added, limit, measure) => {
    const at = now();
    const entry = sizes.get(key);
    if (entry && at - entry.at < MEASURED_FOR_MS) {
      entry.bytes += added;
      if (entry.bytes <= limit) return false;
    }
    if (!entry) forgetOld(at);
    const bytes = measure();
    sizes.set(key, { bytes, at });
    if (key.startsWith('account:') && bytes > limits.maxPerAccount / 2) onPressure(key.slice('account:'.length));
    return bytes > limit;
  };
  const accountIsOver = (userId, added, limit = limits.maxPerAccount) =>
    isOver(`account:${userId}`, added, limit, () => accountTextBytes(db, userId, limits));
  // Ways out of a full account, such as shortening a note, still record what was
  // there before. They get as much room again, so they cannot fill the disk either.
  const wayOutIsOver = (userId) => accountIsOver(userId, 0, limits.maxPerAccount * 2);
  const refuseMeasured = (userId) => { sizes.delete(`account:${userId}`); refuseAccount(limits); };

  return {
    limits,
    // Call at the end of the write's transaction, so a refusal undoes it.
    // recorded and growth are what history.finishRevision() returned.
    checkWrite(map, { recorded, growth }) {
      if (!recorded) return;
      const added = Math.max(0, growth);
      if (added && isOver(`project:${map.id}`, added, limits.maxPerProject, () => projectTextBytes(db, map.id))) {
        sizes.delete(`project:${map.id}`);
        refuseProject(limits);
      }
      if (accountIsOver(map.user_id, recorded + added)) {
        if (growth < 0 && !wayOutIsOver(map.user_id)) return;
        refuseMeasured(map.user_id);
      }
    },
    // For a write that only changes connections. It adds no text, and undoing
    // something can take one, but each is recorded.
    checkConnections(map, { recorded }) {
      if (recorded && accountIsOver(map.user_id, recorded) && wayOutIsOver(map.user_id)) refuseMeasured(map.user_id);
    },
    // A deletion is never refused: it records only what an accepted write stored.
    recordDeletion(map, { recorded }) {
      const entry = sizes.get(`account:${map.user_id}`);
      if (entry) entry.bytes += recorded;
    },
    // Measures now, for writes that are not estimated: a new project, a template,
    // or a restored version. Restoring may exceed the project limit, because that
    // text was already stored once, but every restore records the whole difference.
    checkAccount(userId) {
      sizes.delete(`account:${userId}`);
      if (accountIsOver(userId, 0)) refuseAccount(limits);
    },
    // For a write made elsewhere, such as an import in its own thread.
    measureAgain: (userId) => { sizes.delete(`account:${userId}`); },
    accountBytes: (userId) => accountTextBytes(db, userId, limits)
  };
}

module.exports = { configuration, projectTextBytes, accountNoteBytes, accountTextBytes, assertRoomForProject, createTextLimits };
