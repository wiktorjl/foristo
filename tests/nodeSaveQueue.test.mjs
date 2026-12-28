import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { createNodeSaveQueue } from '../src/utils/nodeSaveQueue.mjs';
import { createSaveBatcher } from '../src/utils/saveBatch.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup(t, save, onSaved = () => {}) {
  let states = {};
  const queue = createNodeSaveQueue({
    save,
    onSaved,
    onChange: (next) => { states = next; },
    delay: 60_000
  });
  t.after(() => queue.clear());
  return { queue, states: () => states };
}

test('a replay only advances queued typing to its own acknowledged revision', async (t) => {
  const response = deferred();
  const revisions = [];
  const { queue } = setup(t, (_map, _id, _patch, options) => {
    revisions.push(options.expectedRevision);
    return response.promise;
  });
  queue.enqueue('map', 'node', { label: 'first' }, { expectedRevision: 1 });
  const flushing = queue.flushAll();
  queue.enqueue('map', 'node', { label: 'continued' });
  response.resolve({ replayed: true, acknowledgedRevision: 2, node: { content_revision: 3 } });
  await flushing;
  assert.deepEqual(revisions, [1, 2]);
});

test('rapid edits merge fields and save the latest label together', async (t) => {
  const writes = [];
  const { queue, states } = setup(t, async (...args) => writes.push(args));
  queue.enqueue('map-a', 'idea', { label: 'First draft' });
  queue.enqueue('map-a', 'idea', { description: 'Keep these notes' });
  queue.enqueue('map-a', 'idea', { label: 'Final label' });
  assert.equal(states().idea.status, 'saving');
  assert.deepEqual(queue.overlay({ id: 'idea', label: 'Server label', color: 'sky' }), {
    id: 'idea', label: 'Final label', description: 'Keep these notes', color: 'sky'
  });
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes, [['map-a', 'idea', { label: 'Final label', description: 'Keep these notes' }, {}]]);
  assert.deepEqual(states(), {});
  assert.equal(queue.hasPending(), false);
});

test('a failed save stays visibly unsaved and retry preserves all fields', async (t) => {
  const writes = [];
  let offline = true;
  const { queue, states } = setup(t, async (...args) => {
    writes.push(args);
    if (offline) throw new Error('Offline');
  });
  queue.enqueue('map-a', 'idea', { label: 'My idea', description: 'Unsaved notes' });
  assert.equal(await queue.flushAll(), false);
  assert.equal(states().idea.status, 'error');
  assert.equal(queue.overlay({ id: 'idea', description: 'Server copy' }).description, 'Unsaved notes');
  offline = false;
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(states(), {});
});

test('edits made during a request are serialized and retain the latest values', async (t) => {
  const requests = [deferred(), deferred()];
  const writes = [];
  let activeWrites = 0;
  let peakWrites = 0;
  const { queue } = setup(t, async (mapId, id, patch) => {
    const index = writes.length;
    writes.push({ mapId, id, patch });
    peakWrites = Math.max(peakWrites, ++activeWrites);
    await requests[index].promise;
    activeWrites--;
  });
  queue.enqueue('map-a', 'idea', { label: 'First', description: 'Original notes' });
  const firstFlush = queue.flushAll();
  queue.enqueue('map-a', 'idea', { label: 'Newest' });
  const concurrentFlush = queue.flushAll();
  assert.equal(writes.length, 1);
  assert.equal(queue.overlay({ id: 'idea' }).label, 'Newest');
  requests[0].resolve();
  await setImmediate();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].patch, { label: 'Newest' });
  requests[1].resolve();
  assert.deepEqual(await Promise.all([firstFlush, concurrentFlush]), [true, true]);
  assert.equal(peakWrites, 1);
});

test('retry after an in-flight failure keeps newer edits over failed values', async (t) => {
  const firstRequest = deferred();
  const writes = [];
  const { queue, states } = setup(t, async (_mapId, _id, patch) => {
    writes.push(patch);
    if (writes.length === 1) await firstRequest.promise;
  });
  queue.enqueue('map-a', 'idea', { label: 'Old', description: 'Keep notes' });
  const pending = queue.flushAll();
  queue.enqueue('map-a', 'idea', { label: 'New' });
  firstRequest.reject(new Error('Connection lost'));
  assert.equal(await pending, false);
  assert.equal(states().idea.status, 'error');
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes[1], { label: 'New', description: 'Keep notes' });
});

for (const outcome of ['success', 'failure']) {
  test(`clearing account state ignores an old request's ${outcome}`, async (t) => {
    const oldRequest = deferred();
    const saved = [];
    const { queue, states } = setup(t, async (mapId) => {
      if (mapId === 'old-account-map') await oldRequest.promise;
    }, (...args) => saved.push(args));
    queue.enqueue('old-account-map', 'idea', { label: 'Old account' });
    const oldFlush = queue.flushAll();
    queue.clear();
    queue.enqueue('new-account-map', 'idea', { label: 'New account' });
    if (outcome === 'success') oldRequest.resolve();
    else oldRequest.reject(new Error('Old request failed'));
    await oldFlush;
    assert.deepEqual(saved, []);
    assert.deepEqual(states(), { idea: { mapId: 'new-account-map', status: 'saving' } });
    assert.equal(queue.overlay({ id: 'idea' }).label, 'New account');
    assert.equal(await queue.flushAll(), true);
    assert.deepEqual(saved, [['new-account-map', 'idea', { label: 'New account' }]]);
  });
}

test('discard waits for an in-flight save before cancellation and removes its automatic retry', async (t) => {
  const running = deferred();
  const writes = [];
  const { queue, states } = setup(t, async (_mapId, _id, patch) => {
    writes.push(patch);
    await running.promise;
  });
  queue.enqueue('map', 'node', { asset_ids: ['pending-asset'] });
  const flushing = queue.flushNode('node');
  const settling = queue.discard('node');
  assert.ok(settling instanceof Promise);
  running.reject(new Error('uncertain create outcome'));
  await settling;
  await flushing;
  assert.deepEqual(states(), {});
  assert.equal(await queue.flushAll(), true);
  assert.equal(writes.length, 1, 'discarded entries cannot restart their create/save');
});

const refusal = (message = 'Too long') => Object.assign(new Error(message), { status: 400 });
// A server that refuses long titles, as the app's does, and keeps what it accepts.
function refusingServer() {
  const saved = {}, writes = [];
  let revision = 1, next = 0;
  const options = { delay: 60_000, preserveFailed: true,
    capture: () => ({ expectedRevision: revision }),
    prepare: (_map, _id, _patch, batch) => ({ ...batch, operationId: `op-${++next}` }),
    save: async (_map, _id, patch, batch) => {
      writes.push({ patch, options: batch });
      if (patch.label?.length > 10) throw refusal();
      assert.equal(batch.expectedRevision, revision, 'no false conflict');
      Object.assign(saved, patch);
      return { node: { content_revision: ++revision } };
    } };
  return { saved, writes, options };
}

test('a refused field never blocks the other fields, newer edits or its own correction', async (t) => {
  let states = {};
  const { saved, writes, options } = refusingServer();
  const queue = createNodeSaveQueue({ ...options, onChange: (next) => { states = next; } });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { label: 'x'.repeat(11), description: 'Notes', is_starred: 1 });
  assert.equal(await queue.flushAll(), false);
  assert.deepEqual(saved, { description: 'Notes', is_starred: 1 });
  assert.equal(states.idea.status, 'error');
  assert.equal(states.idea.message, 'Too long');
  assert.deepEqual(states.idea.refused, ['label']);
  assert.equal(queue.hasPending(), true, 'closing the window still warns');
  assert.equal(queue.overlay({ id: 'idea' }).label, 'x'.repeat(11));

  queue.enqueue('map', 'idea', { description: 'Later notes' });
  await queue.flushAll();
  assert.equal(saved.description, 'Later notes');

  queue.enqueue('map', 'idea', { label: 'Short' });
  assert.equal(await queue.flushAll(), true);
  assert.equal(saved.label, 'Short');
  assert.deepEqual(states, {});
  assert.equal(new Set(writes.map((write) => write.options.operationId)).size, writes.length, 'refused content gets a new receipt');
});

test('timed saves skip a refused field and do not resend it', async (t) => {
  const { saved, writes, options } = refusingServer();
  const queue = createNodeSaveQueue({ ...options, delay: 5, onChange() {} });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { label: 'x'.repeat(11) });
  await sleep(30);
  assert.equal(writes.length, 1);
  queue.enqueue('map', 'idea', { description: 'Notes' });
  await sleep(30);
  assert.equal(saved.description, 'Notes');
  assert.equal(writes.length, 2);
  assert.equal(queue.status('map'), 'error');
});

test('an idea stuck in the journal of 1.1.26 recovers its later notes and accepts a correction', async (t) => {
  const { saved, options } = refusingServer();
  const queue = createNodeSaveQueue({ ...options, onChange() {} });
  t.after(queue.clear);
  queue.restore([{ id: 'idea', mapId: 'map', patch: { description: 'Typed after the title' }, options: { expectedRevision: 1 },
    batch: { patch: { label: 'x'.repeat(600) }, options: { expectedRevision: 1, operationId: 'stuck-operation' } } }]);
  assert.equal(await queue.flushAll(), false);
  assert.deepEqual(saved, { description: 'Typed after the title' });
  queue.enqueue('map', 'idea', { label: 'Fixed' });
  assert.equal(await queue.flushAll(), true);
  assert.equal(saved.label, 'Fixed');
});

test('a title corrected while its refused save was in flight is sent, not held back', async (t) => {
  const first = deferred();
  const writes = [];
  const queue = createNodeSaveQueue({ delay: 60_000, preserveFailed: true, onChange() {}, save: async (_map, _id, patch) => {
    writes.push(patch);
    if (writes.length === 1) { await first.promise; throw refusal(); }
  } });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { label: 'Too long' });
  const flushing = queue.flushAll();
  queue.enqueue('map', 'idea', { label: 'Fine' });
  first.resolve();
  assert.equal(await flushing, true);
  assert.deepEqual(writes, [{ label: 'Too long' }, { label: 'Fine' }]);
});

test('discarding a refused change keeps the idea\'s other unsaved edits', async (t) => {
  const { saved, options } = refusingServer();
  const queue = createNodeSaveQueue({ ...options, onChange() {} });
  t.after(queue.clear);
  queue.enqueue('map', 'idea', { label: 'x'.repeat(11) });
  await queue.flushAll();
  queue.enqueue('map', 'idea', { description: 'Notes' });
  queue.discardRefused('idea');
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(saved, { description: 'Notes' });
});

test('images and their files are resent together after another field is refused', async (t) => {
  const { writes, options } = refusingServer();
  const queue = createNodeSaveQueue({ ...options, onChange() {} });
  t.after(queue.clear);
  const files = { images: [{ asset_id: 'a' }], asset_ids: ['a'], attachment_labels: {} };
  queue.enqueue('map', 'idea', { ...files, label: 'x'.repeat(11) });
  await queue.flushAll();
  assert.deepEqual(writes.map((write) => Object.keys(write.patch).length), [4, 3, 1]);
  assert.deepEqual(writes[1].patch, files);
});

test('a slow save is followed by the next timed one, not by another at once', async (t) => {
  let writes = 0;
  const queue = createNodeSaveQueue({ delay: 40, maxWait: 80, preserveFailed: true, onChange() {},
    save: async () => { writes += 1; await sleep(15); } });
  t.after(queue.clear);
  const started = Date.now();
  while (Date.now() - started < 400) { queue.enqueue('map', 'idea', { description: `${Date.now()}` }); await sleep(3); }
  assert.ok(writes >= 2 && writes <= 6, `${writes} saves in 400 ms of typing with an 80 ms cap`);
  assert.equal(await queue.flushAll(), true);
});

test('a browser that cannot keep the journal still saves to the server', async (t) => {
  const writes = [];
  const queue = createNodeSaveQueue({ delay: 60_000, preserveFailed: true, onChange() {}, save: async (_map, _id, patch) => { writes.push(patch); } });
  t.after(queue.clear);
  queue.setPersistence(async () => { throw new Error('Quota exceeded'); });
  queue.enqueue('map', 'idea', { description: 'Keep this' });
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes, [{ description: 'Keep this' }]);
});

test('ideas edited together are saved in one request, after one journal write that holds them all', async () => {
  const requests = [], journal = [];
  const save = createSaveBatcher({ single: async (_map, id) => { requests.push([id]); return {}; },
    many: async (_map, updates) => { requests.push(updates.map(({ id }) => id)); return { results: updates.map(() => ({})) }; } });
  const queue = createNodeSaveQueue({ save, onChange() {}, delay: 5, preserveFailed: true, prepare: (_map, _id, _patch, options) => options });
  // A slow journal, as IndexedDB is: a write for each idea would send them one by one.
  queue.setPersistence(async (records) => { await sleep(5); journal.push(records.filter(({ batch }) => batch).length); });
  const ids = Array.from({ length: 30 }, (_, index) => `idea-${index}`);
  queue.enqueueMany('map', ids.map((id) => ({ id, patch: { color: 'sky' } })));
  while (queue.hasPending()) await sleep(5);
  assert.deepEqual(requests, [ids]);
  assert.equal(journal.find((count) => count), 30);
  // Another edit to one of them is on its own again.
  queue.enqueueMany('map', ids.slice(0, 3).map((id) => ({ id, patch: { color: 'rose' } })));
  queue.enqueue('map', ids[0], { label: 'typed' });
  while (queue.hasPending()) await sleep(5);
  assert.deepEqual(requests.slice(1).flat().sort(), ids.slice(0, 3).sort());
});
