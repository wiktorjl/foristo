// Replies with a whole project. A large one is read row by row from a snapshot
// on its own connection and sent as the client accepts it, so the memory a reply
// takes depends on the longest note, not on the size of the project.
const { DatabaseSync } = require('node:sqlite');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { databaseFile } = require('./backupLock');
const { createLimiter } = require('./limiter');
const { readEdges } = require('./hierarchy');
const { publicEdge, publicMap, publicNode } = require('./publicData');
const { publicIdea } = require('../shared/ideaFields.mjs');
const { projectTextBytes } = require('./textLimits');
const { httpError } = require('../shared/errors.mjs');

const LARGE_PROJECT_BYTES = 4 * 1024 * 1024;
// A snapshot keeps SQLite from reusing its write-ahead log, so a client that
// stops reading, or reads very slowly, does not hold one for long.
const STALLED_MS = 60_000;
const LONGEST_MS = 15 * 60_000;

const isLarge = (db, mapId) => Boolean(databaseFile(db)) && projectTextBytes(db, mapId) > LARGE_PROJECT_BYTES;

// At most two large replies per account at a time; others wait their turn.
const accounts = new Map();
async function inTurn(userId, task) {
  if (!accounts.has(userId)) accounts.set(userId, { waiting: 0, limit: createLimiter(2, { maxWaiting: 10,
    onFull: () => httpError(429, 'This account is already opening several large projects. Try again in a moment.') }) });
  const account = accounts.get(userId);
  account.waiting++;
  try { return await account.limit(task); }
  finally { if (!--account.waiting) accounts.delete(userId); }
}

function* pieces({ nodes, edges, map, ...rest }) {
  const fields = Object.entries(rest).map(([key, value]) => `,${JSON.stringify(key)}:${JSON.stringify(value)}`).join('');
  yield `{"map":${JSON.stringify(publicMap(map))}${fields},"edges":[`;
  let separator = '';
  for (const edge of edges) { yield separator + JSON.stringify(publicEdge(edge)); separator = ','; }
  yield '],"nodes":[';
  separator = '';
  for (const node of nodes) { yield separator + JSON.stringify(publicNode(publicIdea(node))); separator = ','; }
  yield ']}';
}

// Joins short pieces, so a project of many small ideas is not sent a row at a time.
function* chunks(parts) {
  let text = '';
  for (const part of parts) {
    text += part;
    if (text.length >= 65536) { yield text; text = ''; }
  }
  if (text) yield text;
}

// read(snapshot) returns the reply's map, its edges, its nodes (an iterable of
// rows) and any other fields.
function sendLargeProject(req, res, db, read) {
  return inTurn(req.user.id, async () => {
    if (res.destroyed) return;
    const snapshot = new DatabaseSync(databaseFile(db), { readOnly: true });
    let deadline;
    try {
      snapshot.exec('PRAGMA busy_timeout = 1000; BEGIN');
      const reply = read(snapshot);
      if (!reply) return void res.status(404).json({ error: 'Mind map not found.' });
      res.type('application/json');
      res.setTimeout(STALLED_MS, () => res.destroy());
      deadline = setTimeout(() => res.destroy(), LONGEST_MS);
      await pipeline(Readable.from(chunks(pieces(reply)), { highWaterMark: 1 }), res);
    } catch (error) {
      if (!res.destroyed) throw error;
      // The client left, or the reply stopped part-way: it sees a failed request.
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') req.logError?.(error);
    } finally {
      clearTimeout(deadline);
      snapshot.close();
    }
  });
}

// Reads one idea at a time. Sorting whole rows would make SQLite hold or spill
// every note first.
function* ideas(snapshot, ids) {
  const read = snapshot.prepare('SELECT * FROM nodes WHERE id = ?');
  for (const { id } of ids) yield read.get(id);
}

// extra: other fields for the reply.
function sendWholeProject(req, res, db, mapId, extra = {}) {
  return sendLargeProject(req, res, db, (snapshot) => {
    const map = snapshot.prepare("SELECT * FROM maps WHERE id = ? AND user_id = ? AND import_state = 'ready'").get(mapId, req.user.id);
    return map && { ...extra, map, edges: readEdges(snapshot, mapId),
      nodes: ideas(snapshot, snapshot.prepare('SELECT id FROM nodes WHERE map_id = ? ORDER BY created_at, id').all(mapId)) };
  });
}

module.exports = { isLarge, ideas, sendLargeProject, sendWholeProject };
