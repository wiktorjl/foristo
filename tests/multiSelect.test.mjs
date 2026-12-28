import assert from 'node:assert/strict';
import test from 'node:test';
import { branchesOf, extendSelection, ideasInRect, outlineOrder, relatedIdeas, toggleIdea } from '../src/utils/ideaSelection.mjs';
import { arrangeIdeas } from '../src/utils/arrangeIdeas.mjs';
import { moveBranches, replayMoves } from '../src/utils/branchMove.mjs';
import { createHistoryActions } from '../src/utils/historyActions.mjs';
import { executeGraphIntent } from '../src/utils/graphIntent.mjs';
import { childrenEdges, MAX_BRANCH_MOVES } from '../shared/hierarchy.mjs';
import { startTransferApi } from './helpers/transferApi.mjs';

const time = '2026-01-01T00:00:00.000Z';
const idea = (id, x = 0, y = 0) => ({ id, map_id: 'map', label: id, x, y, created_at: time });
const link = (source, target, order) => ({ id: `e-${target}`, map_id: 'map', source_node_id: source, target_node_id: target,
  kind: 'hierarchy', sort_order: order, label: '', created_at: time });
//            root                 loose
//      a      b      c
//    a1 a2   b1 b2
const NODES = ['root', 'a', 'a1', 'a2', 'b', 'b1', 'b2', 'c', 'loose'].map((id) => idea(id));
const EDGES = [link('root', 'a', 0), link('root', 'b', 1), link('root', 'c', 2), link('a', 'a1', 0), link('a', 'a2', 1), link('b', 'b1', 0), link('b', 'b2', 1),
  { ...link('a1', 'b1', null), id: 'cross', kind: 'cross_link' }];
const children = (edges, id) => childrenEdges(edges, id).map((edge) => edge.target_node_id);
const move = (ids, parent, edges = EDGES) => moveBranches(NODES, edges, 'root', ids, parent, () => 'e-new');

test('ideas are added, taken out and reached with the primary idea following', () => {
  assert.deepEqual(toggleIdea(['a'], 'a', 'b'), { ids: ['a', 'b'], primaryId: 'b' });
  assert.deepEqual(toggleIdea(['a', 'b', 'c'], 'c', 'a'), { ids: ['b', 'c'], primaryId: 'c' });
  assert.deepEqual(toggleIdea(['a', 'b'], 'b', 'b'), { ids: ['a'], primaryId: 'a' });
  assert.deepEqual(toggleIdea(['a'], 'a', 'a'), { ids: [], primaryId: null });
  const extended = extendSelection(['a', 'b'], 'b', 'c');
  assert.deepEqual(extended, { ids: ['a', 'b', 'c'], primaryId: 'c' });
  assert.deepEqual(extendSelection(extended.ids, 'c', 'b'), { ids: ['a', 'b'], primaryId: 'b' }, 'going back shrinks it');
  assert.deepEqual(relatedIdeas(EDGES, ['a'], 'branch').sort(), ['a', 'a1', 'a2']);
  assert.deepEqual(relatedIdeas(EDGES, ['b', 'a'], 'children').sort(), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(relatedIdeas(EDGES, ['b'], 'siblings'), ['a', 'b', 'c']);
  assert.deepEqual(relatedIdeas(EDGES, ['loose'], 'siblings'), []);
  assert.deepEqual(branchesOf(EDGES, ['a', 'a1', 'c']).sort(), ['a', 'a1', 'a2', 'c']);
  assert.deepEqual(outlineOrder(NODES, EDGES, 'root', ['loose', 'c', 'b2', 'a1']), ['a1', 'b2', 'c', 'loose']);
});

test('a marquee takes every card it touches', () => {
  const size = () => ({ width: 100, height: 40 });
  const nodes = [idea('in'), idea('edge', 145, 0), idea('out', 151, 0), idea('far', 90000, 0)];
  assert.deepEqual(ideasInRect(nodes, { minX: -10, minY: -10, maxX: 100, maxY: 10 }, size), ['in', 'edge']);
});

test('cards line up and spread evenly, and unselected ideas below them come along', () => {
  const width = { a: 100, b: 200, c: 100 };
  const size = (node) => ({ width: width[node.id] || 50, height: 40 });
  const nodes = [idea('root'), idea('a', 0, 0), idea('b', 300, 10), idea('c', 340, 200), idea('a1', 100, 0), idea('b1', 500, 0)];
  const at = (moved) => Object.fromEntries([...moved].map(([id, { x, y }]) => [id, [x, y]]));
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'b', 'c'], 'left', size)), { b: [50, 10], c: [0, 200], b1: [250, 0] });
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'b', 'c'], 'right', size)), { a: [350, 0], c: [350, 200], a1: [450, 0] });
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'b', 'c'], 'top', size)), { b: [300, 0], c: [340, 0], b1: [500, -10] });
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'b', 'c'], 'vertical', size)), { b: [300, 100], b1: [500, 90] });
  // Spans -50 to 390; the widths take 400 of the 440.
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'b', 'c'], 'horizontal', size)), { b: [170, 10], b1: [370, 0] });
  assert.equal(arrangeIdeas(nodes, EDGES, ['a', 'b'], 'horizontal', size).size, 0);
  // Both ends of one branch: each lines up itself.
  assert.deepEqual(at(arrangeIdeas(nodes, EDGES, ['a', 'a1'], 'left', size)), { a1: [-25, 0] });
});

test('several branches move below one parent in outline order, and back to their exact places', () => {
  const { edges, moves } = move(['b2', 'a', 'a1', 'root'], 'c');
  assert.deepEqual(moves.map((item) => item.nodeId), ['a', 'b2'], 'only topmost ideas, never the root');
  assert.deepEqual(children(edges, 'c'), ['a', 'b2']);
  assert.deepEqual(children(edges, 'root'), ['b', 'c']);
  assert.deepEqual(children(edges, 'a'), ['a1', 'a2']);
  assert.ok(edges.some((edge) => edge.id === 'cross'), 'cross-links stay');
  const undone = replayMoves(edges, moves, 'before');
  for (const id of ['root', 'a', 'b', 'c']) assert.deepEqual(children(undone, id), children(EDGES, id));
  assert.deepEqual(children(replayMoves(undone, moves, 'after'), 'c'), ['a', 'b2']);

  const loose = move(['loose', 'a'], 'b');
  assert.deepEqual(children(loose.edges, 'b'), ['b1', 'b2', 'a', 'loose']);
  assert.equal(replayMoves(loose.edges, loose.moves, 'before').some((edge) => edge.target_node_id === 'loose'), false);
  assert.deepEqual(children(move(['a', 'c'], 'root').edges, 'root'), ['a', 'b', 'c'], 'already there: nothing moves');
  assert.deepEqual(children(move(['a', 'b1'], 'root').edges, 'root'), ['b', 'c', 'a', 'b1']);
  assert.throws(() => move(['a', 'b'], 'a2'), /outside/);
  assert.throws(() => move(['a'], 'a'), /outside/);
  assert.throws(() => move(['root'], 'a'), /root/);
});

test('undo and redo of a move send where each branch belongs in one request', async () => {
  let graph = { nodes: NODES, edges: EDGES };
  const { edges, moves } = move(['a', 'loose'], 'b');
  graph = { ...graph, edges };
  const sent = [];
  const api = { moveBranches: async (_map, items, reuse) => { sent.push([items.map((item) => [item.target_node_id, item.source_node_id, item.sort_order]), reuse]); return {}; } };
  const actions = createHistoryActions({ graph: () => graph, edges: (_map, update) => { graph = { ...graph, edges: update(graph.edges) }; },
    show: () => {}, toast: () => {}, saved: () => {},
    moveBranches: (mapId, items, reuseVersion) => executeGraphIntent(api, graph, mapId, { kind: 'moveBranches', reuseVersion,
      moves: items.map((item) => ({ id: (item.afterEdge || item.beforeEdge).id, target_node_id: item.nodeId })) }) });
  const entry = { type: 'MOVE_BRANCHES', mapId: 'map', moves };
  await actions.MOVE_BRANCHES.undo(entry);
  await actions.MOVE_BRANCHES.redo(entry);
  assert.deepEqual(sent, [[[['a', 'root', 0], ['loose', null, undefined]], true], [[['a', 'b', 2], ['loose', 'b', 3]], true]]);
});

test('the server moves branches all or none, once per request, as one version', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('mover');
  const map = await owner.project('Moves', ['A', 'B', 'C', 'D'].map((label) => ({ label })));
  const other = await owner.project('Other', [{ label: 'Elsewhere' }]);
  const path = `/maps/${map.id}/branch-moves`;
  const read = async (id = map.id) => {
    const graph = await owner.api('GET', `/maps/${id}`);
    return { ...graph, id: Object.fromEntries(graph.nodes.map((node) => [node.label, node.id])),
      edge: Object.fromEntries(graph.edges.map((edge) => [graph.nodes.find((node) => node.id === edge.target_node_id).label, edge])),
      below: (label) => childrenEdges(graph.edges, graph.nodes.find((node) => node.label === label).id)
        .map((edge) => graph.nodes.find((node) => node.id === edge.target_node_id).label) };
  };
  const start = await read();
  const into = (label, parent, order) => ({ id: start.edge[label].id, target_node_id: start.id[label], source_node_id: parent && start.id[parent], sort_order: order });

  const moves = [into('A', 'D', 0), into('C', 'D', 1)];
  await owner.api('PUT', path, { moves });
  await owner.api('PUT', path, { moves });
  const moved = await read();
  assert.deepEqual(moved.below('D'), ['A', 'C']);
  assert.deepEqual(moved.below('Root'), ['B', 'D']);
  assert.equal(moved.map.version, start.map.version + 1, 'a repeated request adds no version');
  const { versions } = await owner.api('GET', `/maps/${map.id}/versions`);
  assert.equal(versions[0].summary, 'Moved 2 ideas into “D”');

  const elsewhere = await read(other.id);
  for (const [bad, status] of [
    [[into('B', 'D', 0), into('D', 'B', 0)], 400],
    [[into('B', 'D', 0), { ...into('D', 'B', 0), source_node_id: 'gone' }], 404],
    [[into('B', 'D', 0), { ...into('B', 'D', 1), id: 'x' }], 400],
    [[{ ...into('B', 'D', 0), id: 'second-parent' }], 400],
    [[{ ...into('B', 'D', 0), id: elsewhere.edge.Elsewhere.id }], 409],
    [[{ ...into('B', 'D', 0), source_node_id: elsewhere.id.Root }], 404],
    [[into('B', 'D', -1)], 400], [[], 400], ['x', 400], [[null], 400],
    [[{ id: 'e', target_node_id: map.root_node_id, source_node_id: start.id.B, sort_order: 0 }], 400],
    [Array.from({ length: MAX_BRANCH_MOVES + 1 }, (_, index) => ({ id: `e${index}`, target_node_id: `n${index}`, source_node_id: null })), 400]
  ]) await owner.api('PUT', path, { moves: bad }, status);
  const after = await read();
  assert.deepEqual(after.edges, moved.edges);
  assert.equal(after.map.version, moved.map.version);

  // Undo puts them back in the version they came from; an idea deleted meanwhile is passed over.
  await owner.api('PUT', path, { moves: [into('A', 'Root', 0), into('C', 'Root', 2), { id: 'gone', target_node_id: 'gone', source_node_id: null }], reuseVersion: true });
  const undone = await read();
  assert.deepEqual(undone.below('Root'), ['A', 'B', 'C', 'D']);
  assert.equal(undone.map.version, start.map.version);
  await owner.api('PUT', path, { moves: [into('B', null)] });
  assert.equal((await read()).edges.length, 3);

  // Several branches deleted at once are named as such.
  await owner.api('DELETE', `/maps/${map.id}/nodes/${start.id.A}`, { insideIds: [start.id.C] });
  assert.equal((await owner.api('GET', `/maps/${map.id}/versions`)).versions[0].summary, 'Deleted “A” and 1 more');
  const stranger = await server.account('stranger');
  await stranger.api('PUT', path, { moves }, 404);
});
