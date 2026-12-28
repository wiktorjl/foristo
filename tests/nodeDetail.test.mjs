import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeConnections } from '../src/utils/nodeConnections.mjs';
import { nodeViewMode, rememberNodeViewMode } from '../src/utils/nodeViewMode.mjs';

function withLocalStorage(storage, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => storage });
  try { run(); } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) };
}

test('connections list parents, children in sibling order, and cross-links from either end', () => {
  const nodes = ['root', 'idea', 'first', 'second', 'linked', 'source'].map((id) => ({ id, label: id }));
  const hierarchy = (id, source, target, order) => ({ id, kind: 'hierarchy', source_node_id: source, target_node_id: target, sort_order: order });
  const link = (id, source, target) => ({ id, kind: 'reference', source_node_id: source, target_node_id: target });
  const edges = [
    hierarchy('h1', 'root', 'idea', 0), hierarchy('h2', 'idea', 'second', 2), hierarchy('h3', 'idea', 'first', 1),
    hierarchy('h4', 'idea', 'gone', 3), link('r1', 'idea', 'linked'), link('r2', 'source', 'idea'), link('r3', 'idea', 'gone'),
    link('r4', 'root', 'linked')
  ];
  const connections = nodeConnections('idea', nodes, edges);
  assert.deepEqual(connections.parents.map((node) => node.id), ['root']);
  assert.deepEqual(connections.children.map((node) => node.id), ['first', 'second'], 'ideas missing from the map are left out');
  assert.deepEqual(connections.crossLinks.map(({ edge, node }) => [edge.id, node.id]), [['r1', 'linked'], ['r2', 'source']]);
  assert.equal(connections.count, 5);
  assert.deepEqual(nodeConnections('alone', nodes, edges), { parents: [], children: [], crossLinks: [], count: 0 });
});

const last = { newNoteView: 'source', noteView: 'last' };

test('empty notes open for writing and notes with text for reading, unless the settings say otherwise', () => {
  withLocalStorage(memoryStorage({ turbo_node_view_modes: JSON.stringify({ idea: 'live' }) }), () => {
    const empty = { id: 'idea', description: ' \n ', detail_view_mode: 'reading' };
    const written = { id: 'idea', description: 'Text', detail_view_mode: 'live' };
    assert.equal(nodeViewMode(null), 'reading');
    assert.equal(nodeViewMode(empty), 'live');
    assert.equal(nodeViewMode(empty, { newNoteView: 'source', noteView: 'reading' }), 'source');
    assert.equal(nodeViewMode(written), 'reading', 'the default does not depend on earlier choices');
    assert.equal(nodeViewMode(empty, { newNoteView: 'live', noteView: 'reading' }), 'live');
    for (const noteView of ['reading', 'live', 'source']) assert.equal(nodeViewMode(written, { newNoteView: 'source', noteView }), noteView);
  });
});

test('with "Last used", notes open in the view remembered here, else the one an older version saved', () => {
  const storage = memoryStorage({ turbo_node_view_modes: JSON.stringify({ old: 'raw', other: 'markdown' }) });
  withLocalStorage(storage, () => {
    assert.equal(nodeViewMode({ id: 'old', description: '  ' }, last), 'source', 'empty notes open ready to write');
    assert.equal(nodeViewMode({ id: 'old', description: 'Text', detail_view_mode: 'live' }, last), 'source');
    assert.equal(nodeViewMode({ id: 'saved', description: 'Text', detail_view_mode: 'live' }, last), 'live');
    assert.equal(nodeViewMode({ id: 'new', description: 'Text', detail_view_mode: 'markdown' }, last), 'reading');
    assert.equal(nodeViewMode({ id: 'new', description: 'Text' }, last), 'reading');
    rememberNodeViewMode('new', 'live');
    assert.equal(nodeViewMode({ id: 'new', description: 'Text' }, last), 'live');
    assert.deepEqual(JSON.parse(storage.values.get('turbo_node_view_modes')), { old: 'raw', other: 'markdown', new: 'live' });
  });
});

test('unreadable or blocked view-mode storage falls back to reading', () => {
  const corrupt = memoryStorage({ turbo_node_view_modes: '{not json' });
  withLocalStorage(corrupt, () => {
    assert.equal(nodeViewMode({ id: 'idea', description: 'Text' }, last), 'reading');
    rememberNodeViewMode('idea', 'raw');
    assert.deepEqual(JSON.parse(corrupt.values.get('turbo_node_view_modes')), { idea: 'source' }, 'a corrupt record is replaced');
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Access is denied for this document.'); } });
  try {
    assert.equal(nodeViewMode({ id: 'idea', description: 'Text' }, last), 'reading');
    assert.doesNotThrow(() => rememberNodeViewMode('idea', 'live'));
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});
