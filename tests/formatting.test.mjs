import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeContentUndo } from '../src/utils/nodeContentUndo.mjs';
import { getNodeDimensions, computeAutoLayout, computeSmartRoutedEdges } from '../src/utils/edgeRouter.js';
import { wrapRelationshipLabel, placeRelationshipLabel } from '../src/utils/relationshipLabels.mjs';
import { startApi } from './helpers/apiServer.mjs';

test('formatting reset is one reversible content patch and legacy dimensions stay unchanged', () => {
  const node = { id: 'idea', label: 'A sufficiently wide concept', color: 'amber', emphasis: 'strong', icon: 'idea', is_starred: 1 };
  assert.deepEqual(nodeContentUndo(node, { color: 'default', emphasis: 'default', icon: 'none' }), {
    beforePatch: { color: 'amber', emphasis: 'strong', icon: 'idea' },
    afterPatch: { color: 'default', emphasis: 'default', icon: 'none' }
  });
  assert.equal(nodeContentUndo({}, { emphasis: 'default', icon: 'none' }), null);
  const legacy = { id: node.id, label: node.label };
  assert.deepEqual(getNodeDimensions(legacy), getNodeDimensions({ ...legacy, emphasis: 'default', icon: 'none' }));
  assert.ok(getNodeDimensions({ ...node, label: 'Concept' }).width > getNodeDimensions({ ...legacy, label: 'Concept' }).width);
  const nodes = [{ id: 'root', label: 'Root', is_root: 1 }, ...Array.from({ length: 12 }, (_, i) => ({ ...node, id: `n${i}` }))];
  const edges = nodes.slice(1).map((item, i) => ({ id: `e${i}`, kind: 'hierarchy', source_node_id: 'root', target_node_id: item.id, sort_order: i }));
  for (const mode of ['bilateral', 'radial']) {
    const arranged = computeAutoLayout(nodes, edges, mode);
    for (const [index, a] of arranged.entries()) for (const b of arranged.slice(index + 1)) {
      const ad = getNodeDimensions(a), bd = getNodeDimensions(b);
      assert.ok(Math.abs(a.x - b.x) >= (ad.width + bd.width) / 2 || Math.abs(a.y - b.y) >= (ad.height + bd.height) / 2);
    }
    const routed = computeSmartRoutedEdges(arranged, [{ id: 'cross', kind: 'cross_link', label: 'supports', source_node_id: 'n0', target_node_id: 'n1' }]);
    assert.equal(routed.edgePaths[0].label, 'supports');
    assert.equal(routed.edgePaths[0].kind, 'cross_link');
  }
});

test('relationship labels wrap long words and Unicode and avoid cards, controls and other labels', () => {
  const measure = (text) => Array.from(text).length * 8;
  assert.deepEqual(wrapRelationshipLabel('supports an alternative', measure, 88), ['supports an', 'alternative']);
  assert.deepEqual(wrapRelationshipLabel('💡'.repeat(12), measure, 40), ['💡'.repeat(5), '💡'.repeat(5), '💡'.repeat(2)]);
  const samples = [{ x: 100, y: 100, nx: 0, ny: 1 }, { x: 200, y: 100, nx: 0, ny: 1 }];
  const obstacle = { left: 70, right: 130, top: 70, bottom: 130 };
  const placed = placeRelationshipLabel(samples, 80, 28, [obstacle], 1);
  assert.deepEqual([placed.x, placed.y], [200, 100]);
  const offset = placeRelationshipLabel(samples.slice(0, 1), 80, 28, [obstacle], 0.6);
  assert.ok(offset.box.bottom <= obstacle.top || offset.box.top >= obstacle.bottom);
  assert.equal(placeRelationshipLabel(samples, 80, 28, [{ left: -1000, top: -1000, right: 1000, bottom: 1000 }], 1), null);
});

test('formatting and relationship labels validate, persist, restore and preserve legacy history', { timeout: 30000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-formatting-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'), TURBO_SEED_DEMO: '0' });
  const server = await startApi();
  const { db } = server;
  t.after(async () => { await server.close(); rmSync(temp, { recursive: true, force: true }); });
  let token;
  const request = async (method, path, data, status = 200) => {
    const response = await fetch(`${server.origin}/api${path}`, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const body = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  };
  token = (await request('POST', '/auth/signup', { username: 'formatting', password: 'test-password' }, 201)).token;
  const { map } = await request('POST', '/maps', { title: 'Formatted concepts' }, 201);
  const path = `/maps/${map.id}`;
  const { node } = await request('POST', `${path}/nodes`, { id: 'concept', label: 'Concept', parentNodeId: map.root_node_id }, 201);
  const other = (await request('POST', `${path}/nodes`, { id: 'other', label: 'Alternative' }, 201)).node;
  const cross = { id: 'relationship', source_node_id: node.id, target_node_id: other.id, kind: 'cross_link' };
  await request('POST', `${path}/edges`, cross, 201);
  const plain = await request('GET', path);
  assert.equal(node.emphasis, 'default'); assert.equal(node.icon, 'none');
  assert.equal(plain.edges.find((edge) => edge.id === cross.id).label, '');
  const formatted = { emphasis: 'strong', icon: 'idea', color: 'amber' };
  await request('PUT', `${path}/nodes/${node.id}`, formatted);
  const labelled = await request('POST', `${path}/edges`, { ...cross, label: 'supports <an alternative>' }, 201);
  const target = labelled.map.version;
  const same = await request('POST', `${path}/edges`, { ...cross, label: 'supports <an alternative>' }, 201);
  assert.equal(same.map.version, target);
  assert.equal((await request('POST', `${path}/edges`, cross, 201)).edge.label, 'supports <an alternative>');
  const listing = await request('GET', '/maps');
  assert.equal(listing.graphsByMapId[map.id].nodes.find((item) => item.id === node.id).icon, 'idea');
  assert.equal(listing.graphsByMapId[map.id].edges.find((edge) => edge.id === cross.id).label, 'supports <an alternative>');

  for (const patch of [{ emphasis: 'boldest' }, { icon: null }, { icon: {} }]) {
    await request('PUT', `${path}/nodes/${node.id}`, patch, 400);
    await request('POST', `${path}/nodes`, { id: 'invalid', ...patch }, 400);
  }
  for (const label of ['x'.repeat(121), 'two\nlines', null, {}]) {
    await request('POST', `${path}/edges`, { ...cross, label }, 400);
    const { id, ...withoutId } = cross;
    await request('POST', `${path}/edges`, { ...withoutId, label }, 400);
  }
  const branch = plain.edges.find((edge) => edge.kind === 'hierarchy');
  await request('POST', `${path}/edges`, { ...branch, label: 'not a cross-link' }, 400);
  assert.equal((await request('GET', path)).map.version, target, 'invalid and identical writes leave history unchanged');

  // Deletion and the undo-style recreation API keep both formatting and labels.
  const current = await request('GET', path);
  const saved = current.nodes.find((item) => item.id === node.id);
  const incident = current.edges.filter((edge) => edge.source_node_id === node.id || edge.target_node_id === node.id);
  await request('DELETE', `${path}/nodes/${node.id}`);
  const recreated = await request('POST', `${path}/nodes`, { ...saved, restoreEdges: incident }, 201);
  assert.equal(recreated.node.icon, 'idea');
  assert.equal(recreated.edges.find((edge) => edge.id === cross.id).label, 'supports <an alternative>');

  await request('PUT', `${path}/nodes/${node.id}`, { emphasis: 'default', icon: 'none', color: 'default' });
  await request('POST', `${path}/edges`, { ...cross, label: '' }, 201);
  let head = (await request('GET', path)).map.version;
  const restored = await request('POST', `${path}/rollback`, { version: target, expectedVersion: head });
  assert.equal(restored.nodes.find((item) => item.id === node.id).emphasis, 'strong');
  assert.equal(restored.nodes.find((item) => item.id === node.id).icon, 'idea');
  assert.equal(restored.edges.find((edge) => edge.id === cross.id).label, 'supports <an alternative>');
  const legacy = await request('POST', `${path}/rollback`, { version: plain.map.version, expectedVersion: restored.map.version });
  assert.equal(legacy.nodes.find((item) => item.id === node.id).emphasis, 'default');
  assert.equal(legacy.nodes.find((item) => item.id === node.id).icon, 'none');
  assert.equal(legacy.edges.find((edge) => edge.id === cross.id).label, '');

  // Actual pre-feature deletion deltas omit the new fields. Do not rewrite them
  // during startup or restoration, and supply defaults when replaying them.
  head = legacy.map.version;
  await request('DELETE', `${path}/nodes/${node.id}`);
  db.prepare(`UPDATE version_changes SET before_data = json_remove(before_data, '$.emphasis', '$.icon')
    WHERE map_id = ? AND version = ? AND entity_type = 'node'`).run(map.id, head + 1);
  db.prepare(`UPDATE version_changes SET before_data = json_remove(before_data, '$.label')
    WHERE map_id = ? AND version = ? AND entity_type = 'edge'`).run(map.id, head + 1);
  const oldDeltas = db.prepare('SELECT before_data FROM version_changes WHERE map_id = ? AND version = ?').all(map.id, head + 1);
  const oldRestored = await request('POST', `${path}/rollback`, { version: head, expectedVersion: head + 1 });
  assert.equal(oldRestored.nodes.find((item) => item.id === node.id).icon, 'none');
  assert.equal(oldRestored.edges.find((edge) => edge.id === cross.id).label, '');
  assert.deepEqual(db.prepare('SELECT before_data FROM version_changes WHERE map_id = ? AND version = ?').all(map.id, head + 1), oldDeltas);

  await t.test('Undo reuses versions whose content hashes predate formatting fields', async () => {
    const initial = await request('POST', '/maps', { title: 'Pre-formatting history' }, 201);
    const legacyFields = {
      nodes: ['id', 'map_id', 'label', 'description', 'is_starred', 'is_root', 'color', 'asset_ids', 'images', 'attachment_labels', 'created_at'],
      edges: ['id', 'map_id', 'source_node_id', 'target_node_id', 'created_at', 'kind', 'sort_order']
    };
    const hash = createHash('sha256');
    for (const [table, fields] of Object.entries(legacyFields)) {
      hash.update(table);
      for (const row of db.prepare(`SELECT * FROM ${table} WHERE map_id = ? ORDER BY id`).all(initial.map.id)) {
        hash.update(JSON.stringify(Object.fromEntries(fields.map((field) => [field, row[field]]))));
      }
    }
    // This is the stored identity produced by main before TUR-12's migration.
    db.prepare('UPDATE map_versions SET content_hash = ? WHERE map_id = ? AND version = 1')
      .run(hash.digest('hex'), initial.map.id);
    const nodePath = `/maps/${initial.map.id}/nodes/${initial.map.root_node_id}`;
    const formatted = await request('PUT', nodePath, { emphasis: 'strong', icon: 'idea' });
    const undone = await request('PUT', nodePath, { emphasis: 'default', icon: 'none', reuseVersion: true });
    assert.equal(undone.map.version, 1);
    const redone = await request('PUT', nodePath, { emphasis: 'strong', icon: 'idea', reuseVersion: true });
    assert.equal(redone.map.version, formatted.map.version);
    assert.equal((await request('GET', `/maps/${initial.map.id}/versions`)).versions.length, 2);
  });
});
