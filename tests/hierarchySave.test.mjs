import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createHierarchySaveCoordinator } from '../src/utils/hierarchySave.mjs';
import { executeGraphIntent, reviseGraphIntent } from '../src/utils/graphIntent.mjs';
import { childrenEdges, compactSiblingOrders, insertHierarchyEdge, forestRoots, validateHierarchy } from '../shared/hierarchy.mjs';

const edge = (id, index, parent = 'root') => ({ id, source_node_id: parent, target_node_id: id, kind: 'hierarchy', sort_order: index, created_at: 'original' });
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const ids = (graph, parent = 'root') => childrenEdges(graph.edges, parent).map((edge) => edge.id);

function setup(initial = ['A', 'B']) {
  let remote = { map: { id: 'map', version: 1 }, nodes: ['root', ...initial].map((id) => ({ id })), edges: initial.map((id, index) => edge(id, index)) };
  let states = {};
  let load = async () => structuredClone(remote);
  let order = async (mapId, payload) => {
    assert.equal(payload.expectedVersion, remote.map.version);
    const rows = new Map(remote.edges.map((edge) => [edge.id, edge]));
    const ordered = new Set(payload.edgeIds);
    remote.edges = [...payload.edgeIds.map((id, i) => ({ ...rows.get(id), sort_order: i })), ...remote.edges.filter((edge) => !ordered.has(edge.id))];
    remote.map.version++;
    return structuredClone(remote);
  };
  const store = createHierarchySaveCoordinator({ loadGraph: (...args) => load(...args), reorder: (...args) => order(...args), onSaveChange: (value) => { states = value; } });
  store.receive('map', structuredClone(remote));
  const write = (change) => {
    change(remote);
    remote.map.version++;
    return structuredClone(remote);
  };
  return { store, remote: () => remote, states: () => states, write,
    load: (callback) => { load = callback; }, order: (callback) => { order = callback; } };
}

function add(store, id, index) {
  store.editNodes('map', (nodes) => [...nodes, { id }]);
  store.editEdges('map', (edges) => insertHierarchyEdge(edges, edge(id, index), index));
}

test('attention refreshes keep mounted row order while applying changed content and membership', () => {
  const s = setup();
  s.store.receive('map', { map: { id: 'map', version: 2 },
    nodes: [{ id: 'B', label: 'Updated' }, { id: 'root' }, { id: 'new' }], edges: [] });
  assert.deepEqual(s.store.graph('map').nodes, [{ id: 'root' }, { id: 'B', label: 'Updated' }, { id: 'new' }]);
});

test('typing into a graph with pending structural work batches journal writes and flushes them on demand', async () => {
  const writes = [];
  const gate = deferred();
  const store = createHierarchySaveCoordinator({
    loadGraph: async () => ({ map: { id: 'map', version: 1 }, nodes: [{ id: 'root' }], edges: [] }),
    reorder: async () => {}
  });
  store.setPersistence(async (records) => { writes.push(records); });
  store.receive('map', { map: { id: 'map', version: 1 }, nodes: [{ id: 'root' }], edges: [] });
  const pending = store.run('map', { resources: ['node:new'], write: () => gate.promise });
  await setImmediate();
  const afterOperation = writes.length;
  assert.ok(afterOperation >= 1, 'a new pending operation is journaled at once');
  for (let i = 0; i < 50; i++) store.editNodes('map', (nodes) => nodes.map((node) => node.id === 'root' ? { ...node, description: 'x'.repeat(i + 1) } : node));
  assert.equal(writes.length, afterOperation, 'fifty graph changes do not write fifty journal records');
  await store.checkpoint();
  assert.equal(writes.length, afterOperation + 1);
  assert.equal(writes.at(-1)[0].graph.nodes[0].description.length, 50, 'the flush records the latest graph');
  gate.resolve();
  await pending;
});

test('restored failed structural operations cannot collide with a new generated operation key', async () => {
  let offline = true;
  const calls = [];
  const store = createHierarchySaveCoordinator({
    loadGraph: async () => ({ map: { id: 'map', version: 1 }, nodes: [], edges: [] }),
    reorder: async () => {}, replay: async (_map, intent) => { calls.push(intent.id); if (offline) throw new Error('Offline'); }
  });
  await store.restore([{ mapId: 'map', graph: { nodes: [], edges: [] }, version: 1, revision: 1, parents: [],
    operations: [{ key: 'operation-1', resources: ['node:old'], reads: [], parents: [], committed: false, intent: { id: 'old' } }] }]);
  await store.run('map', { resources: ['node:new'], write: async () => calls.push('new') });
  assert.deepEqual(calls, ['old', 'new']);
  assert.equal(store.hasPending(), true);
  offline = false;
  assert.equal(await store.flushAll(), true);
  assert.deepEqual(calls, ['old', 'new', 'old']);
});

test('parent reconciliation stays shallow for ordinary order writes and uses its parent version', async () => {
  let edges = [edge('A', 0), edge('B', 1)];
  let version = 1;
  const reads = [], orders = [];
  const store = createHierarchySaveCoordinator({
    loadGraph: async () => { throw new Error('Full graph read is unnecessary'); },
    loadParents: async (_map, parents, options) => { reads.push({ parents, ...options }); return {
      map: { id: 'map', version }, nodes: [{ id: 'root' }, { id: 'A' }, { id: 'B' }], edges,
      orderVersions: { root: `parent-${version}` }
    }; },
    reorder: async (_map, payload) => {
      orders.push(payload); version++;
      edges = payload.edgeIds.map((id, index) => edge(id, index));
      return { map: { id: 'map', version } };
    }
  });
  store.receive('map', { map: { id: 'map', version }, nodes: [], edges });
  store.editEdges('map', [edge('B', 0), edge('A', 1)]);
  await store.run('map', { parents: ['root'], write: async () => ({ map: { id: 'map', version } }) });
  assert.deepEqual(reads, [{ parents: ['root'], shallow: true }, { parents: ['root'], shallow: true }]);
  assert.equal(orders[0].parentExpectedVersion, 'parent-1');
  assert.deepEqual(ids({ edges }), ['B', 'A']);
});

test('foreign branch adoption fetches descendants only after shallow membership detects them', async () => {
  const reads = [];
  const accepted = [];
  const graph = { map: { id: 'map', version: 1 }, nodes: ['root', 'A', 'X', 'child'].map((id) => ({ id })),
    edges: [edge('A', 0), edge('X', 1), edge('child', 0, 'X')] };
  const store = createHierarchySaveCoordinator({
    acceptNode: (node) => { accepted.push(node.id); return node; },
    loadParents: async (_map, parents, { shallow }) => {
      reads.push({ parents, shallow });
      return shallow ? { ...graph, nodes: graph.nodes.filter((node) => node.id !== 'child'), edges: graph.edges.filter((edge) => edge.source_node_id === 'root') } : graph;
    }, reorder: async () => { throw new Error('Order already agrees'); }
  });
  store.receive('map', { ...graph, nodes: graph.nodes.slice(0, 2), edges: graph.edges.slice(0, 1) });
  await store.run('map', { parents: ['root'], write: async () => ({ map: graph.map }) });
  assert.deepEqual(reads.map((read) => read.shallow), [true, false, true]);
  assert.deepEqual(ids(store.graph('map'), 'X'), ['child']);
  assert.deepEqual(accepted, ['root', 'A', 'X', 'child']);
});

test('a withheld refresh cannot advance the revision of the idea still on screen', () => {
  const accepted = [];
  const store = createHierarchySaveCoordinator({ acceptNode: (node) => { accepted.push(node.content_revision); return node; } });
  const refresh = (revision) => store.receive('map', { map: { id: 'map', revision },
    nodes: [{ id: 'root', content_revision: revision }], edges: [] });
  refresh(1);
  store.draft('map', 'child', true);
  refresh(2);
  assert.equal(store.graph('map').nodes[0].content_revision, 1);
  assert.deepEqual(accepted, [1]);
  store.draft('map', 'child', false);
  refresh(2);
  assert.deepEqual(accepted, [1, 2]);
});

test('Undo accepts a lower version with a newer revision and rejects delayed pre-Undo replies', () => {
  const s = setup();
  s.store.receive('map', { map: { id: 'map', version: 8, revision: 10 }, nodes: [{ id: 'before-undo' }], edges: [] });
  s.store.receive('map', { map: { id: 'map', version: 3, revision: 11 }, nodes: [{ id: 'after-undo' }], edges: [] });
  assert.equal(s.store.version('map'), 3);
  assert.equal(s.store.revision('map'), 11);
  s.store.receive('map', { map: { id: 'map', version: 8, revision: 10 }, nodes: [{ id: 'stale' }], edges: [] });
  s.store.observeVersion({ id: 'map', version: 9, revision: 9 });
  assert.equal(s.store.version('map'), 3);
  assert.deepEqual(s.store.graph('map').nodes, [{ id: 'after-undo' }]);
});

test('background refreshes retain a local draft until it is committed or discarded', () => {
  const s = setup();
  add(s.store, 'draft', 1);
  s.store.draft('map', 'draft', true);
  s.store.receive('map', structuredClone(s.remote()));
  assert.ok(s.store.graph('map').nodes.some((node) => node.id === 'draft'));
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'draft', 'B']);
  s.store.draft('map', 'draft', false);
  s.store.receive('map', structuredClone(s.remote()));
  assert.equal(s.store.graph('map').nodes.some((node) => node.id === 'draft'), false);
});

test('a pending disconnect keeps reconciliation and drain pending until the removal settles', async () => {
  const s = setup();
  const heldCreate = deferred();
  const heldDelete = deferred();
  add(s.store, 'S', 1);
  const create = s.store.run('map', { key: 'S', resources: ['node:S'], write: async () => {
    await heldCreate.promise;
    return s.write((graph) => { graph.nodes.push({ id: 'S' }); graph.edges = insertHierarchyEdge(graph.edges, edge('S', 1), 1); });
  } });
  add(s.store, 'T', 1);
  await s.store.run('map', { key: 'T', resources: ['node:T'], write: () => s.write((graph) => {
    graph.nodes.push({ id: 'T' }); graph.edges = insertHierarchyEdge(graph.edges, edge('T', 1), 1);
  }) });
  s.store.editEdges('map', (edges) => edges.filter((item) => item.id !== 'B'));
  const removal = s.store.run('map', { key: 'delete-B', resources: ['edge:B'], removal: true, write: async () => {
    await heldDelete.promise;
    return s.write((graph) => { graph.edges = compactSiblingOrders(graph.edges.filter((item) => item.id !== 'B')); });
  } });
  let saved = false;
  create.then(() => { saved = true; });
  heldCreate.resolve();
  await setImmediate();
  await setImmediate();
  assert.equal(saved, false);
  let drained = false;
  const drain = s.store.flushAll().then((result) => { drained = true; return result; });
  await setImmediate();
  assert.equal(drained, false, 'the mismatch cannot be reported as a completed save');
  heldDelete.resolve();
  await Promise.all([create, removal]);
  assert.equal(await drain, true);
  assert.deepEqual(ids(s.remote()), ['A', 'T', 'S']);
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'T', 'S']);
});

test('Undo hierarchy restoration reconciles after a newer capture and retains failed reconciliation for retry', async () => {
  const s = setup(['A', 'C']);
  const held = deferred();
  add(s.store, 'B', 1);
  let writes = 0;
  const undo = s.store.run('map', { key: 'undo-B', resources: ['edge:B'], write: async () => {
    writes++;
    await held.promise;
    return s.write((graph) => { graph.nodes.push({ id: 'B' }); graph.edges = insertHierarchyEdge(graph.edges, edge('B', 1), 1); });
  } });
  add(s.store, 'X', 1);
  await s.store.run('map', { key: 'X', resources: ['node:X'], write: () => s.write((graph) => {
    graph.nodes.push({ id: 'X' }); graph.edges = insertHierarchyEdge(graph.edges, edge('X', 1), 1);
  }) });
  s.order(async () => { throw new Error('Injected order failure'); });
  held.resolve();
  await assert.rejects(undo, /Injected/);
  assert.ok(Object.values(s.states()).some((state) => state.status === 'error'));
  assert.equal(s.store.hasPending(), true);
  s.order(async (mapId, payload) => s.write((graph) => {
    const rows = new Map(graph.edges.map((edge) => [edge.id, edge]));
    graph.edges = payload.edgeIds.map((id, i) => ({ ...rows.get(id), sort_order: i }));
  }));
  assert.equal(await s.store.flushAll(), true);
  assert.equal(writes, 1, 'retry reconciliation must not repeat the committed restoration');
  assert.deepEqual(ids(s.remote()), ['A', 'X', 'B', 'C']);
});

test('per-map intended graph survives refreshes while a background creation saves', async () => {
  const s = setup();
  const held = deferred();
  add(s.store, 'S', 1);
  const create = s.store.run('map', { resources: ['node:S'], write: async () => {
    await held.promise;
    return s.write((graph) => { graph.nodes.push({ id: 'S' }); graph.edges = insertHierarchyEdge(graph.edges, edge('S', 1), 1); });
  } });
  add(s.store, 'T', 1);
  await s.store.run('map', { resources: ['node:T'], write: () => s.write((graph) => {
    graph.nodes.push({ id: 'T' }); graph.edges = insertHierarchyEdge(graph.edges, edge('T', 1), 1);
  }) });
  s.store.receive('map', structuredClone(s.remote()));
  s.store.receive('map2', { map: { id: 'map2', version: 1 }, nodes: [{ id: 'other' }], edges: [] });
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'T', 'S', 'B']);
  held.resolve();
  await create;
  assert.deepEqual(ids(s.remote()), ['A', 'T', 'S', 'B']);
  s.store.receive('map', structuredClone(s.remote()));
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'T', 'S', 'B']);
  assert.deepEqual(s.store.graph('map2').nodes, [{ id: 'other' }]);
});

test('history drains reconciliation GETs, and restore generations reject late snapshots and writes', async () => {
  const s = setup(['A', 'B', 'N']);
  const held = deferred();
  const seen = deferred();
  s.store.editEdges('map', (edges) => [edges[1], edges[0], edges[2]].map((edge, i) => ({ ...edge, sort_order: i })));
  let staleWrites = 0;
  s.order(async () => { staleWrites++; throw new Error('A stale generation must not write'); });
  s.load(async () => { const snapshot = structuredClone(s.remote()); seen.resolve(); await held.promise; return snapshot; });
  const undo = s.store.run('map', { write: () => s.write(() => {}) });
  await seen.promise;
  let drained = false;
  const drain = s.store.flushAll().then(() => { drained = true; });
  await setImmediate();
  assert.equal(drained, false, 'GET reconciliation belongs to the structural save lifecycle');
  const generation = s.store.generation('map');
  const restored = { ...structuredClone(s.remote()), map: { id: 'map', version: 100 } };
  s.store.reset('map', restored);
  held.resolve();
  await Promise.all([undo, drain]);
  s.store.receive('map', { map: { id: 'map', version: 99 }, nodes: [], edges: [] }, generation);
  assert.deepEqual(s.store.graph('map'), { nodes: restored.nodes, edges: restored.edges });
  assert.equal(s.store.version('map'), 100);
  assert.equal(staleWrites, 0);
  assert.equal(s.store.hasPending(), false);
});

test('raw entity lanes order compensating writes without serializing independent capture', async () => {
  const s = setup();
  const held = deferred();
  const events = [];
  const first = s.store.run('map', { key: 'first', resources: ['edge:B'], write: async () => { events.push('create'); await held.promise; return s.write(() => {}); } });
  await setImmediate();
  const removal = s.store.run('map', { resources: ['edge:B'], removal: true, write: () => { events.push('delete'); return s.write(() => {}); } });
  await s.store.run('map', { resources: ['node:X'], write: () => { events.push('independent'); return s.write(() => {}); } });
  assert.deepEqual(events, ['create', 'independent']);
  held.resolve();
  await Promise.all([first, removal]);
  assert.deepEqual(events, ['create', 'independent', 'delete']);
});


test('Undo supersedes a failed removal so Retry cannot repeat the obsolete delete', async () => {
  const s = setup();
  let deletes = 0;
  s.store.editEdges('map', (edges) => edges.filter((edge) => edge.id !== 'B'));
  await assert.rejects(s.store.run('map', { key: 'delete-B', resources: ['edge:B'], removal: true, write: () => {
    deletes++;
    throw new Error('Delete failed');
  } }), /Delete failed/);
  s.store.editEdges('map', (edges) => insertHierarchyEdge(edges, edge('B', 1), 1));
  await s.store.run('map', { resources: ['edge:B'], write: () => s.write(() => {}) });
  assert.equal(await s.store.flushAll(), true);
  assert.equal(deletes, 1);
  assert.deepEqual(ids(s.remote()), ['A', 'B']);
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'B']);
});

test('dependent reads wait for raw creation and retry against the latest entity lane', async () => {
  const s = setup();
  let fail = true;
  let parentExists = false;
  const parent = s.store.run('map', { key: 'parent', resources: ['node:P'], write: () => {
    if (fail) throw new Error('Parent offline');
    parentExists = true;
    return s.write(() => {});
  } });
  const child = s.store.run('map', { key: 'child', resources: ['node:Q'], reads: ['node:P'], write: () => {
    if (!parentExists) throw new Error('Parent is not saved');
    return s.write(() => {});
  } });
  await Promise.allSettled([parent, child]);
  assert.equal(s.store.hasPending(), true);
  fail = false;
  assert.equal(await s.store.flushAll(), true);
  assert.equal(parentExists, true);
});

// Another tab or device changed the map while this tab held a stale intended graph.
const createN = (s, index) => s.store.run('map', { key: 'create:N', resources: ['node:N', 'edge:N'], parents: ['root'],
  write: () => s.write((graph) => { graph.nodes.push({ id: 'N' }); graph.edges = insertHierarchyEdge(graph.edges, edge('N', index), index); }) });

test('a sibling another tab adds while a move saves is adopted instead of wedging the save', async () => {
  const s = setup(['A', 'B']);
  const bFirst = (edges) => edges.map((item) => item.id === 'B' ? { ...item, sort_order: 0 } : item.id === 'A' ? { ...item, sort_order: 1 } : item);
  s.store.editEdges('map', bFirst);
  const move = s.store.run('map', { key: 'move-B', resources: ['edge:B'], parents: ['root'],
    write: () => s.write((graph) => { graph.edges = compactSiblingOrders(bFirst(graph.edges)); }) });
  s.write((graph) => { graph.nodes.push({ id: 'X' }); graph.edges = insertHierarchyEdge(graph.edges, edge('X', 2), 2); });
  await move;
  assert.equal(await s.store.flushAll(), true);
  assert.deepEqual(ids(s.store.graph('map')), ['B', 'A', 'X']);
  assert.deepEqual(ids(s.remote()), ['B', 'A', 'X']);
  assert.ok(s.store.graph('map').nodes.some((node) => node.id === 'X'));
  assert.equal(s.store.hasPending(), false);
});

test('a stale tab adopts a sibling added elsewhere and keeps the position that device chose', async () => {
  const s = setup(['A', 'B']);
  s.write((graph) => { graph.nodes.push({ id: 'X' }); graph.edges = insertHierarchyEdge(graph.edges, edge('X', 0), 0); });
  add(s.store, 'N', 2);
  await createN(s, 3);
  assert.equal(await s.store.flushAll(), true);
  assert.deepEqual(ids(s.remote()), ['X', 'A', 'B', 'N']);
  assert.deepEqual(ids(s.store.graph('map')), ['X', 'A', 'B', 'N']);
});

test('a removal that failed to save is never resurrected by adopting server children', async () => {
  const s = setup(['A', 'B']);
  let offline = true;
  s.store.editNodes('map', (nodes) => nodes.filter((node) => node.id !== 'B'));
  s.store.editEdges('map', (edges) => edges.filter((item) => item.id !== 'B'));
  await assert.rejects(s.store.run('map', { key: 'delete-B', resources: ['node:B', 'edge:B'], removal: true, parents: ['root'], write: () => {
    if (offline) throw new Error('Offline');
    return s.write((graph) => { graph.nodes = graph.nodes.filter((node) => node.id !== 'B'); graph.edges = compactSiblingOrders(graph.edges.filter((item) => item.id !== 'B')); });
  } }), /Offline/);
  add(s.store, 'N', 1);
  await assert.rejects(createN(s, 1), /branch removal is not saved/);
  assert.equal(s.store.graph('map').nodes.some((node) => node.id === 'B'), false);
  offline = false;
  assert.equal(await s.store.flushAll(), true);
  assert.deepEqual(ids(s.remote()), ['A', 'N']);
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'N']);
  assert.equal(s.store.graph('map').nodes.some((node) => node.id === 'B'), false);
});

test('an adopted branch brings its descendants instead of leaving them as floating roots', async () => {
  const s = setup(['A', 'B']);
  s.write((graph) => {
    graph.nodes.push({ id: 'X' }, { id: 'X1' });
    graph.edges = insertHierarchyEdge(graph.edges, edge('X', 2), 2);
    graph.edges.push(edge('X1', 0, 'X'));
  });
  add(s.store, 'N', 2);
  await createN(s, 2);
  const graph = s.store.graph('map');
  assert.deepEqual(ids(graph), ['A', 'B', 'N', 'X']);
  assert.deepEqual(ids(graph, 'X'), ['X1']);
  assert.deepEqual(forestRoots(graph.nodes, graph.edges, 'root').map((node) => node.id), ['root']);
});

test('a branch another tab moved under this parent is adopted instead of retried forever', async () => {
  const s = setup(['A', 'B']);
  s.write((graph) => { graph.nodes.push({ id: 'X' }); graph.edges.push(edge('X', 0, 'A')); });
  s.store.receive('map', structuredClone(s.remote()));
  // Branch moves keep the edge id and change its parent.
  s.write((graph) => { graph.edges = compactSiblingOrders(graph.edges.map((item) => item.id === 'X' ? { ...item, source_node_id: 'root', sort_order: 2 } : item)); });
  let reads = 0;
  s.load(async () => { reads++; return structuredClone(s.remote()); });
  add(s.store, 'N', 2);
  await createN(s, 2);
  assert.ok(reads <= 3, `reconciled in ${reads} reads`);
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'B', 'N', 'X']);
  assert.deepEqual(ids(s.store.graph('map'), 'A'), []);
  assert.deepEqual(ids(s.remote()), ['A', 'B', 'N', 'X']);
});

test('a node connected under this parent elsewhere keeps a single hierarchy parent', async () => {
  const s = setup(['A', 'B']);
  s.write((graph) => { graph.nodes.push({ id: 'X' }); graph.edges.push(edge('X', 0, 'A')); });
  s.store.receive('map', structuredClone(s.remote()));
  // replaceExistingParent: the server keeps the former parent edge as a cross-link.
  s.write((graph) => {
    graph.edges = graph.edges.map((item) => item.id === 'X' ? { ...item, kind: 'cross_link', sort_order: null } : item);
    graph.edges = insertHierarchyEdge(graph.edges, { ...edge('X', 2), id: 'X-root' }, 2);
  });
  add(s.store, 'N', 3);
  await createN(s, 3);
  const graph = s.store.graph('map');
  assert.doesNotThrow(() => validateHierarchy(graph.nodes, graph.edges, 'root'));
  assert.equal(graph.edges.find((item) => item.id === 'X').kind, 'cross_link');
  assert.deepEqual(ids(graph), ['A', 'B', 'X-root', 'N']);
});

test('Reload from server is offered only when every raw write has committed and no draft would be lost', async () => {
  const s = setup(['A', 'B']);
  s.order(async () => { throw new Error('Injected order failure'); });
  s.store.editEdges('map', (edges) => edges.map((item) => ({ ...item, sort_order: item.id === 'B' ? 0 : 1 })));
  await assert.rejects(s.store.run('map', { key: 'move-B', resources: ['edge:B'], parents: ['root'], write: () => s.write(() => {}) }), /Injected/);
  assert.equal(s.store.canResync('map'), true);
  s.store.draft('map', 'draft', true);
  assert.equal(s.store.canResync('map'), false, 'a draft would be lost');
  s.store.draft('map', 'draft', false);
  s.store.reset('map', structuredClone(s.remote()));
  assert.equal(s.store.hasPending(), false);
  assert.deepEqual(ids(s.store.graph('map')), ['A', 'B']);
  await assert.rejects(s.store.run('map', { key: 'create:C', resources: ['node:C'], write: () => { throw new Error('Offline'); } }), /Offline/);
  assert.equal(s.store.canResync('map'), false, 'an unsaved write would be lost');
});

const createIntent = (payload) => ({ kind: 'createNode', payload: { id: 'new', edgeId: 'edge-new', label: 'As created', parentNodeId: 'root', ...payload } });
const projectWith = (node, parent = 'root') => ({ nodes: [{ id: 'root' }, { id: 'other' }, { id: 'new', ...node }],
  edges: [{ id: 'edge-new', source_node_id: parent, target_node_id: 'new', kind: 'hierarchy', sort_order: 0 }] });

test('a retried create repeats the original request after its idea was edited and moved', async () => {
  const sent = [];
  const api = { createNode: async (_map, payload) => { sent.push(payload); } };
  await executeGraphIntent(api, projectWith({ label: 'As created' }), 'map', createIntent());
  await executeGraphIntent(api, projectWith({ label: 'Renamed', description: 'Notes' }, 'other'), 'map', createIntent());
  assert.equal(sent[1].label, 'As created');
  assert.equal(sent[1].description, undefined);
  assert.equal(sent[1].parentNodeId, 'root');
});

test('a retried create leaves out the connection that was removed since', async () => {
  const sent = [];
  const api = { createNode: async (_map, payload) => { sent.push(payload); } };
  const { nodes } = projectWith({ label: 'As created' });
  const intent = createIntent();
  await executeGraphIntent(api, { nodes, edges: [] }, 'map', { ...intent, payload: { ...intent.payload, operationId: 'create-new' } });
  assert.equal(sent[0].parentNodeId, null);
  assert.equal(sent[0].operationId, 'create-new');
  const { operationId: _none, ...old } = intent.payload;
  await executeGraphIntent(api, { nodes, edges: [] }, 'map', { ...intent, payload: old });
  assert.equal(sent[1].parentNodeId, 'root', 'the server compares a create from 1.1.26 with what it stored');
});

test('a refused create is sent as the project has it now, and its journal says so', async () => {
  const sent = [];
  let disk = [];
  const store = createHierarchySaveCoordinator({
    loadGraph: async () => ({ map: { id: 'map', version: 1 }, ...store.graph('map') }), reorder: async () => {},
    revise: (mapId, intent) => reviseGraphIntent(store.graph(mapId), intent)
  });
  store.setPersistence(async (records) => { disk = records; });
  store.receive('map', { map: { id: 'map', version: 1 }, ...projectWith({ label: 'As created' }) });
  const run = store.run('map', { key: 'create:new', resources: ['node:new'], intent: createIntent(), write: async (intent) => {
    sent.push(intent.payload.parentNodeId);
    if (intent.payload.parentNodeId === 'root') throw Object.assign(new Error('Gone'), { status: 404 });
  } });
  await assert.rejects(run, /Gone/);
  store.editEdges('map', projectWith({}, 'other').edges);
  assert.equal(await store.flushAll(), true);
  assert.equal(sent.at(-1), 'other', 'moving the idea to a parent that exists saves it');
  assert.deepEqual(disk, []);
});

test('an edit waits for the create of its idea and tries a failed one again', async () => {
  let offline = true;
  let created = 0;
  const store = createHierarchySaveCoordinator({ loadGraph: async () => ({ map: { id: 'map', version: 1 }, ...store.graph('map') }), reorder: async () => {} });
  store.receive('map', { map: { id: 'map', version: 1 }, ...projectWith({}) });
  await assert.rejects(store.run('map', { key: 'create:new', resources: ['node:new', 'node:inside'], intent: createIntent(),
    write: async () => { if (offline) throw new Error('Offline'); created += 1; } }));
  await assert.rejects(store.ensureNode('map', 'inside'), /Offline/);
  offline = false;
  await store.ensureNode('map', 'inside');
  assert.equal(created, 1);
  await store.ensureNode('map', 'root');
});

test('a change under more parents than one request may name still settles', async () => {
  const parents = Array.from({ length: 257 }, (_, index) => `p${index}`);
  const reads = [];
  const store = createHierarchySaveCoordinator({ reorder: async () => {}, loadParents: async (_map, ids) => {
    if (ids.length > 256) throw Object.assign(new Error('parentIds must be an array of at most 256 idea ids.'), { status: 400 });
    reads.push(...ids);
    return { map: { id: 'map', version: 1 }, nodes: [], edges: [], orderVersions: {} };
  } });
  store.receive('map', { map: { id: 'map', version: 1 }, nodes: [], edges: [] });
  await store.run('map', { parents, write: async () => {} });
  assert.deepEqual(reads, parents);
  assert.equal(store.hasPending(), false);
});

test('a disconnect waits for the failed create of its idea instead of overtaking it', async () => {
  const sent = [];
  let online = false;
  const store = createHierarchySaveCoordinator({ reorder: async () => {},
    loadParents: async () => ({ map: { id: 'map', version: 1 }, nodes: [], edges: [], orderVersions: {} }) });
  store.receive('map', { map: { id: 'map', version: 1 }, nodes: [], edges: [] });
  const create = store.run('map', { key: 'create:n', resources: ['node:n', 'edge:e'], intent: { kind: 'createNode', payload: { id: 'n', edgeId: 'e' } },
    write: async () => { if (!online) throw Object.assign(new Error('Unavailable'), { status: 503 }); sent.push('create'); } });
  await assert.rejects(create, /Unavailable/);
  const disconnect = store.run('map', { resources: ['edge:e'], removal: true, intent: { kind: 'deleteEdge', edgeId: 'e' },
    write: async () => { sent.push('disconnect'); } });
  await assert.rejects(disconnect, /Unavailable/);
  assert.deepEqual(sent, [], 'nothing is there to disconnect yet');
  assert.equal(store.hasPending(), true);
  online = true;
  assert.equal(await store.flushAll(), true);
  assert.deepEqual(sent, ['create', 'disconnect']);
});
