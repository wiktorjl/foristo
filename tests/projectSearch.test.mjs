import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';

const directory = mkdtempSync(join(tmpdir(), 'project-search-'));
let api, mine, theirs, work, trip, secret;
async function request(method, path, body, token = mine) {
  const response = await fetch(`${api.origin}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function send(...args) {
  const { status, body } = await request(...args);
  assert.ok(status < 300, `${args[0]} ${args[1]}: ${status} ${JSON.stringify(body)}`);
  return body;
}
const search = (body, token) => send('POST', '/search/projects', body, token);
const labels = async (body, token) => (await search(body, token)).matches.map((node) => node.label);
async function project(title, token) {
  const { map } = await send('POST', '/maps', { title }, token);
  const add = async (label, fields = {}, parentNodeId = map.root_node_id) => {
    const { node } = await send('POST', `/maps/${map.id}/nodes`, { parentNodeId, label }, token);
    if (Object.keys(fields).length) await send('PUT', `/maps/${map.id}/nodes/${node.id}`, fields, token);
    return node.id;
  };
  return { id: map.id, root: map.root_node_id, add };
}
before(async () => {
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'test.db'), TURBO_ASSET_DIR: join(directory, 'assets'), TURBO_SEED_DEMO: '0', NODE_ENV: 'test' });
  api = await startApi();
  mine = (await send('POST', '/auth/signup', { username: 'searcher', password: 'searcher-password' }, null)).token;
  theirs = (await send('POST', '/auth/signup', { username: 'stranger', password: 'stranger-password' }, null)).token;
  work = await project('Work', mine);
  trip = await project('Trip', mine);
  secret = await project('Secret', theirs);
  const launch = await work.add('Launch');
  await work.add('Budget review', { description: `${'😀'.repeat(200)} The launch budget is 100% done.`,
    task: { status: 'todo', priority: 'high', due_date: '2026-02-10', assignee: 'Zoë' } }, launch);
  await trip.add('Budget', { is_starred: 1, task: { status: 'done' } });
  await trip.add('Łódź', { description: 'Stay near the KIOSK.' });
  await secret.add('Budget for launch', { is_starred: 1, description: 'Private kiosk', task: { status: 'todo', due_date: '2026-02-10', assignee: 'Zoë' } });
});
after(async () => { await api?.close(); rmSync(directory, { recursive: true, force: true }); });

test('words are found in every project of the account, with where each idea is', async () => {
  const found = await search({ words: ['budget'] });
  assert.deepEqual([found.match, found.total, found.projectCount], ['all', 2, 2]);
  assert.deepEqual(found.projects.map(({ title, count }) => [title, count]).sort(), [['Trip', 1], ['Work', 1]]);
  const both = await search({ words: ['launch', 'budget'] });
  assert.deepEqual(both.matches.map(({ label, map_id, map_title, path }) => [label, map_id, map_title, path]), [['Budget review', work.id, 'Work', ['Work', 'Launch']]]);
  assert.match(both.matches[0].snippet, /launch budget is 100% done/);
  assert.ok(both.matches[0].snippet.isWellFormed());
  const some = await search({ words: ['budget', 'unicorn'] });
  assert.deepEqual([some.match, some.total], ['any', 2]);
  assert.deepEqual(await labels({ words: ['łódź'] }), ['Łódź']);
  assert.deepEqual(await labels({ words: ['kiosk'] }), ['Łódź'], 'Letter case does not matter');
  assert.deepEqual(await labels({ words: ['0%'] }), ['Budget review'], 'Wildcards are literal');
  assert.equal((await search({ words: ['b_dget'] })).total, 0);
});

test('filters work across projects, with or without words', async () => {
  assert.deepEqual(await labels({ filters: { taskStatus: ['todo', 'blocked'] } }), ['Budget review']);
  assert.deepEqual((await labels({ filters: { hasTask: true } })).sort(), ['Budget', 'Budget review']);
  assert.deepEqual(await labels({ filters: { hasTask: true, hasDueDate: false } }), ['Budget']);
  assert.deepEqual(await labels({ filters: { dueAfter: '2026-02-10', dueBefore: '2026-02-11' } }), ['Budget review']);
  assert.deepEqual(await labels({ filters: { dueBefore: '2026-02-10' } }), []);
  assert.deepEqual(await labels({ filters: { assignee: 'ZOË' } }), ['Budget review']);
  assert.deepEqual(await labels({ words: ['budget'], filters: { starred: true } }), ['Budget']);
  assert.deepEqual((await labels({ filters: { hasNote: true, updatedAfter: '2020-01-01' } })).filter((label) => /Budget|Łódź/.test(label)).sort(), ['Budget review', 'Łódź']);
  assert.deepEqual(await labels({ filters: { updatedBefore: '2020-01-01' } }), []);
});

test('results come in pages that join up', async () => {
  const all = await search({ filters: { hasTask: true } });
  const pages = [await search({ filters: { hasTask: true }, limit: 1 }), await search({ filters: { hasTask: true }, limit: 1, offset: 1 })];
  assert.deepEqual(pages.flatMap(({ matches }) => matches.map(({ id }) => id)), all.matches.map(({ id }) => id));
  assert.ok(pages.every(({ total }) => total === 2));
});

test('nothing of another account can be found, read or changed', async () => {
  for (const body of [{ words: ['budget'] }, { words: ['private'] }, { filters: { starred: true } }, { filters: { hasTask: true } }, {}]) {
    const found = await search({ ...body, limit: 50 });
    assert.ok(found.matches.every((node) => node.map_id !== secret.id) && found.projects.every(({ id }) => id !== secret.id), JSON.stringify(body));
    const other = await search({ ...body, limit: 50 }, theirs);
    assert.ok(other.matches.every((node) => ![work.id, trip.id].includes(node.map_id)));
  }
  assert.deepEqual(await labels({ words: ['private'] }, theirs), ['Budget for launch']);
  // An account named in the request changes nothing: only the session counts.
  assert.equal((await search({ words: ['private'], userId: 'stranger', mapId: secret.id })).total, 0);
  assert.ok((await send('GET', '/maps?view=metadata')).maps.every(({ id }) => id !== secret.id));
  assert.equal((await request('GET', `/maps/${secret.id}`)).status, 404);
  const change = { changesetId: 'changeset-foreign', createNodes: [{ id: 'node_foreign', label: 'Intruder' }], updateNodes: [], deleteNodeIds: [], deleteEdgeIds: [],
    putEdges: [{ id: 'edge_foreign', source_node_id: secret.root, target_node_id: 'node_foreign', kind: 'hierarchy', sort_order: 0 }] };
  assert.equal((await request('POST', `/maps/${secret.id}/changes`, change)).status, 404);
  assert.equal(api.db.prepare("SELECT COUNT(*) AS count FROM nodes WHERE id = 'node_foreign'").get().count, 0);
  assert.equal((await request('POST', '/search/projects', { words: ['budget'] }, null)).status, 401);
});

test('unsupported searches are refused', async () => {
  for (const body of [{ words: 'budget' }, { words: [''] }, { words: Array(25).fill('a') }, { filters: [] }, { filters: { constructor: true } }, { filters: { starred: 'yes' } },
    { filters: { taskStatus: ['open'] } }, { filters: { dueBefore: 'tomorrow' } }, { limit: 0 }, { limit: 51 }, { offset: -1 }]) {
    assert.equal((await request('POST', '/search/projects', body)).status, 400, JSON.stringify(body));
  }
});
