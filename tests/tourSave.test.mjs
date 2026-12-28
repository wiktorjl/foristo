import assert from 'node:assert/strict';
import test from 'node:test';
import { createTourSaveCoordinator } from '../src/utils/tourSave.mjs';

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const stop = (id) => ({ id, node_id: id, kind: 'node', title: '', notes: '' });
const map = (stops, revision) => ({ id: 'map', tour_stops: JSON.stringify(stops), version: revision, revision });

test('failed tours survive refreshes and switches; explicit retry saves the latest Undo intent', async () => {
  let failing = true;
  let states;
  const calls = [];
  const store = createTourSaveCoordinator({ delay: 100_000, onChange: (value) => { states = value; }, save: async (id, payload) => {
    calls.push({ id, ...payload });
    if (failing) throw new Error('Disconnected');
    return { map: map(payload.stops, 2) };
  } });
  store.receive(map([], 1));
  store.edit('map', [stop('one'), stop('two')]);
  assert.equal(await store.flushAll(), false);
  assert.equal(states.map.error, 'Disconnected');
  store.receive(map([], 1));
  store.receive({ id: 'other', tour_stops: '[]', revision: 8 });
  assert.deepEqual(store.stops('map'), [stop('one'), stop('two')]);
  store.edit('map', [stop('one')], { reuseVersion: true });
  failing = false;
  assert.equal(await store.flushAll(), true);
  // The failed save may have been stored: it is repeated first, and the later
  // edit then builds on it.
  assert.deepEqual(calls.at(-2), { id: 'map', stops: [stop('one'), stop('two')], expectedStops: [], reuseVersion: false });
  assert.deepEqual(calls.at(-1), { id: 'map', stops: [stop('one')], expectedStops: [stop('one'), stop('two')], reuseVersion: true });
  assert.deepEqual(states, {});
  store.receive(map([], 1));
  assert.deepEqual(store.stops('map'), [stop('one')], 'late project lists cannot rewind saved tour content');
});

test('in-flight edits serialize and a refreshed tour cannot silently replace the original conflict guard', async () => {
  const pending = deferred();
  const calls = [];
  const store = createTourSaveCoordinator({ delay: 100_000, onChange: () => {}, save: async (id, payload) => {
    calls.push(payload);
    if (calls.length === 1) return pending.promise;
    return { map: map(payload.stops, 4) };
  } });
  store.receive(map([], 1));
  store.edit('map', [stop('one')]);
  const saving = store.flushAll();
  await Promise.resolve();
  store.edit('map', [stop('one'), stop('two')]);
  store.receive(map([stop('external')], 2));
  pending.resolve({ map: map([stop('one')], 3) });
  assert.equal(await saving, true);
  assert.deepEqual(calls[0].expectedStops, []);
  assert.deepEqual(calls[1].expectedStops, [stop('one')]);
  assert.deepEqual(store.stops('map'), [stop('one'), stop('two')]);
});

test('cleared sessions and restored projects ignore old successful tour replies', async () => {
  for (const reset of ['clear', 'restore']) {
    const pending = deferred();
    const store = createTourSaveCoordinator({ delay: 100_000, onChange: () => {}, save: () => pending.promise });
    store.receive(map([], 1));
    store.edit('map', [stop('one')]);
    const saving = store.flushAll();
    await Promise.resolve();
    if (reset === 'clear') store.clear();
    else store.reset(map([stop('restored')], 10));
    pending.resolve({ map: map([stop('one')], 2) });
    await saving;
    assert.deepEqual(store.stops('map'), reset === 'clear' ? [] : [stop('restored')]);
    assert.equal(store.hasPending(), false);
  }
});

// Compares tours as the server does: an identical tour is acknowledged, any other must build on the saved one.
function tourServer(stops = []) {
  const server = { stops, revision: 1, loseReply: false };
  server.save = async (_id, payload) => {
    const text = JSON.stringify(payload.stops);
    if (text !== JSON.stringify(server.stops)) {
      if (JSON.stringify(payload.expectedStops) !== JSON.stringify(server.stops)) throw Object.assign(new Error('This tour changed in another tab.'), { status: 409 });
      server.stops = payload.stops;
      server.revision += 1;
    }
    if (server.loseReply) { server.loseReply = false; throw new Error('Could not reach server.'); }
    return { map: map(server.stops, server.revision) };
  };
  return server;
}

test('a tour saved without a reply is not mistaken for another tab when typing continues', async () => {
  const server = tourServer();
  const store = createTourSaveCoordinator({ delay: 100_000, onChange: () => {}, save: server.save });
  store.receive(map([], 1));
  store.edit('map', [stop('one')]);
  server.loseReply = true;
  assert.equal(await store.flushAll(), false);
  store.edit('map', [{ ...stop('one'), notes: 'Typed since' }]);
  assert.equal(await store.flushAll(), true);
  assert.equal(server.stops[0].notes, 'Typed since');
});

test('an unsaved tour returns from the journal, and never replaces a newer one', async () => {
  for (const changed of [false, true]) {
    let disk = [];
    const closed = createTourSaveCoordinator({ delay: 100_000, onChange: () => {}, save: async () => { throw new Error('Offline'); } });
    closed.setPersistence(async (records) => { disk = structuredClone(records); });
    closed.receive(map([stop('one')], 1));
    closed.edit('map', [{ ...stop('one'), notes: 'My talk' }]);
    await closed.flushAll();
    // Signing out writes the draft while the workspace is being cleared.
    const kept = closed.checkpoint();
    closed.setPersistence(null);
    closed.clear();
    await kept;

    const server = tourServer(changed ? [stop('theirs')] : [stop('one')]);
    let states;
    const reopened = createTourSaveCoordinator({ delay: 100_000, onChange: (value) => { states = value; }, save: server.save });
    reopened.restore(disk);
    reopened.receive(map(server.stops, server.revision));
    assert.equal(reopened.stops('map')[0].notes, 'My talk');
    assert.equal(await reopened.flushAll(), !changed);
    assert.equal(reopened.stops('map')[0].notes, 'My talk');
    assert.deepEqual(server.stops, changed ? [stop('theirs')] : [{ ...stop('one'), notes: 'My talk' }]);
    assert.equal(states.map?.httpStatus, changed ? 409 : undefined);
  }
});
