const { createHash } = require('node:crypto');
const { badRequest, conflict } = require('../shared/errors.mjs');
const { isClientToken } = require('./ids');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

// Called inside the owning write transaction. Receipts store identities, never
// duplicate note contents. Evicted receipts still fail the revision precondition.
function checkMutation(db, node, body) {
  const expected = body.expectedRevision;
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0)) {
    throw badRequest('expectedRevision must be a nonnegative integer.');
  }
  const id = body.operationId;
  let hash;
  if (id !== undefined) {
    if (!isClientToken(id) || expected === undefined) {
      throw badRequest('A valid operationId and expectedRevision are required.');
    }
    hash = createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex');
    const receipt = db.prepare('SELECT * FROM node_mutations WHERE node_id = ? AND operation_id = ?').get(node.id, id);
    if (receipt) {
      if (receipt.request_hash !== hash) throw conflict('This operationId was already used for a different edit.');
      return { replayed: true, acknowledgedRevision: receipt.content_revision };
    }
  }
  if (expected !== undefined && expected !== node.content_revision) {
    throw conflict('This idea changed in another tab. Choose which edit to keep.', { code: 'NODE_REVISION_CONFLICT' });
  }
  return { id, hash };
}

function recordMutation(db, nodeId, mutation) {
  if (!mutation.id) return;
  const { content_revision: revision } = db.prepare('SELECT content_revision FROM nodes WHERE id = ?').get(nodeId);
  db.prepare('INSERT INTO node_mutations VALUES (?, ?, ?, ?, ?)').run(nodeId, mutation.id, mutation.hash, revision, new Date().toISOString());
  db.prepare(`DELETE FROM node_mutations WHERE node_id = ? AND operation_id IN
    (SELECT operation_id FROM node_mutations WHERE node_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET 128)`).run(nodeId, nodeId);
}

// A create stores the same kind of receipt, so a retry after a lost reply is
// recognized even when the idea has been edited or moved since. An undone
// deletion can bring back a whole branch: each of its ideas gets one.
function createdRevision(db, nodeId, operationId) {
  if (operationId === undefined) return null;
  if (!isClientToken(operationId)) throw badRequest('Invalid operationId.');
  return db.prepare('SELECT content_revision FROM node_mutations WHERE node_id = ? AND operation_id = ?')
    .get(nodeId, operationId)?.content_revision ?? null;
}

const recordCreation = (db, nodeId, id) => recordMutation(db, nodeId, { id, hash: 'create' });

module.exports = { checkMutation, recordMutation, createdRevision, recordCreation };
