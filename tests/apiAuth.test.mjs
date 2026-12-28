import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map();
const events = new EventTarget();
const listeners = { unauthorized: 0 };
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  }
});
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: Object.assign(events, {
    dispatchEvent: (event) => {
      if (event.type === 'turbo:unauthorized') listeners.unauthorized += 1;
      return EventTarget.prototype.dispatchEvent.call(events, event);
    }
  })
});
Object.defineProperty(globalThis, 'document', { configurable: true, value: { baseURI: 'http://turbo.test/' } });

const { api } = await import('../src/utils/api.js');

test('legacy colors in undo creations and edits are normalized without adding colors to unrelated patches', async () => {
  reset('color-owner');
  const bodies = [];
  globalThis.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({ node: {} });
  };
  await api.createNode('map', { label: 'Restored idea', color: 'legacy-purple' });
  await api.updateNode('map', 'idea', { color: 'legacy-purple' });
  await api.updateNode('map', 'idea', { color: 'amber' });
  await api.updateNode('map', 'idea', { label: 'Renamed' });
  assert.deepEqual(bodies, [{ label: 'Restored idea', color: 'default' }, { color: 'default' }, { color: 'amber' }, { label: 'Renamed' }]);
});

test('structural writes ask for edge deltas, so a reply never carries every connection of the project', async () => {
  reset('delta-owner');
  const headers = [];
  globalThis.fetch = async (_url, options) => {
    headers.push(new Headers(options.headers).get('X-Turbo-Response'));
    return Response.json({ map: {} });
  };
  await api.createNode('map', { label: 'Idea' });
  await api.createEdge('map', { source_node_id: 'a', target_node_id: 'b' });
  await api.deleteNode('map', 'a');
  await api.deleteEdge('map', 'edge');
  await api.reorderSiblings('map', { parentNodeId: 'a', edgeIds: [], expectedVersion: 1 });
  assert.deepEqual(headers, Array(5).fill('delta'));
});

test('AI activity counts overlapping requests, settles on failure, and does not replay paid requests', async () => {
  const { getAIActivity, subscribeToAIActivity, waitForPendingMutations } = await import('../src/utils/api.js');
  reset('ai-owner');
  const pending = [];
  const counts = [];
  const unsubscribe = subscribeToAIActivity(() => counts.push(getAIActivity()));
  globalThis.fetch = (_url, options) => new Promise((resolve, reject) => pending.push({ resolve, reject, options }));
  const first = api.requestAI({ type: 'llm', level: 'simple', prompt: 'one' });
  const second = api.requestAI({ type: 'llm', level: 'medium', prompt: 'two' });
  const failed = assert.rejects(second, /Could not reach server/);
  assert.equal(getAIActivity(), 2);
  // Paid requests are independent of map writes/history.
  await waitForPendingMutations();
  pending[0].resolve(new Response(JSON.stringify({ text: 'response' }), { status: 200 }));
  assert.equal((await first).text, 'response');
  assert.equal(getAIActivity(), 1);
  pending[1].reject(new Error('Network failure'));
  await failed;
  assert.equal(pending.length, 2);
  assert.equal(getAIActivity(), 0);
  assert.deepEqual(counts, [1, 2, 1, 0]);
  unsubscribe();
});

test('AI requests upload multipart audio and cannot return data to a replacement session', async () => {
  const { getAIActivity, setStoredToken } = await import('../src/utils/api.js');
  reset('ai-old');
  let complete, options;
  globalThis.fetch = (_url, config) => { options = config; return new Promise((resolve) => { complete = resolve; }); };
  const result = api.requestAI({ type: 'voice', audio: new Blob(['audio'], { type: 'audio/wav' }), context: 'hint' });
  assert.ok(options.body instanceof FormData);
  assert.equal(options.headers['Content-Type'], undefined, 'the browser supplies the multipart boundary');
  assert.equal(JSON.parse(options.body.get('request')).context, 'hint');
  setStoredToken('ai-new');
  assert.equal(getAIActivity(), 0);
  complete(new Response(JSON.stringify({ text: 'private transcript' }), { status: 200 }));
  await assert.rejects(result, { code: 'SESSION_CHANGED' });
  assert.equal(getAIActivity(), 0);
});

test('AI calls reject interrupted or malformed success bodies without retrying', async () => {
  reset('ai-owner');
  const { getAIActivity } = await import('../src/utils/api.js');
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('<html>proxy error</html>', { status: 200 }); };
  await assert.rejects(api.requestAI({ type: 'llm', level: 'simple', prompt: 'hello' }), /response was incomplete/);
  assert.equal(calls, 1);
  const controller = new AbortController();
  globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => { controller.abort(); throw new Error('Body aborted'); } });
  await assert.rejects(api.requestAI({ type: 'llm', level: 'simple', prompt: 'hello' }, { signal: controller.signal }), /request cancelled/);
  assert.equal(getAIActivity(), 0);
});

function reset(token) {
  store.clear();
  if (token) store.set('turbo_auth_token', token);
  listeners.unauthorized = 0;
}

function deferredFetch() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  globalThis.fetch = () => promise;
  return (status, body) => resolve(new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  }));
}

test('a stale 401 does not sign out a newer session', async () => {
  reset('old-token');
  const respond = deferredFetch();
  const pending = api.getMaps();
  // Sign in again before the old-token request resolves.
  store.set('turbo_auth_token', 'new-token');
  respond(401, { error: 'Session expired' });
  await assert.rejects(pending);
  assert.equal(store.get('turbo_auth_token'), 'new-token', 'the newer token survives');
  assert.equal(listeners.unauthorized, 0, 'the newer session is not reset');
});

test('a 401 for the current token still returns to the login screen', async () => {
  reset('current-token');
  const respond = deferredFetch();
  const pending = api.getMaps();
  respond(401, { error: 'Session expired' });
  await assert.rejects(pending);
  assert.equal(store.has('turbo_auth_token'), false, 'the rejected token is cleared');
  assert.equal(listeners.unauthorized, 1);
});

test('a failed mutation never retries under a replacement account', async () => {
  for (const operation of [() => api.createMap({ title: 'Private project', description: 'Account A notes' }), () => api.logout()]) {
    reset('account-a');
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      calls.push(options.headers.Authorization);
      store.set('turbo_auth_token', 'account-b');
      throw new Error('Lost connection');
    };
    await assert.rejects(operation(), { code: 'SESSION_CHANGED' });
    assert.deepEqual(calls, ['Bearer account-a']);
    assert.equal(store.get('turbo_auth_token'), 'account-b');
    assert.equal(listeners.unauthorized, 0);
  }
});

test('a session replacement during backoff cancels the retry', async () => {
  reset('account-a');
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    setTimeout(() => store.set('turbo_auth_token', 'account-b'), 0);
    throw new Error('Lost connection');
  };
  await assert.rejects(api.createMap({ title: 'Private project' }), { code: 'SESSION_CHANGED' });
  assert.equal(calls, 1);
});

test('network retries still recover while the original session remains current', async () => {
  reset('account-a');
  const calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(options.headers.Authorization);
    if (calls.length === 1) throw new Error('Lost connection');
    return new Response(JSON.stringify({ maps: [] }), { status: 200 });
  };
  assert.deepEqual(await api.getMaps(), { maps: [] });
  assert.deepEqual(calls, ['Bearer account-a', 'Bearer account-a']);
});

test('a stale successful response cannot return private data or publish version events', async () => {
  reset('account-a');
  const { subscribeToMapVersions } = await import('../src/utils/api.js');
  const versions = [];
  const unsubscribe = subscribeToMapVersions((map) => versions.push(map));
  try {
    const respond = deferredFetch();
    const pending = api.getMap('private-map');
    store.set('turbo_auth_token', 'account-b');
    respond(200, { map: { id: 'private-map', version: 7 }, nodes: [{ label: 'Private idea' }] });
    await assert.rejects(pending, { code: 'SESSION_CHANGED' });
    assert.deepEqual(versions, []);
  } finally { unsubscribe(); }
});

test('a session replaced while decoding the body cannot receive the old response', async () => {
  reset('account-a');
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    json: async () => {
      store.set('turbo_auth_token', 'account-b');
      return { maps: [{ title: 'Private project' }] };
    }
  });
  await assert.rejects(api.getMaps(), { code: 'SESSION_CHANGED' });
});

test('a completed progress upload from a replaced session is rejected', async () => {
  reset('account-a');
  let xhr;
  globalThis.XMLHttpRequest = class {
    upload = {};
    constructor() { xhr = this; }
    open() {}
    setRequestHeader() {}
    send() {}
  };
  try {
    const pending = api.uploadAsset('private-map', { name: 'private.txt' }, { uploadId: 'review-upload-id', onProgress() {} });
    store.set('turbo_auth_token', 'account-b');
    xhr.status = 201;
    xhr.responseText = JSON.stringify({ asset: { id: 'private-asset' } });
    xhr.onload();
    await assert.rejects(pending, { code: 'SESSION_CHANGED' });
    assert.equal(store.get('turbo_auth_token'), 'account-b');
  } finally { delete globalThis.XMLHttpRequest; }
});
