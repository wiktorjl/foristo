import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createNodeSaveQueue } from '../src/utils/nodeSaveQueue.mjs';
import { createPositionSaveCoordinator, mergePositionRecords } from '../src/utils/positionSave.mjs';
import { createSaveLifecycle } from '../src/utils/saveLifecycle.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('receipt retries retain their exact payload before newer edits advance the content revision', async (t) => {
  const writes = [], first = deferred();
  let next = 0;
  const queue = createNodeSaveQueue({ delay: 60_000, onChange() {}, preserveFailed: true,
    capture: () => ({ expectedRevision: 6 }), prepare: (_map, _id, _patch, options) => ({ ...options, operationId: `op-${++next}` }),
    save: async (_map, _id, patch, options) => {
      writes.push({ patch, options });
      if (writes.length === 1) await first.promise;
      return { node: { content_revision: writes.length === 2 ? 7 : 8 } };
    } });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { description: 'First text' });
  const pending = queue.flushAll();
  queue.enqueue('map', 'idea', { description: 'More text' });
  first.reject(new Error('response lost'));
  assert.equal(await pending, false);
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes[2], { patch: { description: 'More text' }, options: { expectedRevision: 7, operationId: 'op-2' } });
});

test('a conflict retains the draft through retry and requires an explicit resolution', async (t) => {
  const writes = [];
  let conflict = true;
  const queue = createNodeSaveQueue({ delay: 60_000, onChange() {}, preserveFailed: true,
    save: async (_map, _id, patch, options) => {
      writes.push({ patch, options });
      if (conflict) throw Object.assign(new Error('Changed elsewhere'), { code: 'NODE_REVISION_CONFLICT', node: { id: 'idea', content_revision: 4, description: 'Their text' } });
    } });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { description: 'My text' });
  assert.equal(await queue.flushAll(), false);
  assert.equal(await queue.flushAll(), false);
  assert.equal(writes.length, 1);
  assert.equal(queue.overlay({ id: 'idea' }).description, 'My text');
  queue.resolve('idea', true);
  conflict = false;
  assert.equal(await queue.flushAll(), true);
  assert.equal(writes[1].options.expectedRevision, 4);
});

test('a retry stays pending through journal persistence and server acknowledgment', { timeout: 10_000 }, async (t) => {
  const durable = deferred(), acknowledge = deferred();
  let states = {}, writes = 0, holdPersistence = false, settled = false;
  const queue = createNodeSaveQueue({ delay: 60_000, preserveFailed: true,
    onChange: (next) => { states = next; },
    save: async () => { if (++writes === 1) throw new Error('Offline'); await acknowledge.promise; }
  });
  t.after(() => { durable.resolve(); acknowledge.resolve(); queue.clear(); });
  queue.setPersistence(async () => { if (holdPersistence) await durable.promise; });
  queue.enqueue('map', 'idea', { description: 'Keep my draft' });
  assert.equal(await queue.flushAll(), false);
  await queue.checkpoint();
  assert.equal(queue.status('map'), 'error');
  holdPersistence = true;
  const retry = queue.flushAll().then((result) => { settled = true; return result; });
  await setImmediate();
  assert.equal(states.idea.status, 'saving');
  assert.equal(queue.hasPending(), true);
  assert.equal(settled, false);
  assert.equal(writes, 1, 'the retry waits for durable storage before sending');
  durable.resolve();
  while (writes < 2) await setImmediate();
  assert.equal(queue.status('map'), 'saving');
  assert.equal(settled, false, 'flushAll still waits for the response');
  acknowledge.resolve();
  assert.equal(await retry, true);
  assert.equal(queue.status('map'), 'saved');
  assert.equal(queue.hasPending(), false);
});

test('persistence completes before transmission and restores an interrupted immutable batch', async (t) => {
  let disk = [], sent = 0;
  const saved = [];
  const queue = createNodeSaveQueue({ delay: 60_000, onChange() {}, preserveFailed: true,
    capture: () => ({ expectedRevision: 2 }), prepare: (_map, _id, _patch, options) => ({ ...options, operationId: 'durable-operation' }),
    save: async () => { sent++; assert.equal(disk[0].batch.options.operationId, 'durable-operation'); throw new Error('offline'); } });
  t.after(queue.clear);
  queue.setPersistence(async (snapshot) => { disk = structuredClone(snapshot); });
  queue.enqueue('map', 'idea', { label: 'Preserve me' });
  assert.equal(await queue.flushAll(), false);
  await queue.checkpoint();
  const restored = createNodeSaveQueue({ onChange() {}, preserveFailed: true, save: async (...args) => saved.push(args) });
  t.after(restored.clear);
  restored.restore(disk);
  assert.equal(await restored.flushAll(), true);
  assert.equal(sent, 1);
  assert.deepEqual(saved[0], ['map', 'idea', { label: 'Preserve me' }, { expectedRevision: 2, operationId: 'durable-operation' }]);
});

test('position retries retain the latest drag, serialize writes, and overlay an older read after saving', async () => {
  let nodes = [{ id: 'n', x: 0, y: 0 }];
  const requests = [deferred(), deferred()];
  const writes = [];
  const lane = createPositionSaveCoordinator({ graph: () => ({ nodes }), generation: () => 1,
    save: async (_map, payload) => { const index = writes.length; writes.push(payload); await requests[index].promise; } });
  const readEpoch = lane.epoch('map');
  nodes = [{ id: 'n', x: 10, y: 20 }];
  const first = lane.save('map', nodes);
  nodes = [{ id: 'n', x: 30, y: 40 }];
  const second = lane.save('map', nodes);
  await setImmediate();
  assert.equal(writes.length, 1);
  requests[0].resolve(); await setImmediate();
  assert.equal(writes.length, 2);
  requests[1].resolve(); await Promise.all([first, second]);
  assert.equal(lane.hasPending(), false);
  assert.deepEqual(lane.overlay('map', [{ id: 'n', x: 0, y: 0 }], readEpoch), nodes);
});

test('every save lifecycle drains upload follow-up edits before reporting success', async () => {
  const order = [];
  const lane = (name) => ({ hasPending: () => false, flushAll: async () => { order.push(name); return true; } });
  const lifecycle = createSaveLifecycle({ metadata: lane('metadata'), creations: lane('creations'), hierarchy: lane('hierarchy'),
    content: lane('content'), positions: lane('positions'), tours: lane('tours'), mutations: async () => order.push('uploads') });
  assert.equal(await lifecycle.flushAll(), true);
  assert.deepEqual(order, ['metadata', 'creations', 'hierarchy', 'content', 'positions', 'tours', 'uploads', 'content', 'hierarchy', 'positions', 'tours']);
});

test('pending uploads keep beforeunload protection active', () => {
  const empty = { hasPending: () => false, status: () => 'saved', flushAll: async () => true };
  const lifecycle = createSaveLifecycle({ metadata: empty, hierarchy: empty, content: empty, positions: empty, tours: empty,
    mutations: async () => {}, mutationsPending: () => true });
  assert.equal(lifecycle.hasPending(), true);
});

test('shared save status includes failed content and layout with project isolation', async () => {
  const empty = { hasPending: () => false, status: () => 'saved' };
  const content = createNodeSaveQueue({ delay: 60_000, onChange() {}, save: async () => { throw new Error('Offline'); } });
  content.enqueue('project', 'idea', { label: 'My draft' });
  const lifecycle = createSaveLifecycle({ metadata: empty, hierarchy: empty, content, positions: empty, tours: empty });
  assert.equal(lifecycle.hasPending(), true);
  assert.equal(lifecycle.status('project'), 'saving');
  await content.flushAll();
  assert.equal(lifecycle.status('project'), 'error');
  assert.equal(lifecycle.status('other-project'), 'saved');
  content.clear();
  assert.equal(lifecycle.status(), 'saved');
});

test('moves that never reached the server return from the journal with where they started', async () => {
  let disk = [], online = false;
  const nodes = [{ id: 'n', x: 0, y: 0 }, { id: 'still', x: 5, y: 5 }];
  const closed = createPositionSaveCoordinator({ graph: () => ({ nodes }), generation: () => 1, save: async () => { throw new Error('Offline'); } });
  closed.setPersistence(async (records) => { disk = structuredClone(records); });
  closed.overlay('map', [{ id: 'n', x: 0, y: 0 }, { id: 'still', x: 5, y: 5 }]);
  for (const x of [10, 30]) {
    nodes[0] = { id: 'n', x, y: 20 };
    await assert.rejects(closed.save('map', [nodes[0]]));
  }
  await closed.checkpoint();
  assert.deepEqual(disk, [{ id: 'map', mapId: 'map', positions: [{ from: { x: 0, y: 0 }, id: 'n', x: 30, y: 20 }] }]);

  const writes = [];
  const reopened = createPositionSaveCoordinator({ graph: () => ({ nodes: [{ id: 'n', x: 0, y: 0 }] }), generation: () => 1,
    save: async (_map, payload) => { writes.push(structuredClone(payload)); if (!online) throw new Error('Offline'); } });
  reopened.setPersistence(async (records) => { disk = structuredClone(records); });
  await reopened.restore(disk);
  assert.equal(reopened.hasPending(), true);
  assert.deepEqual(reopened.overlay('map', [{ id: 'n', x: 0, y: 0 }]), [{ id: 'n', x: 30, y: 20 }]);
  online = true;
  assert.equal(await reopened.flushAll(), true);
  assert.deepEqual(writes, [disk0(), disk0()]);
  await reopened.checkpoint();
  assert.deepEqual(disk, []);
  function disk0() { return [{ from: { x: 0, y: 0 }, id: 'n', x: 30, y: 20 }]; }
});

test('the later of two closed tabs decides where an idea it moved belongs', () => {
  const record = (...positions) => ({ id: 'map', mapId: 'map', positions });
  assert.deepEqual(mergePositionRecords(record({ id: 'a', x: 1 }, { id: 'b', x: 1 }), record({ id: 'b', x: 2 })).positions, [{ id: 'a', x: 1 }, { id: 'b', x: 2 }]);
});

test('positions of a project deleted elsewhere are given up instead of blocking other saves', async () => {
  const lane = createPositionSaveCoordinator({ graph: () => ({ nodes: [{ id: 'n', x: 1, y: 1 }] }), generation: () => 1,
    save: async () => { throw Object.assign(new Error('Mind map not found.'), { status: 404 }); } });
  await assert.rejects(lane.save('map', [{ id: 'n', x: 1, y: 1 }]));
  assert.equal(lane.hasPending(), false);
});

test('a lane that cannot save does not keep the later ones from trying', async () => {
  const tried = [];
  const lane = (name, saved) => ({ hasPending: () => !saved, flushAll: async () => { tried.push(name); return saved; } });
  const lifecycle = createSaveLifecycle({ metadata: lane('metadata', false), hierarchy: lane('hierarchy', false),
    content: lane('content', true), positions: lane('positions', true), tours: lane('tours', true) });
  assert.equal(await lifecycle.flushAll(), false);
  assert.deepEqual(tried, ['metadata', 'hierarchy', 'content', 'positions', 'tours']);
});
