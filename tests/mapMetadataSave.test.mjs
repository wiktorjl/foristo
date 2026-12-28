import assert from 'node:assert/strict';
import test from 'node:test';
import { createMapMetadataSaveCoordinator } from '../src/utils/mapMetadataSave.mjs';

test('project renames serialize, retain latest intent and reject stale metadata reads', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const queue = createMapMetadataSaveCoordinator({ delay: 100_000, onChange: () => {}, save: async (id, patch) => {
    calls.push(patch.title);
    if (calls.length === 1) await held;
  } });
  const before = queue.epoch('map');
  queue.edit('map', { title: 'First' });
  const flushing = queue.flushAll();
  queue.edit('map', { title: 'Latest' });
  assert.deepEqual(calls, ['First']);
  assert.equal(queue.overlay({ id: 'map', title: 'Old' }).title, 'Latest');
  release();
  assert.equal(await flushing, true);
  assert.deepEqual(calls, ['First', 'Latest']);
  assert.equal(queue.overlay({ id: 'map', title: 'Old' }, before).title, 'Latest');
  assert.equal(queue.overlay({ id: 'map', title: 'External' }, queue.epoch('map')).title, 'External');
});

test('failed metadata stays pending through reads and retry; deleting or resetting drops it', async () => {
  let failing = true;
  let states;
  let saved;
  const queue = createMapMetadataSaveCoordinator({ delay: 100_000, onChange: (value) => { states = value; }, save: async (id, patch) => {
    if (failing) throw new Error('Unavailable');
    saved = patch;
  } });
  queue.edit('map', { title: 'Keep this' });
  assert.equal(await queue.flushAll(), false);
  assert.equal(states.map.status, 'error');
  assert.equal(queue.overlay({ id: 'map', title: 'Old' }).title, 'Keep this');
  failing = false;
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(saved, { title: 'Keep this' });
  queue.edit('map', { title: 'Deleted' });
  queue.discard('map');
  assert.equal(queue.hasPending(), false);
  queue.edit('other', { title: 'Old account' });
  queue.clear();
  assert.equal(queue.hasPending(), false);
  assert.equal(queue.overlay({ id: 'other', title: 'New account' }).title, 'New account');
});

test('a rename that never reached the server returns from the journal', async () => {
  let disk = [];
  const closed = createMapMetadataSaveCoordinator({ delay: 100_000, onChange() {}, onSaved() {}, save: async () => { throw new Error('Offline'); } });
  closed.setPersistence(async (records) => { disk = structuredClone(records); });
  closed.edit('map', { title: 'New name' });
  await closed.flushAll();
  await closed.checkpoint();
  const saved = [];
  const reopened = createMapMetadataSaveCoordinator({ delay: 100_000, onChange() {}, onSaved() {}, save: async (...args) => { saved.push(args); } });
  reopened.restore(disk);
  assert.equal(reopened.overlay({ id: 'map', title: 'Old name' }).title, 'New name');
  assert.equal(await reopened.flushAll(), true);
  assert.deepEqual(saved, [['map', { title: 'New name' }]]);
});
