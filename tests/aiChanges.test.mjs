import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';
import { applyOperations, changedSince, compileChanges, compileMoves, createWorkingCopy, editText, invertChanges, mergeSavedChanges, settled, startState, summarizeChanges } from '../src/ai/changeSet.mjs';
import { placeIdeas } from '../src/ai/placement.mjs';
import { isFullyRead } from '../src/ai/reads.mjs';
import { createWorkspaceModel } from '../src/ai/workspaceModel.mjs';
import { createToolRegistry } from '../src/ai/toolRegistry.mjs';
import { readTools } from '../src/ai/tools/readTools.mjs';
import { CHANGE_LIMIT, writeTools } from '../src/ai/tools/writeTools.mjs';
import { canvasTools, overlappingPairs } from '../src/ai/tools/canvasTools.mjs';
import { LAYOUT_MODES } from '../src/utils/layoutModes.mjs';
import { nodeBounds } from '../src/utils/viewport.mjs';
import { getNodeDimensions } from '../src/utils/edgeRouter.js';
import { validateHierarchy } from '../shared/hierarchy.mjs';
import { randomId } from '../src/utils/randomId.mjs';

const directory = mkdtempSync(join(tmpdir(), 'ai-changes-'));
let api;
let token;
before(async () => {
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'test.db'), TURBO_ASSET_DIR: join(directory, 'assets'), TURBO_SEED_DEMO: '0', NODE_ENV: 'test' });
  api = await startApi();
  token = (await send('POST', '/auth/signup', { username: 'changer', password: 'changer-password' })).token;
});
after(async () => { await api?.close(); rmSync(directory, { recursive: true, force: true }); });

async function request(method, path, body, as = token) {
  const response = await fetch(`${api.origin}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(as && { Authorization: `Bearer ${as}` }) },
    body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function send(...args) {
  const { status, body } = await request(...args);
  assert.ok(status < 300, `${args[0]} ${args[1]}: ${status} ${JSON.stringify(body)}`);
  return body;
}
const open = (mapId) => send('GET', `/maps/${mapId}`);
async function newProject() {
  const { map } = await send('POST', '/maps', { title: 'Project' });
  return open(map.id);
}
const post = (mapId, changes, graph, extra = {}) => request('POST', `/maps/${mapId}/changes`, { changesetId: randomId(), summary: 'Test', ...changes,
  updateNodes: changes.updateNodes.map((item) => ({ expectedRevision: graph.nodes.find((node) => node.id === item.id)?.content_revision, ...item })), ...extra });

const content = (graph) => ({
  nodes: Object.fromEntries(graph.nodes.map(({ id, label, description, color, emphasis, icon, is_starred, task, style, groups, width, height, x, y, created_at }) =>
    [id, { label, description, color, emphasis, icon, is_starred, task: task ?? null, style, groups, width, height, x, y, created_at }]).sort(([a], [b]) => a < b ? -1 : 1)),
  edges: graph.edges.map(({ id, source_node_id, target_node_id, kind, label, sort_order }) => JSON.stringify([id, source_node_id, target_node_id, kind, label || '', sort_order ?? null])).sort(),
});

let ids = 0;
const nextId = (prefix) => `${prefix}_t${++ids}`;
const at = '2026-01-01T00:00:00.000Z';
const create = (parentId, label, extra = {}) => ({ type: 'create', id: nextId('node'), edgeId: nextId('edge'), parentId, fields: { label, description: '' }, at, ...extra });

test('random changes give the server, this tab and undo the same project', async () => {
  let seed = 7;
  const random = (count) => (seed = seed * 48271 % 2147483647) % count;
  let graph = await newProject();
  const { map } = graph;
  let steps = 0;
  for (let round = 0; round < 40; round++) {
    let state = startState(graph);
    const wanted = 1 + random(12);
    for (let tries = 0; tries < wanted * 3; tries++) {
      const nodes = [...state.nodes.values()];
      const pick = () => nodes[random(nodes.length)];
      const links = state.edges.filter((edge) => edge.kind === 'cross_link');
      const node = pick();
      const operation = [
        () => create(node.id, `Idea ${steps}`, { index: random(2) ? random(4) : undefined }),
        () => create(node.id, `Idea ${steps}`),
        () => ({ type: 'move', id: node.id, edgeId: nextId('edge'), parentId: pick().id, index: random(2) ? random(4) : undefined, at }),
        () => ({ type: 'move', id: node.id, edgeId: nextId('edge'), parentId: pick().id, at }),
        () => ({ type: 'update', id: node.id, patch: { label: `Renamed ${steps}`, color: 'rose' }, base: node }),
        () => ({ type: 'update', id: node.id, patch: { task: random(2) ? { status: 'todo', priority: null, due_date: null, assignee: null } : null }, base: node }),
        () => ({ type: 'edit', id: node.id, append: `Line ${steps}` }),
        () => ({ type: 'link', id: nextId('edge'), sourceId: node.id, targetId: pick().id, label: 'why', at }),
        () => links.length ? { type: 'unlink', id: links[random(links.length)].id } : create(node.id, 'Other'),
        () => ({ type: 'update', id: node.id, patch: { style: random(3) ? { shape: 'pill', line_width: random(5) + 1 } : {}, width: random(400) }, base: node }),
        () => ({ type: 'arrange', layout: LAYOUT_MODES[random(LAYOUT_MODES.length)].id, ...(random(2) ? { ids: [node.id] } : { collapsed: random(2) ? [pick().id] : [] }) }),
        () => ({ type: 'align', ids: [...new Set([node.id, pick().id, pick().id])], how: ['left', 'middle', 'vertical'][random(3)] }),
        () => ({ type: 'place', alone: !random(2), items: [{ id: node.id, x: random(4000), y: random(4000) }, { id: pick().id, dx: 40, dy: -30 }] }),
      ][random(13)]();
      if (operation.type === 'link' && operation.sourceId === operation.targetId) continue;
      try { state = applyOperations(state, [operation]); steps++; }
      catch (error) { assert.equal(error.code, 'CONFLICT', error.stack); }
    }
    state = settled(state);
    const changes = compileChanges(graph, state);
    const inverse = invertChanges(graph, changes);
    const moves = compileMoves(graph, state);
    const place = (positions) => send('PUT', `/maps/${map.id}/nodes-batch`, { nodes: positions });
    const shift = (rows, positions) => { const at = new Map(positions.map((item) => [item.id, item])); return { ...rows, nodes: rows.nodes.map((node) => ({ ...node, ...at.get(node.id) })) }; };
    const { status, body } = await post(map.id, changes, graph);
    assert.equal(status, 200, JSON.stringify(body));
    await place(moves.after);
    const saved = await open(map.id);
    validateHierarchy(saved.nodes, saved.edges, map.root_node_id);
    const planned = { nodes: [...state.nodes.values()], edges: state.edges };
    assert.deepEqual(content(saved), content(planned), `Round ${round}: the server stored what was previewed`);
    assert.deepEqual(content(shift(mergeSavedChanges(graph, changes, body, (node, now) => now ? { ...node, x: now.x, y: now.y } : node), moves.after)), content(saved), `Round ${round}: this tab shows what the server stored`);
    if (random(2)) { graph = saved; continue; }
    const undone = await post(map.id, inverse, saved, { reuseVersion: true });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    await place(moves.before);
    const back = await open(map.id);
    assert.deepEqual(content(back), content(graph), `Round ${round}: undo restores the project`);
    assert.deepEqual(content(shift(mergeSavedChanges(saved, inverse, undone.body), moves.before)), content(back));
    const redone = await post(map.id, invertChanges(saved, inverse), back, { reuseVersion: true });
    assert.equal(redone.status, 200, JSON.stringify(redone.body));
    await place(moves.after);
    graph = await open(map.id);
    assert.deepEqual(content(graph), content(saved), `Round ${round}: redo brings it back`);
  }
  assert.ok(steps > 200 && graph.nodes.length > 20);
});

test('a set of changes is one version, all or nothing, and safe to send twice', async () => {
  const graph = await newProject();
  const { map } = graph;
  const root = map.root_node_id;
  const branch = create(root, 'Branch');
  const state = applyOperations(startState(graph), [branch, ...Array.from({ length: 20 }, (_, index) => create(branch.id, `Child ${index}`)),
    { type: 'update', id: root, patch: { label: 'Renamed' }, base: graph.nodes[0] }]);
  const changes = compileChanges(graph, state);
  const changesetId = randomId();
  const versions = async () => (await send('GET', `/maps/${map.id}/versions`)).versions;
  const start = (await versions()).length;
  const first = await post(map.id, changes, graph, { changesetId, summary: 'Lena: added 21 ideas' });
  assert.equal(first.status, 200);
  assert.deepEqual([(await versions()).length, (await versions())[0].summary], [start + 1, 'Lena: added 21 ideas']);
  const again = await post(map.id, changes, graph, { changesetId });
  assert.equal(again.status, 200);
  assert.equal((await versions()).length, start + 1);
  assert.deepEqual(content(mergeSavedChanges(graph, changes, again.body)), content(await open(map.id)), 'A tab that lost the first reply catches up');

  const saved = await open(map.id);
  const refused = async (extra, status, message) => {
    const empty = { createNodes: [], updateNodes: [], deleteNodeIds: [], putEdges: [], deleteEdgeIds: [] };
    const reply = await post(map.id, { ...empty, createNodes: [{ id: nextId('node'), label: 'Half' }], ...extra }, saved);
    assert.deepEqual([reply.status, message.test(reply.body.error)], [status, true], JSON.stringify(reply.body));
    assert.deepEqual(content(await open(map.id)), content(saved), 'Nothing was stored');
  };
  const edge = saved.edges.find((item) => item.target_node_id === branch.id);
  const child = saved.edges.find((item) => item.source_node_id === branch.id);
  await refused({ updateNodes: [{ id: branch.id, patch: { label: 'x' }, expectedRevision: 0 }] }, 409, /“Branch” changed/);
  await refused({ updateNodes: [{ id: branch.id, patch: { label: 'x' }, expectedRevision: null }] }, 409, /changed/);
  await refused({ updateNodes: [{ id: 'gone', patch: { label: 'x' } }] }, 409, /deleted/);
  await refused({ updateNodes: [{ id: branch.id, patch: { label: ' ' } }] }, 400, /name/);
  await refused({ updateNodes: [{ id: branch.id, patch: { is_root: 1 } }] }, 400, /can include/);
  await refused({ updateNodes: [{ id: branch.id, patch: { color: 'plaid' } }] }, 400, /color/i);
  await refused({ createNodes: [{ id: branch.id, label: 'Twice' }] }, 409, /exists/);
  await refused({ deleteNodeIds: [root] }, 400, /root/);
  await refused({ putEdges: [{ ...edge, source_node_id: child.target_node_id }] }, 400, /cycle/);
  await refused({ putEdges: [{ ...edge, source_node_id: 'gone' }] }, 404, /no longer/);
  await refused({ putEdges: [edge, edge] }, 400, /id of its own/);
  await refused({ changesetId: 'short' }, 400, /changesetId/);
  await refused({ createNodes: 'x' }, 400, /array/);
  await refused({ createNodes: Array.from({ length: 1001 }, (_, index) => ({ id: `n${index}`, label: 'x' })) }, 400, /at most 1000/);

  const { token: other } = await send('POST', '/auth/signup', { username: 'other', password: 'other-password' });
  assert.equal((await request('POST', `/maps/${map.id}/changes`, { changesetId: randomId() }, other)).status, 404);
  assert.equal((await request('POST', `/maps/${map.id}/changes`, { changesetId: randomId() }, null)).status, 401);
});

test('an approved change and its undo keep the look and the groups of the ideas', async () => {
  const graph = await newProject();
  const root = graph.map.root_node_id;
  const [first, second] = [create(root, 'First'), create(root, 'Second')];
  assert.equal((await post(graph.map.id, compileChanges(graph, applyOperations(startState(graph), [first, second])), graph)).status, 200);
  const style = { shape: 'pill', fill: '#112233' };
  const groups = [{ id: 'group_ai', kind: 'boundary', label: 'Both', color: 'default', node_ids: [first.id, second.id] }];
  await send('PUT', `/maps/${graph.map.id}/nodes/${first.id}`, { style });
  await send('PUT', `/maps/${graph.map.id}/nodes/${root}`, { groups });
  const look = ({ nodes }) => nodes.map(({ id, style: own, groups: held }) => ({ id, own, held })).sort((a, b) => a.id < b.id ? -1 : 1);
  const before = await open(graph.map.id);
  assert.deepEqual(look(before).find(({ id }) => id === first.id).own.shape, 'pill');
  assert.equal(look(before).find(({ id }) => id === root).held.length, 1);
  const base = Object.fromEntries(before.nodes.map((node) => [node.id, node]));
  const changes = compileChanges(before, applyOperations(startState(before), [
    { type: 'update', id: first.id, patch: { label: 'Renamed' }, base: base[first.id] },
    { type: 'update', id: root, patch: { label: 'Project two' }, base: base[root] },
    { type: 'move', id: second.id, edgeId: nextId('edge'), parentId: first.id, at },
  ]));
  assert.equal((await post(graph.map.id, changes, before)).status, 200);
  const after = await open(graph.map.id);
  assert.deepEqual(look(after), look(before));
  assert.equal((await post(graph.map.id, invertChanges(before, changes), after)).status, 200);
  const undone = await open(graph.map.id);
  assert.deepEqual([look(undone), content(undone)], [look(before), content(before)]);
});

test('the largest proposal saves quickly', async () => {
  const graph = await newProject();
  const state = applyOperations(startState(graph), Array.from({ length: CHANGE_LIMIT }, (_, index) => create(graph.map.root_node_id, `Idea ${index}`)));
  const started = performance.now();
  assert.equal((await post(graph.map.id, compileChanges(graph, state), graph)).status, 200);
  assert.ok(performance.now() - started < 5000);
});

test('note edits need one exact place and refuse to guess', () => {
  const text = 'Due Friday.\n\nCall  Ann on Friday.';
  assert.equal(editText(text, { edits: [{ find: 'Due Friday', replace: 'Due Monday' }, { find: 'Call Ann', replace: 'Call Bob' }] }), 'Due Monday.\n\nCall Bob on Friday.', 'Spacing may differ');
  assert.throws(() => editText(text, { edits: [{ find: 'Friday', replace: 'Monday' }] }), /2 times/);
  assert.throws(() => editText(text, { edits: [{ find: 'Sunday', replace: 'Monday' }] }), /not in the note/);
  assert.throws(() => editText(text, { edits: [{ find: 'Due Friday.', replace: 'a' }, { find: 'Friday.\n', replace: 'b' }] }), /same passage/);
  assert.equal(editText(text, { prepend: 'TL;DR: calls\n', append: 'End' }), `TL;DR: calls\n\n${text}\n\nEnd`);
  assert.equal(editText('', { append: 'First' }), 'First');
  assert.throws(() => editText(text, { replace: 'New', base: 'Old' }), /changed since/);
});

function project() {
  const idea = (id, label, description = '', extra = {}) => ({ id, map_id: 'm', label, description, is_starred: 0, is_root: 0, color: 'default', task: null, style: {}, groups: [], width: 0, height: 0, x: 0, y: 0, created_at: at, updated_at: at, ...extra });
  const under = (source, target, sort_order) => ({ id: `${source}-${target}`, map_id: 'm', kind: 'hierarchy', source_node_id: source, target_node_id: target, sort_order, created_at: at });
  return { map: { id: 'm', title: 'P', root_node_id: 'root' },
    nodes: [idea('root', 'Root', '', { is_root: 1 }), idea('a', 'Alpha', 'Due Friday.', { color: 'sky', x: 320 }), idea('b', 'Beta', 'x'.repeat(20_000), { x: 320, y: 100 }),
      idea('c', 'Gamma', '', { task: { status: 'todo', priority: 'high', due_date: null, assignee: null }, x: 640 })],
    edges: [under('root', 'a', 0), under('root', 'b', 1), under('a', 'c', 0), { id: 'link', map_id: 'm', kind: 'cross_link', source_node_id: 'b', target_node_id: 'c', label: 'old', sort_order: null, created_at: at }] };
}
function toolkit(graph = project(), extra = {}) {
  const changes = createWorkingCopy(graph);
  const registry = createToolRegistry([...readTools, ...writeTools, ...canvasTools]);
  const context = { changes, state: {}, reads: new Map(), ...extra, get model() { return createWorkspaceModel(changes.graph); } };
  const call = (name, args) => registry.run(JSON.parse(JSON.stringify({ name, arguments: args })), context);
  return { graph, changes, registry, call, ok: async (name, args) => { const result = await call(name, args); assert.equal(result.ok, true, JSON.stringify(result)); return result.data; },
    error: async (name, args) => (await call(name, args)).error?.message };
}

test('a whole pattern is staged in one call, and later calls build on it', async () => {
  const { ok, changes, graph } = toolkit();
  const weeks = Array.from({ length: 3 }, (_, index) => ({ label: `Week ${index + 1}`, note: `Plan ${index + 1}`, children: [{ label: 'Grammar' }, { label: 'Listening', task: { status: 'todo' } }] }));
  const { created } = await ok('nodes.create_tree', { parentId: 'a', nodes: weeks, index: 0 });
  assert.deepEqual((await ok('map.get_tree', { rootId: 'a' })).items.map((item) => item.label), ['Alpha', 'Week 1', 'Grammar', 'Listening', 'Week 2', 'Grammar', 'Listening', 'Week 3', 'Grammar', 'Listening', 'Gamma']);
  await ok('notes.edit', { items: [{ id: created[0].id, replace: 'Rewritten' }] });
  await ok('nodes.move', { ids: ['c'], parentId: created[2].id });
  const { summary, preview } = changes.proposal();
  assert.equal(summary, 'Add 9 ideas, move 1 idea');
  assert.deepEqual(preview.created.map(({ parent, ideas }) => [parent, ideas.slice(0, 3).map(({ depth, label, note }) => [depth, label, note])]),
    [['Alpha', [[0, 'Week 1', 'Rewritten'], [1, 'Grammar', ''], [1, 'Listening', '']]]]);
  assert.deepEqual(preview.edited, [], 'An edit of a new idea is part of adding it');
  assert.deepEqual(preview.moved, [{ id: 'c', label: 'Gamma', from: 'Alpha', to: 'Week 3' }]);
  assert.equal(changes.state.nodes.get(created[0].id).color, 'sky', 'New ideas take the color of their branch');
  assert.equal(graph.nodes.length, 4, 'The project itself is untouched');
  await ok('changes.discard');
  assert.equal(changes.proposal(), null);
});

test('many ideas change by filter, and only where something differs', async () => {
  const { ok, error, changes } = toolkit();
  assert.deepEqual((await ok('nodes.update', { filters: { hasChildren: false }, changes: { starred: true, task: { priority: 'low' } } })).changed, 2);
  assert.deepEqual(changes.state.nodes.get('c').task, { status: 'todo', priority: 'low', due_date: null, assignee: null }, 'Other task fields stay');
  assert.equal((await ok('nodes.update', { ids: ['b', 'c'], changes: { starred: true } })).changed, 0);
  await ok('nodes.update', { ids: ['c'], changes: { task: { status: null, priority: null } } });
  assert.equal(changes.state.nodes.get('c').task, null, 'A task with nothing left is removed');
  await ok('nodes.update', { ids: ['b'], changes: { task: null } });
  assert.equal(changes.state.nodes.get('b').task, null);
  assert.match(await error('nodes.update', { ids: ['a', 'b'], changes: { label: 'Same' } }), /one idea/);
  assert.match(await error('nodes.update', { ids: ['a'], filters: {}, changes: { starred: true } }), /either/);
  assert.match(await error('nodes.update', { ids: ['a'], changes: { label: ' ' } }), /empty/);
  assert.match(await error('nodes.update', { ids: ['a'], changes: { description: 'x' } }), /not supported/);
});

test('notes and links change only where the model knows them', async () => {
  const { ok, error, changes } = toolkit();
  assert.match(await error('notes.edit', { items: [{ id: 'a', append: 'ok' }, { id: 'b', edits: [{ find: 'nowhere', replace: '' }] }] }), /“Beta”: The text “nowhere” is not/);
  assert.equal(changes.operations.length, 0, 'A call that fails stages nothing');
  assert.match(await error('notes.edit', { items: [{ id: 'b', replace: 'New' }] }), /Read all of "Beta"/);
  await ok('notes.read', { nodeId: 'b' });
  assert.match(await error('notes.edit', { items: [{ id: 'b', replace: 'New' }] }), /Read all/);
  await ok('notes.read', { nodeId: 'b', offset: 12_000 });
  await ok('notes.edit', { items: [{ id: 'b', replace: 'New' }, { id: 'a', edits: [{ find: 'Friday', replace: 'Monday' }] }] });
  assert.match(await error('links.create', { links: [{ fromId: 'c', toId: 'b' }] }), /already connected/);
  assert.match(await error('nodes.move', { ids: ['a'], parentId: 'c' }), /into itself/);
  assert.match(await error('nodes.move', { ids: ['root'], parentId: 'c' }), /root/);
  const { linkId } = (await ok('nodes.get', { ids: ['b'] })).items[0].crossLinks.first[0];
  await ok('links.update', { links: [{ linkId, label: 'new' }] });
  assert.match(await error('links.update', { links: [{ linkId: 'root-a', remove: true }] }), /no longer/, 'Hierarchy is changed by moving');
  const { preview, summary } = changes.proposal();
  assert.equal(summary, 'Edit 2 ideas, change 1 link');
  assert.deepEqual(preview.edited.map(({ id, passages }) => [id, passages.at(-1).after]), [['b', 'New'], ['a', 'Monday']]);
  assert.equal(preview.links[0].change, 'renamed');
});

test('one proposal has a size limit', async () => {
  const { ok, error } = toolkit();
  const ideas = (count) => Array.from({ length: count }, () => ({ label: 'x' }));
  assert.equal((await ok('nodes.create_tree', { nodes: ideas(CHANGE_LIMIT - 1) })).created, CHANGE_LIMIT - 1);
  assert.match(await error('nodes.create_tree', { nodes: ideas(2) }), /at most 500/);
  assert.match(await error('nodes.create_tree', { nodes: [{ label: 'a', children: [{ note: 'no name' }] }] }), /^nodes\[0\]\.children\[0\]\.label is required/);
});

test('approving applies to the project as it is by then', async () => {
  const { ok, changes, graph } = toolkit();
  await ok('notes.edit', { items: [{ id: 'a', edits: [{ find: 'Friday', replace: 'Monday' }] }] });
  await ok('nodes.update', { ids: ['c'], changes: { color: 'rose' } });
  const edited = (id, patch) => ({ ...graph, nodes: graph.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) });
  const apply = (now) => applyOperations(startState(now), changes.operations);
  assert.equal(apply(edited('a', { description: 'New first line. Due Friday.' })).nodes.get('a').description, 'New first line. Due Monday.');
  assert.throws(() => apply(edited('a', { description: 'Due Sunday.' })), /“Alpha”: The text “Friday” is not in the note/);
  assert.throws(() => apply(edited('c', { color: 'sky' })), /“Gamma” changed/);
  assert.equal(apply(edited('c', { label: 'Other' })).nodes.get('c').label, 'Other');
  assert.throws(() => apply({ ...graph, nodes: graph.nodes.filter((node) => node.id !== 'c') }), /no longer/);
  const compiled = compileChanges(graph, apply(graph));
  assert.equal(changedSince(graph, invertChanges(graph, compiled)), undefined);
  assert.equal(changedSince(edited('c', { color: 'sky' }), invertChanges(graph, compiled)).id, 'c');
});

test('summaries and reads are exact', () => {
  assert.equal(summarizeChanges({ created: [], edited: [{}], moved: [], links: [{}, {}] }, { done: true }), 'Edited 1 idea, changed 2 links');
  assert.equal(isFullyRead(undefined, 'text'), false);
  assert.equal(isFullyRead([{ from: 4, text: 'cd' }, { from: 0, text: 'text' }], 'textcd'), true);
  assert.equal(isFullyRead([{ from: 0, text: 'old' }], 'new'), false, 'What was read before a change does not count');
});

test('added branches are placed clear of everything on the map', () => {
  const graph = project();
  for (const parentId of ['root', 'a', 'c']) {
    const operations = [];
    for (let week = 0; week < 6; week++) {
      const top = create(parentId, `Week ${week} with a rather long name`);
      operations.push(top, ...Array.from({ length: 3 }, (_, index) => create(top.id, `Lesson ${index}`)));
    }
    const state = applyOperations(startState(graph), operations);
    const positions = placeIdeas([...state.nodes.values()], state.edges, state.created);
    assert.equal(Object.keys(positions).length, 24);
    const cards = [...state.nodes.values()].map((node) => ({ ...node, ...positions[node.id], size: getNodeDimensions(node) }));
    for (const card of cards.filter((item) => positions[item.id])) for (const other of cards) {
      if (card === other) continue;
      assert.ok(Math.abs(card.x - other.x) >= (card.size.width + other.size.width) / 2 || Math.abs(card.y - other.y) >= (card.size.height + other.size.height) / 2,
        `${card.label} covers ${other.label}`);
    }
  }
});

const card = (node) => ({ node, bounds: nodeBounds(node, getNodeDimensions(node)) });

test('the layout of the map reads as the cards on it', async () => {
  const graph = project();
  graph.nodes[3] = { ...graph.nodes[3], x: 330, y: 10, style: { shape: 'pill' } };
  const { ok, error } = toolkit(graph);
  const all = await ok('canvas.get_layout', {});
  assert.deepEqual(all.items.map(({ id, x, y }) => [id, x, y]), [['root', 0, 0], ['a', 320, 0], ['c', 330, 10], ['b', 320, 100]]);
  assert.deepEqual([all.items[2].style, all.items[2].parentId], [{ shape: 'pill' }, 'a']);
  assert.deepEqual([all.overlaps.count, all.overlaps.first[0].map(({ id }) => id).sort()], [1, ['a', 'c']]);
  const { width, height } = getNodeDimensions(graph.nodes[0]);
  assert.deepEqual([all.items[0].width, all.items[0].height, all.bounds.left], [Math.round(width), Math.round(height), Math.round(-width / 2)]);
  assert.deepEqual((await ok('canvas.get_layout', { rootId: 'a' })).items.map(({ id }) => id), ['a', 'c']);
  assert.deepEqual((await ok('canvas.get_layout', { area: { left: 200, top: 90, right: 900, bottom: 200 } })).items.map(({ id }) => id), ['b']);
  const first = await ok('canvas.get_layout', { limit: 3 });
  assert.deepEqual((await ok('canvas.get_layout', { limit: 3, cursor: first.nextCursor })).items.map(({ id }) => id), ['b']);

  const closed = toolkit(graph, { canvas: { collapsedIds: ['a'], images: true, lines: 'metro', zoom: 1, area: { minX: 0, minY: 0, maxX: 10, maxY: 10 } } });
  const shown = await closed.ok('canvas.get_layout', {});
  assert.deepEqual([shown.items.map(({ id }) => id), shown.hiddenIdeas, shown.overlaps], [['root', 'a', 'b'], 1, undefined]);
  assert.deepEqual(JSON.parse(JSON.stringify(shown.view)), { onScreen: { left: 0, top: 0, right: 10, bottom: 10 }, zoom: 1, lines: 'metro', images: true, collapsed: ['a'] });
  assert.deepEqual((await closed.ok('canvas.get_layout', { hidden: true })).items.map(({ id, hidden }) => [id, hidden]), [['root', undefined], ['a', undefined], ['c', true], ['b', undefined]]);
  assert.match(await error('canvas.get_layout', { rootId: 'gone' }), /No idea has the id/);
});

test('overlapping cards are found like a check of every pair', () => {
  let seed = 5;
  const random = (count) => (seed = seed * 48271 % 2147483647) % count;
  const cards = Array.from({ length: 200 }, (_, id) => { const [x, y] = [random(3000), random(2000)]; return { node: { id }, bounds: { minX: x, minY: y, maxX: x + 50 + random(200), maxY: y + 40 } }; });
  const every = cards.flatMap((a, index) => cards.slice(index + 1).filter((b) => a.bounds.maxX > b.bounds.minX + 1 && b.bounds.maxX > a.bounds.minX + 1
    && a.bounds.maxY > b.bounds.minY + 1 && b.bounds.maxY > a.bounds.minY + 1).map((b) => [a.node.id, b.node.id]));
  const key = (pair) => [...pair].sort((a, b) => a - b).join();
  assert.ok(every.length > 5);
  assert.deepEqual(overlappingPairs(cards).map((pair) => key(pair.map(({ id }) => id))).sort(), every.map(key).sort());
});

test('ideas are arranged by layout, alignment and place, with what is under them', async () => {
  const { ok, error, changes, graph } = toolkit();
  const at = (id) => { const { x, y } = changes.state.nodes.get(id); return [x, y]; };
  for (const { id: layout } of LAYOUT_MODES) {
    assert.equal((await ok('canvas.arrange', { layout })).overlaps, undefined, layout);
  }
  await ok('changes.discard');
  await ok('canvas.arrange', { layout: 'logic', ids: ['a', 'c'] });
  assert.deepEqual([at('a'), at('b')], [[320, 0], [320, 100]], 'Only what is under the idea moves');
  assert.match(await error('canvas.arrange', { layout: 'logic', ids: ['b'] }), /nothing under them/);
  await ok('changes.discard');

  await ok('canvas.place', { items: [{ id: 'a', x: 1000, y: 500 }] });
  assert.deepEqual([at('a'), at('c')], [[1000, 500], [1320, 500]], 'The branch comes along');
  await ok('canvas.place', { items: [{ id: 'a', dx: -100 }], alone: true });
  assert.deepEqual([at('a'), at('c')], [[900, 500], [1320, 500]]);
  await ok('canvas.place', { items: [{ id: 'b', beside: 'a', side: 'below', gap: 20 }, { id: 'c', beside: 'b' }] });
  const [a, b, c] = ['a', 'b', 'c'].map((id) => card(changes.state.nodes.get(id)).bounds);
  assert.deepEqual([Math.round(b.minY - a.maxY), Math.round(c.minX - b.maxX)], [20, 60]);
  assert.match(await error('canvas.place', { items: [{ id: 'a', x: 1, dx: 1 }] }), /either x and y/);
  assert.match(await error('canvas.place', { items: [{ id: 'a' }] }), /either x and y/);
  assert.match(await error('canvas.place', { items: [{ id: 'a', beside: 'a' }] }), /beside itself/);

  await ok('canvas.align', { ids: ['a', 'b'], how: 'left' });
  const [left, right] = ['a', 'b'].map((id) => card(changes.state.nodes.get(id)).bounds.minX);
  assert.ok(Math.abs(left - right) <= 1);
  assert.match(await error('canvas.align', { ids: ['a', 'b'], how: 'vertical' }), /at least 3/);
  const { summary, preview } = changes.proposal();
  assert.equal(summary, 'Arrange 3 ideas');
  assert.deepEqual([preview.layout.steps[0], preview.layout.boxes.length, preview.edited], ['Place “Alpha”', 4, []]);
  assert.deepEqual(compileChanges(graph, changes.state).updateNodes, [], 'Positions are not content');
});

test('ideas line up in the order given, with room for what is under them', async () => {
  const { ok, error, changes } = toolkit();
  await ok('nodes.create_tree', { nodes: [{ label: 'Delta', children: [{ label: 'One' }, { label: 'Two' }] }] });
  const id = (label) => [...changes.state.nodes.values()].find((node) => node.label === label).id;
  const node = (label) => changes.state.nodes.get(id(label));
  for (const labels of [['Delta', 'Alpha', 'Beta'], ['Beta', 'Delta', 'Alpha']]) {
    const row = await ok('canvas.line_up', { ids: labels.map(id), direction: 'row' });
    assert.equal(row.overlaps, undefined, 'Nothing is covered');
    assert.deepEqual(row.leftToRight, labels);
    const [first, second, third] = labels.map(node);
    assert.ok(first.x < second.x && second.x < third.x, labels.join());
    assert.ok(first.y === second.y && second.y === third.y);
  }
  assert.equal(node('Gamma').x - node('Alpha').x, 320, 'The branch comes along');
  assert.equal((await ok('canvas.line_up', { ids: ['Beta', 'Alpha'].map(id), direction: 'column', gap: 0 })).overlaps, undefined);
  assert.ok(node('Beta').y < node('Alpha').y && node('Beta').x === node('Alpha').x);
  assert.match(await error('canvas.line_up', { ids: ['a', 'c'], direction: 'row' }), /is under "Alpha"/);
  assert.match(await error('canvas.line_up', { ids: ['a', 'a'], direction: 'row' }), /two different/);
});

test('new ideas can be arranged before they are approved, exactly as shown', async () => {
  const { ok, changes, graph } = toolkit();
  await ok('nodes.create_tree', { parentId: 'b', nodes: [{ label: 'One', children: [{ label: 'Two' }, { label: 'Three' }] }] });
  assert.equal((await ok('canvas.get_layout', { rootId: 'b' })).overlaps, undefined);
  await ok('canvas.arrange', { layout: 'timeline' });
  const { created } = await ok('nodes.create_tree', { nodes: [{ label: 'Later' }] });
  await ok('canvas.place', { items: [{ id: created[0].id, beside: 'root', side: 'above' }] });
  const replayed = settled(applyOperations(startState(graph), changes.operations));
  assert.deepEqual([...replayed.nodes.values()].map(({ id, x, y }) => [id, x, y]), [...changes.state.nodes.values()].map(({ id, x, y }) => [id, x, y]));
  assert.ok(compileChanges(graph, replayed).createNodes.every(({ x, y }) => x || y));
  assert.equal(changes.proposal().preview.layout.boxes.filter((box) => box[4] === 2).length, 4);
});

test('style, size, boundaries and summaries are staged like other edits', async () => {
  const { ok, error, changes, graph } = toolkit();
  await ok('nodes.update', { ids: ['a', 'c'], changes: { style: { shape: 'pill', fill: '#112233' }, width: 300 } });
  await ok('nodes.update', { ids: ['a'], changes: { style: { fill: null, line_style: 'dashed' } } });
  assert.deepEqual(changes.state.nodes.get('a').style, { shape: 'pill', line_style: 'dashed' });
  await ok('nodes.update', { ids: ['a'], changes: { style: null, width: 0 } });
  assert.match(await error('nodes.update', { ids: ['a'], changes: { style: { fill: 'red' } } }), /must be a color such as/);

  const { groupId } = await ok('groups.create', { kind: 'boundary', ids: ['a', 'c', 'b'], label: 'Phase 1', color: 'sky' });
  assert.deepEqual(changes.state.nodes.get('root').groups, [{ id: groupId, kind: 'boundary', label: 'Phase 1', color: 'sky', node_ids: ['a', 'b'] }]);
  const [shown] = (await ok('canvas.get_layout', {})).groups;
  assert.deepEqual([shown.groupId, shown.memberIds, shown.left < 320], [groupId, ['a', 'b'], true]);
  const preview = changes.proposal().preview;
  assert.deepEqual(preview.groups, [{ change: 'added', id: groupId, kind: 'boundary', label: 'Phase 1', count: 2 }]);
  assert.deepEqual(preview.edited.map(({ id }) => id), ['c'], 'Storing the group is not an edit of the idea that holds it');
  await ok('groups.update', { groupId, kind: 'summary', label: 'Both', removeIds: ['b'] });
  assert.deepEqual(changes.state.nodes.get('a').groups[0].node_ids, ['a']);
  assert.match(await error('groups.update', { groupId, removeIds: ['a'] }), /needs at least one idea/);
  assert.match(await error('groups.update', { groupId }), /what to change/);
  await ok('groups.update', { groupId, remove: true });
  assert.deepEqual(changes.proposal().preview.groups, []);
  assert.deepEqual(graph.nodes[0].groups, []);
});

test('changing the view acts at once and never on staged ideas', async () => {
  const seen = [];
  const { ok, error, changes } = toolkit(project(), { setView: (view) => seen.push(view) });
  await ok('canvas.set_view', { selectIds: ['a', 'c'], show: 'selection', lines: 'metro' });
  assert.deepEqual(seen, [{ selectIds: ['a', 'c'], show: 'selection', lines: 'metro' }]);
  const { created } = await ok('nodes.create_tree', { nodes: [{ label: 'New' }] });
  assert.match(await error('canvas.set_view', { selectIds: [created[0].id] }), /after the user approves/);
  assert.match(await error('canvas.set_view', { show: 'selection' }), /needs selectIds/);
  assert.equal(seen.length, 1);
  assert.equal(changes.operations.length, 1, 'The view is not part of the proposal');
  assert.match(await toolkit().error('canvas.set_view', { show: 'all' }), /Only the open project/);
});
