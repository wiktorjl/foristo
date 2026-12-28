import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync } from 'node:fs';
import { startTransferApi, byLabel } from './helpers/transferApi.mjs';

// In a file of its own because it takes seconds: test files run at the same time.
test('a project beyond 1.1.26’s 10 MiB, 10,000 ideas and 254 levels makes the round trip', { timeout: 120_000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('large');
  const map = await owner.project('Large');
  const now = new Date().toISOString();
  const node = server.db.prepare(`INSERT INTO nodes(id, map_id, label, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const edge = server.db.prepare(`INSERT INTO edges(id, map_id, source_node_id, target_node_id, kind, sort_order, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const count = 10_500;
  server.db.exec('BEGIN');
  for (let i = 0; i < count; i++) node.run(`large-${i}`, map.id, `Idea ${i}`, 'Łódź 🗺 '.repeat(100), now, now);
  // A chain of 400 levels, then everything else beside it.
  for (let i = 0; i < count; i++) edge.run(`large-e${i}`, map.id, i && i < 400 ? `large-${i - 1}` : map.root_node_id, `large-${i}`, 'hierarchy', i, '', now);
  for (let i = 0; i < 21_000; i++) edge.run(`large-c${i}`, map.id, `large-${i % count}`, `large-${(i * 7 + 1) % count === i % count ? 0 : (i * 7 + 1) % count}`, 'cross_link', null, '', now);
  server.db.exec('COMMIT');
  const { text } = await owner.exportProject(map.id);
  assert.ok(Buffer.byteLength(text) > 10 * 1024 * 1024);
  const graph = await owner.importFile(text);
  assert.equal(graph.nodes.length, count + 1);
  assert.equal(graph.edges.length, count + 21_000);
  assert.deepEqual(graph.notices, []);
  assert.equal(byLabel(graph)['Idea 9999'].description, 'Łódź 🗺 '.repeat(100));
  assert.match((await owner.exportProject(map.id, 'markdown')).text, /Idea 10499/);
  assert.deepEqual(readdirSync(server.files).filter((name) => name.startsWith('transfer_')), []);
});
