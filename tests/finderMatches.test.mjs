import test from 'node:test';
import assert from 'node:assert/strict';
import { finderMatches } from '../src/utils/finderMatches.mjs';

test('server search keeps current results and deep note matches despite older cached rows', () => {
  const remoteNodes = [{ id: 'a', label: 'Current label', description: 'excerpt before the matching word' }];
  assert.deepEqual(finderMatches({ query: 'needle', localNodes: [{ id: 'a', label: 'Old label' }], remoteNodes, pendingNodeIds: [] }), remoteNodes);
});

test('pending edits replace server results and unsaved removals suppress stale hits', () => {
  const draft = { id: 'draft', label: 'needle in a new idea' };
  assert.deepEqual(finderMatches({ query: 'needle', localNodes: [{ id: 'changed', label: 'No longer matching' }, draft],
    remoteNodes: [{ id: 'changed', label: 'needle' }, { id: 'deleted', label: 'needle' }],
    pendingNodeIds: ['changed', 'deleted', 'draft'] }), [draft]);
});

test('the closest name comes first, whichever order and copy the ideas come in', () => {
  const node = (id, label, description = '') => ({ id, label, description, map_id: 'm' });
  const nodes = [node('note', 'Advisory locks', 'see database locks'), node('inside', 'About database locks'),
    node('start', 'Database locks in SQLite'), node('exact', 'Database locks')];
  const ids = (options) => finderMatches({ query: 'database locks', currentMapId: 'm', pendingNodeIds: [], localNodes: nodes, ...options }).map(({ id }) => id);
  assert.deepEqual(ids({ remoteNodes: null }), ['exact', 'start', 'inside', 'note']);
  assert.deepEqual(ids({ remoteNodes: nodes.slice(0, 3), pendingNodeIds: ['exact'] }), ['exact', 'start', 'inside', 'note']);
});
