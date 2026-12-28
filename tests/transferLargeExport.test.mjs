import assert from 'node:assert/strict';
import test from 'node:test';
import { startTransferApi } from './helpers/transferApi.mjs';

// In a file of its own because it takes seconds: test files run at the same time.
test('a project with more ideas than fit in memory at once can be exported', { timeout: 120_000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('huge');
  const map = await owner.project('Huge');
  const now = new Date().toISOString();
  const node = server.db.prepare('INSERT INTO nodes(id, map_id, label, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const edge = server.db.prepare("INSERT INTO edges(id, map_id, source_node_id, target_node_id, kind, sort_order, created_at) VALUES (?, ?, ?, ?, 'hierarchy', ?, ?)");
  for (let start = 1; start <= 150_000; start += 5000) {
    server.db.exec('BEGIN');
    for (let i = start; i < start + 5000; i++) {
      node.run(`huge-${i}`, map.id, `Idea ${i}`, 'short', now, now);
      edge.run(`huge-e${i}`, map.id, map.root_node_id, `huge-${i}`, i, now);
    }
    server.db.exec('COMMIT');
    await new Promise((done) => setImmediate(done)); // The server shares this thread.
  }
  for (const format of ['opml', 'markdown']) assert.match((await owner.exportProject(map.id, format)).text, /Idea 150000/);
});
