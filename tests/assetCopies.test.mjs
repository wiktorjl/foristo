import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';

const require = createRequire(import.meta.url);

test('files are copied between two projects of one account', { timeout: 30000 }, async (t) => {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-asset-copies-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0',
    TURBO_BASE_PATH: '/apps/turbo/', TURBO_ASSETS_PER_MAP: '4', TURBO_ACCOUNT_STORAGE_BYTES: '100', TURBO_ASSET_GRACE_SECONDS: '60' });
  const server = await startApi();
  t.after(async () => { await server.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  const { db, origin } = server;
  const request = (method, path, body, token) => fetch(`${origin}/apps/turbo/api${path}`, { method, headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(Buffer.isBuffer(body) ? { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'notes.txt' } : { 'Content-Type': 'application/json' })
  }, ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }) });
  const api = async (...args) => {
    const response = await request(...args);
    assert.ok(response.ok, `${args[0]} ${args[1]}: ${response.status}`);
    return response.json();
  };
  const signup = async (username) => (await api('POST', '/auth/signup', { username, password: 'password123' })).token;
  const owner = await signup('copy-owner');
  const other = await signup('copy-other');
  const project = async (token = owner) => (await api('POST', '/maps', { title: 'Project' }, token)).map;
  const upload = async (map, text, token = owner) => (await api('POST', `/maps/${map.id}/assets`, Buffer.from(text), token)).asset;
  const copy = (target, source, assetIds, token = owner) => request('POST', `/maps/${target.id}/assets/copy`, { sourceMapId: source.id, assetIds }, token);
  const copied = async (...args) => { const response = await copy(...args); assert.equal(response.status, 200); return response.json(); };
  const files = async (map) => (await api('GET', `/maps/${map.id}/assets`, undefined, owner)).assets;
  const blobs = () => fs.readdirSync(join(temp, 'files')).filter((name) => name.endsWith('.blob')).length;
  const discard = async (...maps) => { for (const map of maps) await api('DELETE', `/maps/${map.id}`, undefined, owner); };

  await t.test('a copy has the same name, type and bytes, and outlives its original', async () => {
    const [source, target] = [await project(), await project()];
    const file = await upload(source, 'hello');
    const { assets, missing } = await copied(target, source, [file.id]);
    assert.deepEqual(missing, []);
    assert.notEqual(assets[file.id], file.id);
    const [stored] = await files(target);
    assert.deepEqual([stored.id, stored.name, stored.size, stored.media_type], [assets[file.id], file.name, file.size, file.media_type]);
    await discard(source);
    const download = await request('GET', `/maps/${target.id}/assets/${stored.id}`, undefined, owner);
    assert.equal(await download.text(), 'hello');
    await discard(target);
  });

  await t.test('repeating a request, also at the same time, finds the copy that is there', async () => {
    const [source, target] = [await project(), await project()];
    const file = await upload(source, 'once');
    const before = blobs();
    const answers = await Promise.all(Array.from({ length: 5 }, () => copied(target, source, [file.id])));
    answers.push(await copied(target, source, [file.id]));
    assert.equal(new Set(answers.map(({ assets }) => assets[file.id])).size, 1);
    assert.equal((await files(target)).length, 1);
    assert.equal(blobs(), before + 1, 'no file is left without a row');
    // Once the copy is deleted, pasting again makes a new one.
    await api('DELETE', `/maps/${target.id}/assets/${answers[0].assets[file.id]}`, undefined, owner);
    assert.notEqual((await copied(target, source, [file.id])).assets[file.id], answers[0].assets[file.id]);
    await discard(source, target);
  });

  await t.test('both projects must be the account\'s own', async () => {
    const [mine, theirs] = [await project(), await project(other)];
    const [my, their] = [await upload(mine, 'mine'), await upload(theirs, 'theirs', other)];
    const before = blobs();
    const source = await copy(mine, theirs, [their.id]);
    assert.equal(source.status, 404);
    assert.equal((await source.json()).code, 'SOURCE_NOT_FOUND');
    assert.equal((await copy(theirs, mine, [my.id])).status, 404);
    assert.equal((await copy(mine, mine, [my.id], null)).status, 401);
    // A file of another account named under a project of one's own is not found.
    assert.deepEqual(await copied(mine, await project(), [their.id]), { assets: {}, missing: [{ id: their.id }] });
    assert.equal(blobs(), before);
    await discard(mine);
  });

  await t.test('missing files are named and the others copied', async () => {
    const [source, target] = [await project(), await project()];
    const [kept, broken] = [await upload(source, 'kept'), await upload(source, 'broken')];
    fs.unlinkSync(require('../server/assetFiles').filePath(join(temp, 'files'), broken.id));
    const unknown = `asset_${'0'.repeat(32)}`;
    const { assets, missing } = await copied(target, source, [broken.id, kept.id, unknown]);
    assert.deepEqual(Object.keys(assets), [kept.id]);
    assert.deepEqual(missing.sort((a, b) => a.id < b.id ? -1 : 1), [{ id: unknown }, { id: broken.id, name: 'notes.txt' }].sort((a, b) => a.id < b.id ? -1 : 1));
    assert.equal((await files(target)).length, 1);
    await discard(source, target);
  });

  await t.test('a copy that would exceed a limit copies nothing', async () => {
    const [source, target] = [await project(), await project()];
    const three = [await upload(source, 'a'), await upload(source, 'b'), await upload(source, 'c')].map(({ id }) => id);
    await upload(target, 'd');
    await upload(target, 'e');
    const full = await copy(target, source, three);
    assert.equal(full.status, 409);
    assert.match((await full.json()).error, /4-file limit/);
    assert.equal((await files(target)).length, 2);
    await discard(source, target);

    const [large, next] = [await project(), await project()];
    const big = await upload(large, 'x'.repeat(60));
    const before = blobs();
    const quota = await copy(next, large, [big.id]);
    assert.ok([409, 413, 507].includes(quota.status), String(quota.status));
    assert.deepEqual(await files(next), []);
    assert.equal(blobs(), before);
    await discard(large, next);
  });

  await t.test('a failure while copying leaves no files behind', async () => {
    const [source, target] = [await project(), await project()];
    const ids = [(await upload(source, 'a')).id, (await upload(source, 'b')).id];
    const before = blobs();
    db.exec(`CREATE TRIGGER fail_copy BEFORE INSERT ON asset_upload_receipts BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
    try { assert.equal((await copy(target, source, ids)).status, 503); } finally { db.exec('DROP TRIGGER fail_copy'); }
    assert.equal(blobs(), before);
    assert.deepEqual(await files(target), []);
    assert.equal(Object.keys((await copied(target, source, ids)).assets).length, 2, 'and the next try succeeds');
    await discard(source, target);
  });

  await t.test('a copy that no idea uses is reclaimed after the grace period, unless it is pasted again', async () => {
    const [source, target] = [await project(), await project()];
    const file = await upload(source, 'unused');
    const { assets } = await copied(target, source, [file.id]);
    const age = () => db.prepare('UPDATE assets SET created_at = ? WHERE map_id = ?').run(new Date(Date.now() - 120_000).toISOString(), target.id);
    age();
    assert.deepEqual((await copied(target, source, [file.id])).assets, assets);
    assert.equal((await api('POST', `/maps/${target.id}/assets/reclaim`, {}, owner)).reclaimed, 0);
    age();
    assert.equal((await api('POST', `/maps/${target.id}/assets/reclaim`, {}, owner)).reclaimed, 1);
    await discard(source, target);
  });

  await t.test('invalid requests are refused', async () => {
    const [source, target] = [await project(), await project()];
    const id = `asset_${'0'.repeat(32)}`;
    for (const assetIds of [undefined, [], 'x', [id, id], ['../x'], [1], [null]]) assert.equal((await copy(target, source, assetIds)).status, 400);
    assert.equal((await copy(target, { id: ['x'] }, [id])).status, 400);
    assert.equal((await copy(target, source, Array.from({ length: 5 }, (_, index) => `asset_${String(index).repeat(32)}`))).status, 409);
    await discard(source, target);
  });
});
