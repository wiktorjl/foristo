import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeNodeStyle, nodeStyle } from '../shared/nodeStyle.mjs';
import { groupOwner, ideaGroups, remapGroups, topmostIdeas } from '../shared/ideaGroups.mjs';
import { descendants } from '../shared/hierarchy.mjs';
import { copyBranches, outlineBranches, placeBranches, readBranches } from '../src/utils/ideaBranches.mjs';
import { groupGeometry } from '../src/utils/groupGeometry.mjs';
import { nodeShapePath } from '../src/utils/nodeShapes.mjs';
import { getNodeDimensions } from '../src/utils/edgeRouter.js';
import { createSaveBatcher } from '../src/utils/saveBatch.mjs';
import { startTransferApi } from './helpers/transferApi.mjs';

const link = (source, target, order, kind = 'hierarchy') => ({ id: `${source}-${target}`, map_id: 'map', source_node_id: source,
  target_node_id: target, kind, sort_order: kind === 'hierarchy' ? order : null, label: '', created_at: '2026-01-01T00:00:00.000Z' });
const idea = (id, extra = {}) => ({ id, map_id: 'map', label: id, x: 0, y: 0, created_at: '2026-01-01T00:00:00.000Z', ...extra });
//        root
//      a      b
//    a1 a2    b1
const EDGES = [link('root', 'a', 0), link('root', 'b', 1), link('a', 'a1', 0), link('a', 'a2', 1), link('b', 'b1', 0)];

const overlaps = (nodes) => nodes.some((first, index) => nodes.slice(index + 1).some((second) => {
  const a = getNodeDimensions(first), b = getNodeDimensions(second);
  return Math.abs(first.x - second.x) < (a.width + b.width) / 2 && Math.abs(first.y - second.y) < (a.height + b.height) / 2;
}));

test('styles keep only what differs from the defaults, in one order, and reject anything else', () => {
  assert.equal(JSON.stringify(nodeStyle({ line_width: 3, shape: 'diamond', fill: '#ABCDEF', border_style: 'default', text_color: '' })),
    '{"shape":"diamond","fill":"#abcdef","line_width":3}');
  assert.deepEqual(mergeNodeStyle({ shape: 'pill', fill: '#112233' }, { shape: 'rounded', line_style: 'dotted' }), { fill: '#112233', line_style: 'dotted' });
  for (const bad of [null, [], { shape: 'star' }, { fill: 'red' }, { fill: 'url(#x)' }, { line_width: 99 }, { onclick: 'x' }]) {
    assert.throws(() => nodeStyle(bad), { status: 400 });
  }
  for (const shape of ['rounded', 'pill', 'ellipse', 'diamond', 'hexagon', 'parallelogram']) assert.match(nodeShapePath(shape, 120, 40), /^M .* Z$/);
});

test('groups are validated, find their owner, follow new ids and are drawn around whole branches', () => {
  const group = { id: 'g', kind: 'boundary', label: 'Around', color: 'sky', node_ids: ['a', 'b1'] };
  assert.deepEqual(ideaGroups([{ ...group, extra: 1 }]), [group]);
  for (const bad of [{}, [{ ...group, kind: 'x' }], [{ ...group, node_ids: [] }], [group, group], [{ ...group, color: 'red' }], [{ ...group, label: 'a\nb' }]]) {
    assert.throws(() => ideaGroups(bad), { status: 400 });
  }
  assert.equal(groupOwner(EDGES, ['a', 'b1']), 'root');
  assert.equal(groupOwner(EDGES, ['a1', 'a2']), 'a');
  assert.equal(groupOwner(EDGES, ['a', 'a1']), 'a');
  assert.equal(groupOwner(EDGES, ['b']), 'b');
  assert.equal(groupOwner(EDGES, ['a', 'elsewhere']), null);
  assert.deepEqual(topmostIdeas(EDGES, ['a1', 'a', 'b1']), ['a', 'b1']);
  assert.deepEqual(remapGroups([group], (id) => ({ a: 'copy' })[id]), [{ ...group, node_ids: ['copy'] }]);
  assert.deepEqual(remapGroups([group], () => undefined), []);
  const nodes = [idea('root', { groups: [group, { ...group, id: 's', kind: 'summary', node_ids: ['a', 'missing'] }] }), idea('a', { x: 300 }), idea('a1', { x: 600, y: -50 }), idea('b1', { x: 600, y: 80 })];
  const size = () => ({ width: 100, height: 40 });
  const drawn = groupGeometry(nodes, EDGES, size);
  const boundary = drawn.find((item) => item.group.kind === 'boundary');
  assert.deepEqual(boundary.memberIds.sort(), ['a', 'a1', 'b1']);
  assert.ok(boundary.bounds.minX < 250 && boundary.bounds.maxX > 650 && boundary.bounds.minY < -70 && boundary.bounds.maxY > 100);
  const summary = drawn.find((item) => item.group.kind === 'summary');
  assert.equal(summary.side, 'E');
  assert.ok(summary.bounds.minX > 650);
});

test('copied and outlined branches get new ids, keep their structure, and find free places', () => {
  const nodes = [idea('root', { is_root: 1 }), idea('a', { x: 320, groups: [{ id: 'g', kind: 'boundary', label: '', color: 'default', node_ids: ['a1', 'a2'] }] }),
    idea('b', { x: 320, y: 200 }), idea('a1', { x: 640 }), idea('a2', { x: 640, y: 90 }), idea('b1', { x: 640, y: 200 })];
  const edges = [...EDGES, link('a1', 'a2', null, 'cross_link'), link('a1', 'b', null, 'cross_link')];
  const source = readBranches(nodes, edges, ['a2', 'a', 'a1']);
  assert.deepEqual(source.rootIds, ['a']);
  assert.equal(source.edges.length, 3, 'a link that leaves the copy stays behind');
  const copy = copyBranches(source, { mapId: 'other', parentId: 'b', order: 1 });
  assert.equal(new Set([...copy.nodes, ...nodes].map((node) => node.id)).size, 9);
  const byLabel = Object.fromEntries(copy.nodes.map((node) => [node.label, node]));
  assert.deepEqual(byLabel.a.groups[0].node_ids, [byLabel.a1.id, byLabel.a2.id]);
  assert.ok(copy.nodes.every((node) => node.map_id === 'other' && node.is_root === 0));
  assert.deepEqual(copy.edges[0].source_node_id, 'b');
  assert.equal(descendants(copy.edges, copy.rootIds[0]).length, 3);

  const outline = outlineBranches([{ label: 'One', children: [{ label: 'One A', description: 'text' }, { label: 'One B' }] }, { label: 'Two' }], { mapId: 'map', parentId: 'a', order: 2, color: 'sky' });
  assert.deepEqual(outline.edges.filter((edge) => edge.source_node_id === 'a').map((edge) => edge.sort_order), [2, 3]);
  for (const parentId of ['root', 'a', 'b1', null]) {
    const placed = placeBranches(nodes, outline, { parentId, edges, at: { x: 0, y: 0 }, keepShape: false });
    if (parentId) assert.equal(overlaps([...nodes, ...placed]), false, `below ${parentId}`);
  }
  let deep = { label: 'end' };
  for (let level = 0; level < 5000; level++) deep = { label: `level ${level}`, children: [deep] };
  const chain = { nodes: [], edges: [], rootIds: ['n0'] };
  for (let level = 0; level < 20000; level++) { chain.nodes.push(idea(`n${level}`)); if (level) chain.edges.push(link(`n${level - 1}`, `n${level}`, 0)); }
  assert.equal(placeBranches(nodes, chain, { parentId: 'b1', edges }).length, 20000);
});

test('saves that start together share a request, and each settles on its own', async () => {
  const sent = [];
  const save = createSaveBatcher({ single: async (_map, id, payload) => { sent.push([id]); return { node: { id, ...payload } }; },
    many: async (_map, updates) => { sent.push(updates.map((item) => item.id));
      return { map: { id: 'map' }, results: updates.map(({ id }) => id === 'b' ? { status: 409, error: 'changed', code: 'NODE_REVISION_CONFLICT', node: { id } } : { node: { id } }) }; } });
  const results = await Promise.allSettled(['a', 'b', 'c'].map((id) => save('map', id, { color: 'sky' })));
  assert.deepEqual(results.map((item) => item.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.equal(results[1].reason.code, 'NODE_REVISION_CONFLICT');
  await Promise.all([save('map', 'd', { color: 'sky' }), save('map', 'e', { label: 'typed', editingGroup: 'g' })]);
  assert.deepEqual(sent, [['a', 'b', 'c'], ['e'], ['d']]);
});

test('the server adds whole branches and changes many ideas as one version each, and reports conflicts per idea', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('bulk');
  const map = await owner.project('Bulk', []);
  const graph = () => owner.api('GET', `/maps/${map.id}`);
  const start = await graph();
  const outline = outlineBranches([{ label: 'One', children: [{ label: 'One A' }] }, { label: 'Two', style: { shape: 'pill' } }], { mapId: map.id, parentId: map.root_node_id });
  const [main, ...rest] = outline.nodes;
  const payload = { ...main, operationId: 'create-branches-1', restoreNodes: rest, restoreEdges: outline.edges };
  await owner.api('POST', `/maps/${map.id}/nodes`, payload);
  await owner.api('POST', `/maps/${map.id}/nodes`, payload);
  const added = await graph();
  assert.equal(added.nodes.length, start.nodes.length + 3);
  assert.equal(added.map.version, start.map.version + 1);
  const byLabel = Object.fromEntries(added.nodes.map((node) => [node.label, node]));
  assert.deepEqual(byLabel.Two.style, { shape: 'pill' });
  const { versions } = await owner.api('GET', `/maps/${map.id}/versions`);
  assert.equal(versions[0].summary, 'Saved “One” and 2 more');

  const updates = ['One', 'Two', 'One A'].map((label) => ({ id: byLabel[label].id, color: 'sky', style: { line_style: 'dashed' },
    operationId: `edit-${label.replace(' ', '-')}-1`, expectedRevision: byLabel[label].content_revision - (label === 'Two' ? 1 : 0) }));
  const reply = await owner.api('PUT', `/maps/${map.id}/nodes-content`, { updates: [...updates, { id: 'gone', color: 'sky' }, ] });
  assert.deepEqual(reply.results.map((item) => item.status ?? 'saved'), ['saved', 409, 'saved', 404]);
  assert.equal(reply.results[1].node.label, 'Two');
  assert.equal(reply.map.version, added.map.version + 1);
  assert.deepEqual(reply.results[0].node.style, { line_style: 'dashed' });
  const replay = await owner.api('PUT', `/maps/${map.id}/nodes-content`, { updates: [updates[0]] });
  assert.equal(replay.results[0].replayed, true);
  assert.equal(replay.map.version, reply.map.version, 'a retry adds no version');

  const group = { id: 'g1', kind: 'boundary', label: 'Both', color: 'sky', node_ids: [byLabel.One.id, byLabel.Two.id] };
  const root = added.nodes.find((node) => node.is_root);
  await owner.api('PUT', `/maps/${map.id}/nodes/${root.id}`, { groups: [group] });
  const { text } = await owner.exportProject(map.id);
  const copy = await owner.importFile(text);
  const names = new Map(copy.nodes.map((node) => [node.id, node.label]));
  assert.deepEqual(copy.nodes.find((node) => node.is_root).groups[0].node_ids.map((id) => names.get(id)), ['One', 'Two']);
});
