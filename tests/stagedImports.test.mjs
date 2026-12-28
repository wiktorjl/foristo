import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync, writeFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { startApi } from './helpers/apiServer.mjs';
const require = createRequire(import.meta.url);
const sleep = (ms = 10) => new Promise((done) => setTimeout(done, ms));
const outline = (count, marker = 'HiddenMarker') => Buffer.from(`<opml version="2.0"><head><title>${marker}</title></head><body><outline text="${marker}">${Array.from({ length: count - 1 }, (_, i) => `<outline text="${marker} ${i}"/>`).join('')}</outline></body></opml>`);

async function until(predicate, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const result = predicate(); if (result) return result; await sleep(); }
  throw new Error('Expected import progress was not observed.');
}

test('staged imports publish atomically while ordinary reads and writes remain responsive', { timeout: 60000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-staged-import-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'db.sqlite'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', TURBO_HISTORY_RETENTION_DAYS: '0' });
  const server = await startApi();
  const { db } = server;
  const { createDatabase } = require('../server/db');
  const assets = require('../server/assets');
  const history = require('../server/history');
  const store = assets.createStore(db);
  const workers = new Set();
  t.after(async () => { for (const worker of workers) await worker.terminate(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const base = `${server.origin}/api`;
  const api = async (path, { token, method = 'GET', body, status = 200 } = {}) => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const owner = await api('/auth/signup', { method: 'POST', body: { username: 'importer', password: 'test-password' }, status: 201 });
  const editor = await api('/auth/signup', { method: 'POST', body: { username: 'editor', password: 'test-password' }, status: 201 });
  const { map: existing } = await api('/maps', { token: editor.token, method: 'POST', body: { title: 'Existing project' }, status: 201 });
  const importFile = (bytes, id, signal) => fetch(`${base}/maps/import`, { method: 'POST', signal,
    headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'text/x-opml', 'X-Import-Id': id }, body: bytes });
  const activeStage = () => db.prepare('SELECT * FROM staged_imports').get();
  const completed = (id) => db.prepare('SELECT * FROM project_imports WHERE user_id=? AND import_id=?').get(owner.user.id, id);
  const runWorker = (data) => {
    const worker = new Worker(resolve('server/transferWorker.js'), { workerData: { database: process.env.TURBO_DB_PATH, config: store.config, ...data } });
    workers.add(worker);
    let response;
    worker.on('message', (message) => { if (!message.progress) response = message; });
    return { worker, done: once(worker, 'exit').then(() => { workers.delete(worker); return response; }) };
  };

  await t.test('10,000-row import hides every partial view and yields to concurrent HTTP reads and writes', async () => {
    const before = await api('/maps', { token: owner.token });
    const bytes = outline(10000);
    const id = randomUUID();
    const started = performance.now();
    let finished = false;
    const imported = importFile(bytes, id).then(async (response) => {
      const graph = await response.json(); assert.equal(response.status, 201, JSON.stringify(graph)); return graph;
    }).finally(() => { finished = true; });
    const stage = await until(activeStage);
    const hidden = await api('/maps', { token: owner.token });
    assert.deepEqual(hidden, before);
    assert.equal((await api('/maps?view=metadata', { token: owner.token })).maps.length, before.maps.length);
    assert.equal((await api('/search?q=HiddenMarker', { token: owner.token })).nodes.length, 0);
    for (const path of [`/maps/${stage.map_id}`, `/maps/${stage.map_id}/branches?parentIds=[]`, `/maps/${stage.map_id}/versions`, `/maps/${stage.map_id}/export`]) {
      await api(path, { token: owner.token, status: 404 });
    }
    assert.equal(completed(id), undefined, 'the completed receipt is published with the whole project');
    const latencies = { read: [], write: [] };
    let edit = 0;
    while (!finished) {
      const readStart = performance.now();
      await api(`/maps/${existing.id}`, { token: editor.token });
      latencies.read.push(performance.now() - readStart);
      const writeStart = performance.now();
      await api(`/maps/${existing.id}/nodes/${existing.root_node_id}`, { token: editor.token, method: 'PUT', body: { description: `Edit ${++edit}` } });
      latencies.write.push(performance.now() - writeStart);
      await sleep(15);
    }
    const graph = await imported;
    assert.equal(graph.nodes.length, 10000);
    assert.equal(graph.edges.length, 9999);
    assert.equal(graph.map.version, 1);
    assert.equal(Object.hasOwn(graph.map, 'import_state'), false);
    assert.equal(activeStage(), undefined);
    assert.equal(db.prepare('SELECT content_fingerprint FROM maps WHERE id=?').get(graph.map.id).content_fingerprint, history.recomputeFingerprint(db, graph.map.id));
    assert.ok(latencies.read.length >= 5 && latencies.write.length >= 5, 'ordinary traffic runs during import');
    // Wide enough for concurrent CI suites, below the measured 2.7 s monolithic
    // write transaction. Both request classes must remain independently bounded.
    for (const [kind, values] of Object.entries(latencies)) assert.ok(Math.max(...values) < 1000, `${kind} request blocked for ${Math.max(...values)}ms`);
    t.diagnostic(JSON.stringify({ ideas: 10000, importMs: Math.round(performance.now() - started), reads: latencies.read.length,
      maxReadMs: Math.round(Math.max(...latencies.read)), maxWriteMs: Math.round(Math.max(...latencies.write)) }));
    const replay = await importFile(bytes, id);
    assert.equal(replay.status, 201);
    assert.equal((await replay.json()).map.id, graph.map.id);
    assert.equal((await importFile(outline(1), id)).status, 409);
  });

  await t.test('disconnect removes committed batches and permits the same authenticated import id to retry', async () => {
    const bytes = outline(2000, 'Cancelled');
    const id = randomUUID();
    const controller = new AbortController();
    const response = importFile(bytes, id, controller.signal).catch((error) => error);
    const stage = await until(activeStage);
    await until(() => db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE map_id=?').get(stage.map_id).count > 0);
    controller.abort();
    assert.equal((await response).name, 'AbortError');
    await until(() => !activeStage());
    assert.equal(db.prepare('SELECT 1 FROM maps WHERE id=?').get(stage.map_id), undefined);
    assert.equal(completed(id), undefined);
    // Wait for the cancelled job's admission slot to be released as well.
    let retried;
    for (let attempt = 0; attempt < 20; attempt++) {
      retried = await importFile(bytes, id);
      if (retried.status !== 429) break;
      await retried.text(); await sleep(20);
    }
    assert.equal(retried.status, 201, await retried.clone().text());
    assert.equal((await retried.json()).nodes.length, 2000);
  });

  await t.test('terminated worker cleanup releases reserved files and never deletes a published receipt', async () => {
    const source = [...require('../server/opml').encode({ map: { title: 'Crash assets', description: '', root_node_id: 'root', tour_stops: '[]' },
      nodes: Array.from({ length: 1000 }, (_, i) => ({ id: i ? `n${i}` : 'root', label: `Crash ${i}`, description: '', asset_ids: ['old-file'], images: [], attachment_labels: {} })), edges: [] },
    [{ id: 'old-file', name: 'proof.txt', size: 5 }], () => Buffer.from('proof'))].join('');
    const id = randomUUID();
    const token = randomUUID();
    const before = readdirSync(store.config.directory).sort();
    const job = runWorker({ type: 'import', userId: owner.user.id, bytes: Buffer.from(source), importId: id, token, reportProgress: true });
    await until(() => activeStage() && db.prepare('SELECT 1 FROM assets WHERE map_id=?').get(activeStage().map_id));
    const stage = activeStage();
    await job.worker.terminate(); await job.done;
    assert.ok(activeStage(), 'thread termination leaves a recoverable reservation');
    // A filename can be durable before its asset row. Even an old mtime must
    // not let ordinary orphan maintenance race an active import's reservation.
    const reservedId = assets.generatedId();
    const reservedPath = assets.filePath(store.config.directory, reservedId);
    db.prepare('INSERT INTO staged_import_files VALUES(?,?)').run(stage.map_id, reservedId);
    writeFileSync(reservedPath, 'reserved');
    utimesSync(reservedPath, 0, 0);
    store.maintenance();
    assert.ok(existsSync(reservedPath));
    // A backup restored elsewhere is an abandoned copy even while the source
    // process remains alive. Its cleanup must not touch the source reservation.
    const backup = require('../server/backups').createBackup(db, { directory: join(temp, 'snapshots'), uploadsDirectory: store.config.directory });
    const restored = createDatabase(join(backup.directory, 'turbo.db'), { env: { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(backup.directory, 'uploads') }, release: {} });
    assert.equal(restored.prepare('SELECT 1 FROM staged_imports').get(), undefined);
    assert.equal(restored.prepare('SELECT 1 FROM maps WHERE id=?').get(stage.map_id), undefined);
    assets.createStore(restored, { ...store.config, directory: join(backup.directory, 'uploads') }).drain();
    restored.close();
    assert.equal(activeStage().token, token, 'restoring a backup does not steal the source database reservation');
    await require('../server/transferJobs').cleanupTransfer({ database: process.env.TURBO_DB_PATH, config: store.config, token });
    assert.equal(activeStage(), undefined);
    assert.equal(db.prepare('SELECT 1 FROM maps WHERE id=?').get(stage.map_id), undefined);
    assert.deepEqual(readdirSync(store.config.directory).sort(), before);
    const response = await importFile(Buffer.from(source), id);
    assert.equal(response.status, 201);
    const published = await response.json();
    await require('../server/transferJobs').cleanupTransfer({ database: process.env.TURBO_DB_PATH, config: store.config, token });
    assert.equal(completed(id).map_id, published.map.id);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE map_id=?').get(published.map.id).count, 1000);
  });

  await t.test('startup discards a process-crashed stage, then a retry creates exactly one complete project', async () => {
    const id = randomUUID();
    const token = randomUUID();
    const bytes = outline(2000, 'Restarted');
    const script = `const { DatabaseSync } = require('node:sqlite'); const assets = require('./server/assets');
      const db = new DatabaseSync(process.env.TURBO_DB_PATH); db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000');
      const staged = require('./server/stagedImports');
      let input=[]; process.stdin.on('data', b=>input.push(b)); process.stdin.on('end', async()=>{
        try { await staged.importStaged(db, assets.createStore(db), {bytes:Buffer.concat(input),userId:${JSON.stringify(owner.user.id)},importId:${JSON.stringify(id)},token:${JSON.stringify(token)}});
        } catch(e) { console.error(e.message); process.exitCode=1; } finally { db.close(); }
      });`;
    const child = spawn(process.execPath, ['-e', script], { cwd: process.cwd(), env: process.env, stdio: ['pipe', 'ignore', 'pipe'] });
    let errors = ''; child.stderr.on('data', (bytes) => { errors += bytes; });
    child.stdin.end(bytes);
    const stage = await until(activeStage);
    await until(() => db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE map_id=?').get(stage.map_id).count >= 100);
    const exit = once(child, 'exit'); child.kill('SIGKILL'); await exit;
    assert.doesNotMatch(errors, /Error:|SQLITE_/, 'the child reached committed batches before being killed');
    assert.ok(activeStage());
    const restarted = createDatabase(process.env.TURBO_DB_PATH, { env: process.env, release: {} });
    restarted.close(); store.drain();
    assert.equal(activeStage(), undefined);
    assert.equal(completed(id), undefined);
    assert.equal(db.prepare('SELECT 1 FROM maps WHERE id=?').get(stage.map_id), undefined);
    const response = await importFile(bytes, id); assert.equal(response.status, 201);
    const graph = await response.json();
    assert.equal(graph.nodes.length, 2000);
    assert.equal(completed(id).map_id, graph.map.id);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM maps WHERE title='Restarted'").get().count, 1);
  });
});
