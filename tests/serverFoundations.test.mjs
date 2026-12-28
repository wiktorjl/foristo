import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { HttpError, badRequest, conflict, httpError, notFound } from '../shared/errors.mjs';

const require = createRequire(import.meta.url);
const { immediateTransaction, readTransaction, withTransaction } = require('../server/transaction');
const { addColumnIfMissing, hasColumn, hasTable, replaceTriggers } = require('../server/schema');
const { createLimiter } = require('../server/limiter');
const { chosenId, generateId, isClientToken, isRecordId } = require('../server/ids');
const { handleErrors, sendError } = require('../server/routeErrors');

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  return db;
}

function response() {
  return {
    headersSent: false, statusCode: 200, body: undefined, destroyed: false,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    destroy() { this.destroyed = true; },
  };
}

test('request errors carry a status, a message and optional reply details', () => {
  const error = conflict('Changed elsewhere.', { code: 'CHANGED' });
  assert.ok(error instanceof HttpError && error instanceof Error);
  assert.deepEqual([error.status, error.message, error.code, error.name], [409, 'Changed elsewhere.', 'CHANGED', 'HttpError']);
  assert.equal(badRequest('x').status, 400);
  assert.equal(notFound('x').status, 404);
  assert.equal(httpError(503, 'x').status, 503);
});

test('transactions commit on return, roll back on throw and refuse asynchronous work', () => {
  const db = database();
  assert.equal(immediateTransaction(db, () => db.prepare("INSERT INTO items (name) VALUES ('kept')").run().changes), 1);
  assert.throws(() => immediateTransaction(db, () => {
    db.prepare("INSERT INTO items (name) VALUES ('discarded')").run();
    throw new Error('stop');
  }), /stop/);
  assert.throws(() => immediateTransaction(db, async () => {}), /must be synchronous/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(readTransaction(db, () => db.prepare('SELECT name FROM items').all().map((row) => row.name)), ['kept']);
});

test('nested transactions roll back only their own writes', () => {
  const db = database();
  immediateTransaction(db, () => {
    db.prepare("INSERT INTO items (name) VALUES ('outer')").run();
    assert.throws(() => withTransaction(db, () => {
      db.prepare("INSERT INTO items (name) VALUES ('inner')").run();
      throw new Error('inner failed');
    }));
  });
  assert.deepEqual(db.prepare('SELECT name FROM items').all().map((row) => row.name), ['outer']);
});

test('schema helpers change a database once and report what they did', () => {
  const db = database();
  assert.equal(hasTable(db, 'items'), true);
  assert.equal(hasTable(db, 'missing'), false);
  assert.equal(addColumnIfMissing(db, 'items', 'size', 'INTEGER NOT NULL DEFAULT 0'), true);
  assert.equal(addColumnIfMissing(db, 'items', 'size', 'INTEGER NOT NULL DEFAULT 0'), false);
  assert.equal(hasColumn(db, 'items', 'size'), true);
  const trigger = (value) => ({ name: 'items_named', sql: `CREATE TRIGGER items_named AFTER INSERT ON items BEGIN UPDATE items SET size = ${value} WHERE id = NEW.id; END` });
  replaceTriggers(db, [trigger(1)]);
  replaceTriggers(db, [trigger(2)]);
  db.prepare("INSERT INTO items (name) VALUES ('a')").run();
  assert.equal(db.prepare('SELECT size FROM items').get().size, 2);
});

test('generated ids have the prefix and the requested number of hex digits', () => {
  assert.match(generateId('node'), /^node_[a-f0-9]{16}$/);
  assert.match(generateId('asset', 32), /^asset_[a-f0-9]{32}$/);
  assert.notEqual(generateId('map'), generateId('map'));
});

test('a chosen id is kept when well formed and generated when missing', () => {
  assert.equal(chosenId('node_a-B9', 'node'), 'node_a-B9');
  assert.match(chosenId(undefined, 'node'), /^node_[a-f0-9]{16}$/);
  assert.match(chosenId('', 'note', { hexDigits: 20 }), /^note_[a-f0-9]{20}$/);
  for (const value of ['has space', 'a/b', 7, 'x'.repeat(129)]) {
    assert.throws(() => chosenId(value, 'node'), (error) => error.status === 400);
  }
  assert.throws(() => chosenId('x'.repeat(65), 'note', { maxLength: 64 }), (error) => error.status === 400);
});

test('record ids and client tokens use letters, digits, - and _ within their lengths', () => {
  assert.equal(isRecordId('a'), true);
  assert.equal(isRecordId('x'.repeat(128)), true);
  for (const value of ['', 'x'.repeat(129), 'a b', 'a.b', 5, null]) assert.equal(isRecordId(value), false, String(value));
  assert.equal(isRecordId('x'.repeat(64), 64), true);
  assert.equal(isRecordId('x'.repeat(65), 64), false);
  assert.equal(isClientToken('import-1'), true);
  assert.equal(isClientToken('9f1c2e3a-4b5d-4c6e-8f70-1a2b3c4d5e6f'), true);
  for (const value of ['short', 'x'.repeat(129), 'has space!', undefined]) assert.equal(isClientToken(value), false, String(value));
});

test('a limiter with a bounded queue refuses work beyond it', async () => {
  const busy = new Error('busy');
  const limit = createLimiter(1, { maxWaiting: 1, onFull: () => busy });
  const releases = [];
  const task = () => limit(() => new Promise((resolve) => releases.push(resolve)));
  const running = task();
  const waiting = task();
  await assert.rejects(task(), (error) => error === busy);
  while (releases.length < 1) await new Promise(setImmediate);
  releases.shift()('first');
  assert.equal(await running, 'first');
  while (releases.length < 1) await new Promise(setImmediate);
  releases.shift()('second');
  assert.equal(await waiting, 'second');
});

test('route errors reply with request errors as they are and hide unexpected ones', () => {
  const logged = [];
  const req = { requestId: 'request-1', logError: (error) => logged.push(error) };

  const conflictReply = response();
  sendError(req, conflictReply, conflict('Changed.', { code: 'NODE_REVISION_CONFLICT', node: { id: 'n' }, secret: 'not sent' }));
  assert.equal(conflictReply.statusCode, 409);
  assert.deepEqual(conflictReply.body, { error: 'Changed.', code: 'NODE_REVISION_CONFLICT', node: { id: 'n' }, requestId: 'request-1' });

  const failed = response();
  handleErrors('Failed to save.', () => { throw new Error('SQLITE_BUSY: private detail'); })(req, failed);
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(failed.body, { error: 'Failed to save.', requestId: 'request-1' });

  const unavailable = response();
  handleErrors({ status: 503, message: 'Unavailable.' }, () => { throw new Error('disk'); })(req, unavailable);
  assert.deepEqual([unavailable.statusCode, unavailable.body.error], [503, 'Unavailable.']);

  const started = Object.assign(response(), { headersSent: true });
  sendError(req, started, new Error('late'));
  assert.equal(started.destroyed, true);
  assert.equal(logged.length, 4);
});

test('a route can leave the request id out of its error replies', () => {
  const reply = response();
  sendError({ requestId: 'request-1' }, reply, badRequest('Invalid.'), { includeRequestId: false });
  assert.deepEqual(reply.body, { error: 'Invalid.' });
});
