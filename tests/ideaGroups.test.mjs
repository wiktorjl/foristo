import assert from 'node:assert/strict';
import test from 'node:test';
import { compactSiblingOrders } from '../shared/hierarchy.mjs';
import { ideaGroups, MAX_GROUPS_PER_IDEA } from '../shared/ideaGroups.mjs';
import { applyGroupChanges, changeGroup, changeMembers, findGroup, groupsAfterDeletion, groupsAround, newGroup, removeGroup, withGroupChanges } from '../src/utils/groupEdits.mjs';
import { groupGeometry } from '../src/utils/groupGeometry.mjs';
import { groupsWithout } from '../src/utils/groupLayout.mjs';
import { createHistoryActions } from '../src/utils/historyActions.mjs';
import { computeAutoLayout, findSmartChildPosition, getNodeDimensions } from '../src/utils/edgeRouter.js';
import { startTransferApi } from './helpers/transferApi.mjs';

const link = (source, target, order) => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind: 'hierarchy', sort_order: order });
const idea = (id, extra = {}) => ({ id, label: id, x: 0, y: 0, is_root: Number(id === 'root'), groups: [], created_at: '2026-01-01T00:00:00.000Z', ...extra });
//          root
//     a      b      c        far (a separate tree)
//   a1 a2    b1
const EDGES = [link('root', 'a', 0), link('root', 'b', 1), link('root', 'c', 2), link('a', 'a1', 0), link('a', 'a2', 1), link('b', 'b1', 0)];
const NODES = ['root', 'a', 'b', 'c', 'a1', 'a2', 'b1', 'far'].map((id) => idea(id));
const make = (id, ids, extra) => ({ id, kind: 'boundary', label: id, color: 'default', node_ids: ids, ...extra });
const withGroups = (owners) => NODES.map((node) => ({ ...node, groups: owners[node.id] || [] }));
const apply = (nodes, { changes, problem }) => {
  assert.equal(problem, undefined);
  for (const groups of changes.values()) ideaGroups(groups);
  return nodes.map((node) => changes.has(node.id) ? { ...node, groups: changes.get(node.id) } : node);
};
const without = (removed) => ({ removed: new Set(removed), edges: EDGES.filter((edge) => !removed.includes(edge.source_node_id) && !removed.includes(edge.target_node_id)) });
const afterDeleting = (nodes, removed) => applyGroupChanges(nodes.filter((node) => !removed.includes(node.id)), groupsAfterDeletion(nodes, EDGES, new Set(removed)));
const where = (nodes, id) => { const found = findGroup(nodes, id); return found && [found.owner.id, found.group.node_ids]; };

test('a new group holds the topmost ideas and is kept at the idea above them', () => {
  const spec = { id: 'g', kind: 'summary', label: '', color: 'sky' };
  assert.deepEqual(where(apply(NODES, newGroup(NODES, EDGES, ['a1', 'a', 'b1', 'gone'], spec)), 'g'), ['root', ['a', 'b1']]);
  assert.deepEqual(where(apply(NODES, newGroup(NODES, EDGES, ['a1'], spec)), 'g'), ['a1', ['a1']]);
  assert.match(newGroup(NODES, EDGES, ['a', 'far'], spec).problem, /separate trees/);
  const full = withGroups({ a: Array.from({ length: MAX_GROUPS_PER_IDEA }, (_, index) => make(`g${index}`, [index ? 'a1' : 'gone'])) });
  const replaced = apply(full, newGroup(full, EDGES, ['a1', 'a2'], spec));
  assert.equal(replaced.find((node) => node.id === 'a').groups.length, MAX_GROUPS_PER_IDEA, 'a group whose ideas are gone makes room');
  assert.match(newGroup(replaced, EDGES, ['a1', 'a2'], { ...spec, id: 'more' }).problem, /already has 50/);
});

test('changing members moves the group to the idea above all of them', () => {
  const nodes = withGroups({ a: [make('g', ['a1', 'a2', 'gone']), make('other', ['a1'])] });
  const wider = apply(nodes, changeMembers(nodes, EDGES, 'g', { add: ['b'] }));
  assert.deepEqual(where(wider, 'g'), ['root', ['a1', 'a2', 'b']]);
  assert.deepEqual(where(wider, 'other'), ['a', ['a1']]);
  assert.deepEqual(where(apply(wider, changeMembers(wider, EDGES, 'g', { remove: ['a2', 'b'] })), 'g'), ['a1', ['a1']]);
  assert.deepEqual(where(apply(wider, changeMembers(wider, EDGES, 'g', { add: ['a'] })), 'g'), ['root', ['b', 'a']], 'an idea stands for those below it');
  assert.match(changeMembers(nodes, EDGES, 'g', { add: ['far'] }).problem, /separate trees/);
  assert.match(changeMembers(nodes, EDGES, 'other', { remove: ['a1'] }).problem, /at least one/);
  const split = withGroups({ a: [make('g', ['a1', 'far', 'b'])] });
  assert.deepEqual(where(apply(split, changeMembers(split, EDGES, 'g', { remove: ['b'] })), 'g'), ['a', ['a1', 'far']], 'members in separate trees can still be taken out');
  assert.equal(findGroup(apply(nodes, changeGroup(nodes, 'g', { kind: 'summary', color: 'rose' })), 'g').group.kind, 'summary');
  assert.equal(findGroup(apply(nodes, removeGroup(nodes, 'g')), 'g'), null);
  assert.deepEqual(groupsAround(wider, EDGES, 'a1').map(({ id }) => id), ['other', 'g']);
});

test('deleting ideas never loses a group that still has some', () => {
  const nodes = withGroups({ a: [make('pair', ['a1', 'a2'])], root: [make('wide', ['a', 'b'])], b: [make('own', ['b'])] });
  assert.deepEqual(groupsAfterDeletion(nodes, EDGES, new Set(['a1'])), [], 'a deleted member stays listed for undo');
  const kept = afterDeleting(nodes, ['a']);
  assert.deepEqual(where(kept, 'pair'), ['a1', ['a1', 'a2']], 'the owner went, its children stayed');
  assert.deepEqual(where(kept, 'wide'), ['root', ['a1', 'a2', 'b']], 'kept children take the place of a deleted member');
  assert.deepEqual(where(afterDeleting(nodes, ['b']), 'own'), ['b1', ['b1']]);
  assert.equal(where(afterDeleting(nodes, ['a', 'a1', 'a2']), 'pair'), null);
  assert.deepEqual(where(afterDeleting(nodes, ['a', 'a1']), 'pair'), ['a2', ['a2']]);
  for (const removed of [['a'], ['b'], ['a', 'b'], ['a', 'a1'], ['b', 'b1']]) for (const node of afterDeleting(nodes, removed)) ideaGroups(node.groups);
});

test('one undo brings back a deleted owner with its groups, and redo repeats the move', async () => {
  const before = withGroups({ a: [make('pair', ['a1', 'a2'])] });
  const { removed, edges } = without(['a']);
  const changes = groupsAfterDeletion(before, EDGES, removed);
  const deletion = { type: 'DELETE_NODE', mapId: 'map', node: before.find((node) => node.id === 'a'), inside: [], edges: EDGES.filter((edge) => !edges.includes(edge)), fallbackId: 'root' };
  const entry = withGroupChanges(deletion, changes, 'Deleted "a"');
  assert.equal(entry.type, 'COMPOUND');
  assert.equal(withGroupChanges(deletion, [], ''), deletion);
  const graph = { nodes: applyGroupChanges(before.filter((node) => node.id !== 'a'), changes), edges };
  const deleted = structuredClone(graph.nodes);
  const nothing = () => {};
  const actions = createHistoryActions({ graph: () => graph, nodes: (_id, update) => { graph.nodes = update(graph.nodes); }, edges: (_id, update) => { graph.edges = update(graph.edges); },
    select: nothing, toast: nothing, saved: nothing, closeDetails: nothing, contents: nothing, rootId: () => 'root', discard: () => false, createNode: async () => {}, deleteNode: async () => {} });
  const sorted = (list) => list.slice().sort((a, b) => a.id < b.id ? -1 : 1);
  await actions.COMPOUND.undo(entry);
  assert.deepEqual(sorted(graph.nodes), sorted(before));
  assert.deepEqual(sorted(graph.edges), sorted(compactSiblingOrders(EDGES)));
  await actions.COMPOUND.redo(entry);
  assert.deepEqual(sorted(graph.nodes), sorted(deleted));
});

test('groups are drawn around visible members only, nested ones inside each other', () => {
  const size = () => ({ width: 100, height: 40 });
  const at = { root: [0, 0], a: [300, 0], b: [300, 200], c: [-300, 0], a1: [600, -40], a2: [600, 40], b1: [600, 200], far: [0, 900] };
  const place = (nodes) => nodes.map((node) => ({ ...node, x: at[node.id][0], y: at[node.id][1] }));
  const nodes = place(withGroups({ root: [make('outer', ['a', 'b'], { label: '' }), make('left', ['c'], { kind: 'summary' })], a: [make('inner', ['a']), make('same', ['a']), make('sum', ['a1', 'a2'], { kind: 'summary', label: 'word '.repeat(40).trim() })],
    far: [make('stale', ['gone'])] }));
  const drawn = Object.fromEntries(groupGeometry(nodes, EDGES, size).map((item) => [item.group.id, item]));
  assert.deepEqual(Object.keys(drawn).sort(), ['inner', 'left', 'outer', 'same', 'sum'], 'a group without existing ideas is not drawn');
  const holds = (outer, inner) => outer.minX < inner.minX && outer.minY < inner.minY && outer.maxX > inner.maxX && outer.maxY > inner.maxY;
  assert.ok(holds(drawn.outer.bounds, drawn.same.bounds) && holds(drawn.same.bounds, drawn.inner.bounds) && holds(drawn.inner.bounds, drawn.sum.bounds));
  assert.ok(drawn.same.labelAt.y + 20 <= drawn.inner.bounds.minY, 'labels of nested boundaries stay apart');
  assert.equal(drawn.left.side, 'W');
  assert.equal(drawn.sum.count, 2);
  assert.equal(groupGeometry(nodes, EDGES, size)[0].group.id, 'outer', 'the outermost is painted first');
  // Branch a collapsed: only its own card is left inside.
  const visible = nodes.filter((node) => !['a1', 'a2'].includes(node.id));
  const collapsed = groupGeometry(visible, EDGES, size, nodes);
  assert.equal(collapsed.some((item) => item.group.id === 'sum'), false);
  assert.deepEqual(collapsed.find((item) => item.group.id === 'inner').memberIds, ['a']);
  assert.equal(collapsed.find((item) => item.group.id === 'inner').count, 3);
  // Focus on b: the group is kept at the hidden root and still drawn.
  assert.ok(groupGeometry(nodes.filter((node) => ['b', 'b1'].includes(node.id)), EDGES, size, nodes).some((item) => item.group.id === 'outer'));
});

for (const mode of ['bilateral', 'logic', 'organization', 'vertical', 'fishbone', 'timeline']) test(`the ${mode} layout and new ideas leave room for groups`, () => {
  const overlap = (a, b) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
  const card = (node) => { const { width, height } = getNodeDimensions(node); return { minX: node.x - width / 2, maxX: node.x + width / 2, minY: node.y - height / 2, maxY: node.y + height / 2 }; };
  const edges = [];
  const nodes = [idea('root')];
  for (let i = 0; i < 6; i++) {
    nodes.push(idea(`k${i}`)); edges.push(link('root', `k${i}`, i));
    for (let j = 0; j < 3; j++) { nodes.push(idea(`k${i}_${j}`)); edges.push(link(`k${i}`, `k${i}_${j}`, j)); }
  }
  for (let i = 0; i < 6; i++) nodes[1 + i * 4].groups = [make(`b${i}`, [`k${i}`]), make(`n${i}`, [`k${i}_0`, `k${i}_1`]), make(`m${i}`, [`k${i}_0`]), make(`s${i}`, [`k${i}_2`], { kind: 'summary', label: 'long words '.repeat(15) })];
  const arranged = computeAutoLayout(nodes, edges, mode);
  const groups = groupGeometry(arranged, edges, (node) => getNodeDimensions(node));
  for (const [index, group] of groups.entries()) {
    for (const node of arranged) if (!group.memberIds.includes(node.id)) assert.equal(overlap(group.bounds, card(node)), false, `${group.group.id} and ${node.id}`);
    for (const other of groups.slice(index + 1)) {
      if (!other.memberIds.some((id) => group.memberIds.includes(id))) assert.equal(overlap(group.bounds, other.bounds), false, `${group.group.id} and ${other.group.id}`);
    }
  }
  if (['bilateral', 'logic'].includes(mode)) assert.deepEqual(computeAutoLayout(nodes.map((node) => ({ ...node, groups: [] })), edges, mode).map(({ x }) => x), arranged.map(({ x }) => x));
  for (const parent of arranged.filter((node) => ['root', 'k1'].includes(node.id))) {
    const position = findSmartChildPosition(parent, arranged, edges);
    for (const area of groupsWithout(parent.id, arranged, edges, (node) => getNodeDimensions(node))) assert.equal(overlap(card({ ...idea('new'), ...position }), area), false, `below ${parent.id}`);
  }
});

test('the balanced layout keeps branches of one group on one side, in their order', () => {
  const sideOf = (groups) => {
    const nodes = withGroups({ root: groups });
    const placed = new Map(computeAutoLayout(nodes, EDGES).map((node) => [node.id, node]));
    return ['a', 'b', 'c'].map((id) => placed.get(id));
  };
  const [a, b] = sideOf([]);
  assert.notEqual(Math.sign(a.x), Math.sign(b.x));
  const [first, second] = sideOf([make('g', ['b', 'a'])]);
  assert.equal(Math.sign(first.x), Math.sign(second.x));
  assert.ok(first.y < second.y);
});

test('saved groups survive stale ids, export, import, Markdown and version restore', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('groups');
  const map = await owner.project('Groups', [{ label: 'One' }, { label: 'Two' }]);
  const graph = () => owner.api('GET', `/maps/${map.id}`);
  const id = Object.fromEntries((await graph()).nodes.map((node) => [node.label, node.id]));
  const groups = [make('g1', [id.One, id.Two, 'node_gone'], { label: 'Both *now*' }), make('g2', ['node_gone'], { label: 'Empty' }), make('g3', [id.Two], { kind: 'summary', label: 'Sum', color: 'rose' })];
  const saved = await owner.api('PUT', `/maps/${map.id}/nodes/${id.Root}`, { groups });
  assert.deepEqual(saved.node.groups, groups, 'ids of deleted ideas are kept, since undo can bring those back');
  const { version } = (await graph()).map;
  await owner.api('PUT', `/maps/${map.id}/nodes/${id.Root}`, { groups: [] });

  const { map: current } = await graph();
  await owner.api('POST', `/maps/${map.id}/rollback`, { version, expectedVersion: current.version, expectedRevision: current.revision });
  assert.deepEqual((await graph()).nodes.find((node) => node.id === id.Root).groups, groups);

  const copy = await owner.importFile((await owner.exportProject(map.id)).text);
  const names = new Map(copy.nodes.map((node) => [node.id, node.label]));
  assert.deepEqual(copy.nodes.find((node) => node.is_root).groups.map((group) => [group.kind, group.label, group.color, group.node_ids.map((item) => names.get(item))]),
    [['boundary', 'Both *now*', 'default', ['One', 'Two']], ['summary', 'Sum', 'rose', ['Two']]]);
  const { text } = await owner.exportProject(map.id, 'markdown');
  assert.match(text, /\*\*Boundary: Both \\\*now\\\*\*\* \(One, Two\)\n\n\*\*Summary: Sum\*\* \(Two\)\n\n/);
  assert.doesNotMatch(text, /Empty/);
});
