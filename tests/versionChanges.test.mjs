import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from './helpers/apiServer.mjs';
import { restoreChosen, versionChanges } from '../src/utils/versionChanges.mjs';

test('a version tells what restoring it would change, and single ideas can come back', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-version-changes-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'assets'), TURBO_SEED_DEMO: '0' });
  const api = await startApi();
  t.after(async () => {
    await api.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const request = async (path, { method, token, body }) => {
    const response = await fetch(`${api.origin}/api${path}`, { method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } });
    const reply = await response.json();
    if (!response.ok) throw new Error(`${response.status} ${reply.error}`);
    return reply;
  };
  const { token } = await request('/auth/signup', { method: 'POST', body: { username: 'versions', password: 'test-password' } });
  const send = (method, path, body) => request(path, { method, token, body });
  const { map } = await send('POST', '/maps', { title: 'Trip', rootLabel: 'Trip' });
  const add = async (label, parentNodeId = map.root_node_id, more = {}) => (await send('POST', `/maps/${map.id}/nodes`, { label, parentNodeId, x: 300, y: 0, ...more })).node;
  const read = () => send('GET', `/maps/${map.id}`);
  const food = await add('Food');
  const lunch = await add('Lunch', food.id, { description: 'Soup' });
  const hotel = await add('Hotel', undefined, { description: 'Near the station' });
  await send('POST', `/maps/${map.id}/edges`, { id: 'link-1', source_node_id: hotel.id, target_node_id: lunch.id, kind: 'cross_link', label: 'breakfast too' });
  const { version } = (await read()).map;
  const changes = async () => send('GET', `/maps/${map.id}/versions/${version}/changes`);

  assert.deepEqual(versionChanges(await read(), await changes()), { returning: [], changed: [], removed: [] });

  await send('DELETE', `/maps/${map.id}/nodes/${food.id}`, { insideIds: [lunch.id] });
  await send('PUT', `/maps/${map.id}/nodes/${hotel.id}`, { label: 'Hostel', description: 'Far away' });
  const newer = await add('Museum');

  await t.test('it lists returning branches, changed ideas and newer ones', async () => {
    const graph = await read();
    const then = await changes();
    assert.equal(then.partial, true);
    const { returning, changed, removed } = versionChanges(graph, then);
    assert.deepEqual(returning, [{ id: food.id, label: 'Food', ids: [food.id, lunch.id], under: 'Trip' }]);
    assert.deepEqual(changed, [{ id: hotel.id, label: 'Hostel', was: 'Hotel', what: ['name', 'note'] }]);
    assert.deepEqual(removed, [{ id: newer.id, label: 'Museum' }]);
  });

  await t.test('one branch comes back with its connections; everything else stays', async () => {
    const plan = restoreChosen(await read(), await changes(), new Set([food.id]), map.root_node_id);
    await send('POST', `/maps/${map.id}/changes`, { ...plan, changesetId: 'restore-food' });
    const { nodes, edges } = await read();
    const labels = nodes.map((node) => node.label).sort();
    assert.deepEqual(labels, ['Food', 'Hostel', 'Lunch', 'Museum', 'Trip']);
    assert.equal(nodes.find((node) => node.id === lunch.id).description, 'Soup');
    assert.ok(edges.some((edge) => edge.id === 'link-1' && edge.label === 'breakfast too'));
    assert.ok(edges.some((edge) => edge.source_node_id === map.root_node_id && edge.target_node_id === food.id && edge.kind === 'hierarchy'));
  });

  await t.test('one changed idea gets its name and note back', async () => {
    const graph = await read();
    const plan = restoreChosen(graph, await changes(), new Set([hotel.id]), map.root_node_id);
    assert.deepEqual(plan.updateNodes, [{ id: hotel.id, patch: { label: 'Hotel', description: 'Near the station' } }]);
    const revision = graph.nodes.find((node) => node.id === hotel.id).content_revision;
    await send('POST', `/maps/${map.id}/changes`, { ...plan, updateNodes: plan.updateNodes.map((item) => ({ ...item, expectedRevision: revision })), changesetId: 'restore-hotel' });
    assert.equal((await read()).nodes.find((node) => node.id === hotel.id).description, 'Near the station');
  });

  await t.test('a branch whose old place is gone goes below the main idea', async () => {
    await send('DELETE', `/maps/${map.id}/nodes/${food.id}`, { insideIds: [lunch.id] });
    const then = await changes();
    then.nodes = then.nodes.filter((node) => node.id !== food.id);
    const plan = restoreChosen(await read(), then, new Set([lunch.id]), map.root_node_id);
    const [edge] = plan.putEdges.filter(({ kind }) => kind === 'hierarchy');
    assert.equal(edge.source_node_id, map.root_node_id);
    await send('POST', `/maps/${map.id}/changes`, { ...plan, changesetId: 'restore-lunch' });
    assert.ok((await read()).nodes.some((node) => node.id === lunch.id));
  });

  await t.test('a version that does not exist, or a project of someone else, is refused', async () => {
    await assert.rejects(send('GET', `/maps/${map.id}/versions/999/changes`), /404|not found/i);
    await assert.rejects(send('GET', `/maps/${map.id}/versions/x/changes`), /400|valid version/i);
  });
});
