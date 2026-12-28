import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startTransferApi } from './helpers/transferApi.mjs';
import { brand } from '../shared/branding.mjs';
const require = createRequire(import.meta.url);
const outline = '<opml version="2.0"><head/><body><outline text="Small"/></body></opml>';

test('a transfer right after another waits for its last bytes, and is refused while it runs', async () => {
  const { admitTransfer } = require('../server/transferJobs');
  const attempt = () => {
    const res = Object.assign(new EventEmitter(), { setHeader() {}, json() {} });
    const result = { res, admitted: false, status: null };
    res.status = (status) => { result.status = status; return res; };
    result.done = admitTransfer({ user: { id: 'handover' } }, res, () => { result.admitted = true; });
    return result;
  };
  const first = attempt();
  assert.equal(first.admitted, true);
  const next = attempt();
  assert.equal(next.admitted, false);
  first.res.emit('finish');
  await next.done;
  assert.deepEqual([next.admitted, next.status], [true, null]);
  const refused = attempt();
  await refused.done;
  assert.deepEqual([refused.admitted, refused.status], [false, 429]);
  next.res.emit('finish');
});

test('transfers of any size, with stalled neighbours', { timeout: 240000 }, async (t) => {
  const server = await startTransferApi(t);
  const files = require('../server/transferFiles');
  const temporary = () => readdirSync(server.files).filter((name) => name.startsWith('transfer_'));
  // Starts an import whose body never finishes arriving.
  const hold = (account) => {
    const { hostname, port } = new URL(server.origin);
    const upload = request({ hostname, port, path: '/api/maps/import', method: 'POST',
      headers: { Authorization: `Bearer ${account.token}`, 'X-Import-Id': randomUUID(), 'Content-Length': 1000 } });
    upload.on('error', () => {});
    upload.write('<opml');
    return upload;
  };

  await t.test('stalled uploads from other accounts block neither imports nor exports', async () => {
    const held = [];
    for (const name of ['slow1', 'slow2', 'slow3']) held.push(hold(await server.account(name)));
    const owner = await server.account('quick');
    while (temporary().length < 3) await new Promise((done) => setTimeout(done, 10));
    const { map } = await owner.importFile(outline);
    assert.match((await owner.exportProject(map.id)).text, /text="Small"/);
    held.forEach((upload) => upload.destroy());
    while (temporary().length) await new Promise((done) => setTimeout(done, 10));
  });

  await t.test('an upload that stops arriving is ended with the reason', async () => {
    const target = files.temporaryFile(server.files);
    const local = createServer(async (req, res) => {
      const error = await files.receive(req, target, { limit: 1000, tooLarge: () => new Error('large'), idleMs: 100 }).then(() => null, (reason) => reason);
      files.remove(target);
      res.setHeader('Connection', 'close');
      res.writeHead(error?.status ?? 200).end(error?.message);
    });
    await new Promise((done) => local.listen(0, '127.0.0.1', done));
    try {
      const response = await new Promise((resolve, reject) => {
        const upload = request({ port: local.address().port, host: '127.0.0.1', method: 'POST', headers: { 'Content-Length': 1000 } }, resolve);
        upload.once('error', reject);
        upload.write('part');
      });
      assert.equal(response.statusCode, 408);
      assert.match(Buffer.concat(await response.toArray()).toString(), /^The upload stopped arriving, so nothing was imported\./);
    } finally { await new Promise((done) => local.close(done)); }
  });

  await t.test('a body over the limit is refused although its size was not declared', async () => {
    const target = files.temporaryFile(server.files);
    const local = createServer(async (req, res) => {
      const error = await files.receive(req, target, { limit: 200_000, tooLarge: () => Object.assign(new Error('large'), { status: 413 }), idleMs: 5000 }).then(() => null, (reason) => reason);
      files.remove(target);
      res.writeHead(error?.status ?? 200).end(error?.message);
    });
    await new Promise((done) => local.listen(0, '127.0.0.1', done));
    try {
      const body = (async function* pieces() { for (let i = 0; i < 100; i++) yield Buffer.alloc(100_000); }());
      const response = await fetch(`http://127.0.0.1:${local.address().port}`, { method: 'POST', body, duplex: 'half' });
      assert.equal(response.status, 413);
      assert.deepEqual(temporary(), []);
    } finally { local.closeAllConnections(); await new Promise((done) => local.close(done)); }
  });

  await t.test('a job without progress is stopped and says so, not that someone cancelled it', async () => {
    const { runTransfer } = require('../server/transferJobs');
    const owner = await server.account('stalled');
    const map = await owner.project('Stalled');
    const projects = () => server.db.prepare('SELECT id, import_state FROM maps WHERE user_id = ? ORDER BY id').all(owner.user.id);
    const before = projects();
    // Keeps the import waiting for the database until after it was told to stop.
    // It cannot stop inside SQLite, which would wait ten seconds for the lock.
    server.db.exec('BEGIN IMMEDIATE');
    const unlocked = new Promise((resolve) => setTimeout(() => { server.db.exec('ROLLBACK'); resolve(); }, 1000));
    try {
      const job = { database: process.env.TURBO_DB_PATH, config: require('../server/assets').configuration(), userId: owner.user.id };
      await assert.rejects(runTransfer({ ...job, type: 'import', importId: randomUUID(), token: randomUUID(), bytes: Buffer.from(outline) }, {}, { stalledMs: 500 }),
        { status: 503, message: `The import stopped because it made no progress for 1 seconds. Nothing was imported. The ${brand.name} server may be overloaded or its disk may be slow. Try again later.` });
    } finally { await unlocked; }
    assert.deepEqual(projects(), before);
    assert.match((await owner.exportProject(map.id)).text, /Stalled/);
  });

  await t.test('files a stopped server left behind are removed, current ones are not', () => {
    const old = files.temporaryFile(server.files);
    const current = files.temporaryFile(server.files);
    for (const file of [old, current, join(server.files, 'transfer_notes.tmp')]) writeFileSync(file, 'x');
    utimesSync(old, 0, 0);
    files.removeAbandoned(server.files);
    assert.deepEqual(temporary().sort(), [current.split('/').at(-1), 'transfer_notes.tmp'].sort());
    files.remove(current);
  });

  await t.test('too little disk space is said before anything is written', () => {
    assert.throws(() => files.assertSpace(server.files, Number.MAX_SAFE_INTEGER), { status: 507, message: /does not have enough free disk space/ });
  });
});
