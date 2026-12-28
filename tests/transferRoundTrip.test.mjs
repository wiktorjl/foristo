import assert from 'node:assert/strict';
import test from 'node:test';
import { startTransferApi, byLabel, PNG } from './helpers/transferApi.mjs';
import { IDEA_FIELDS } from '../shared/ideaFields.mjs';

// What an export leaves out on purpose. Anything else stored for a project must
// come back from an import, so a new column fails this test until it does.
const NOT_EXPORTED = {
  nodes: { id: 'new', map_id: 'new', created_at: 'the time of the import', content_revision: 'counts saves on this server' },
  edges: { id: 'new', map_id: 'new', created_at: 'the time of the import' },
  maps: { id: 'new', user_id: 'the account that imports', created_at: 'the time of the import', updated_at: 'the time of the import',
    version: 'history starts again', revision: 'counts saves on this server', content_fingerprint: 'derived', import_state: 'set by imports' }
};

const TEXT = ['Plain', 'שלום עולם — مرحبا', '👩‍🚀 Zażółć é (e\u0301)', '<b>&amp; "quotes"</b> ]]>', ' spaces  kept ', 'tab\tand\u0001control'];

test('everything a project stores survives an export and an import', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('collector');
  const rows = (table, mapId) => server.db.prepare(`SELECT * FROM ${table} WHERE map_id = ? ORDER BY created_at, id`).all(mapId);

  const map = await owner.project('Trip — رحلة 🗺', []);
  const other = await owner.project('Other');
  const image = await owner.upload(map.id, 'map.png');
  const document = await owner.upload(map.id, 'notes ü.txt', Buffer.from('attached text'));
  const inline = await owner.upload(map.id, 'inline.png');
  const elsewhere = await owner.upload(other.id, 'elsewhere.png');
  const id = (label) => server.db.prepare('SELECT id FROM nodes WHERE map_id = ? AND label = ?').get(map.id, label).id;
  for (const label of TEXT) await owner.api('POST', `/maps/${map.id}/nodes`, { parentNodeId: map.root_node_id, label });
  await owner.api('POST', `/maps/${map.id}/nodes`, { parentNodeId: id('Plain'), label: 'Child' });

  // Every column of an idea holds something other than its default.
  const full = {
    label: 'Plain', description: `# Head\r\n\n- [ ] item\n\n\`\`\`js\nx < 1 && y\n\`\`\`\n![Photo](turbo-asset://${inline.id}) ![Other](turbo-asset://${elsewhere.id})\nשלום\u0002 `,
    is_starred: 1, is_root: 0, color: 'violet', emphasis: 'strong', icon: 'goal', asset_ids: JSON.stringify([image.id, document.id]),
    images: JSON.stringify([{ asset_id: image.id, alt: 'A <map>' }]), attachment_labels: JSON.stringify({ [document.id]: 'Label & more' }),
    task: JSON.stringify({ status: 'in_progress', priority: 'high', due_date: '2026-02-28', assignee: 'Zoë' }),
    style: JSON.stringify({ shape: 'hexagon', fill: '#1e293b', line_style: 'dashed', line_width: 4 }),
    groups: JSON.stringify([{ id: 'group_1', kind: 'boundary', label: 'Around & <about>', color: 'sky', node_ids: [id('Child')] }]),
    width: 320, height: 180, x: -12.5, y: 1e6 + 0.25, detail_view_mode: 'source', updated_at: '2024-02-29T12:00:00.123Z'
  };
  assert.deepEqual(IDEA_FIELDS.map((field) => field.name).filter((name) => !(name in NOT_EXPORTED.nodes)).sort(), Object.keys(full).sort(), 'the test fills every column');
  const names = Object.keys(full);
  server.db.prepare(`UPDATE nodes SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(full), id('Plain'));
  await owner.api('POST', `/maps/${map.id}/edges`, { source_node_id: id('Child'), target_node_id: id(TEXT[1]), label: 'see → עוד' });
  const stops = [{ id: 'stop_1', node_id: id('Plain'), kind: 'branch', title: 'Início', notes: `Speak ![Slide](turbo-asset://${inline.id})\u0003` },
    { id: 'stop_2', node_id: id('Child'), kind: 'node', title: '', notes: '' }];
  server.db.prepare('UPDATE maps SET description = ?, tour_stops = ?, last_edited_node_id = ? WHERE id = ?')
    .run('About <it> \u0004', JSON.stringify(stops), id('Child'), map.id);

  const { text, notices } = await owner.exportProject(map.id);
  assert.equal(notices.length, 1, 'only the control characters are mentioned');
  const graph = await owner.importFile(text);
  assert.deepEqual(graph.notices, []);
  const copy = graph.map.id;

  // Replaces the ids of both projects by what they stand for.
  const portable = (mapId) => {
    const nodes = rows('nodes', mapId);
    const names = new Map([...nodes.map((node) => [node.id, `idea ${node.label}`]),
      ...[...text.matchAll(/turbo:asset id="(asset_\w+)" name="([^"]+)"/g)].map(([, asset, name]) => [asset, `file ${name}`]),
      ...rows('assets', mapId).map((asset) => [asset.id, `file ${asset.name}`])]);
    const neutral = (table, list) => list.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => !(name in NOT_EXPORTED[table]))
      .map(([name, value]) => [name, typeof value === 'string' ? value.replace(/\b(?:node|asset)_\w+/g, (ref) => names.get(ref) ?? ref) : value])));
    const byContent = (list) => list.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    return { map: neutral('maps', [server.db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId)]),
      nodes: byContent(neutral('nodes', nodes)), edges: byContent(neutral('edges', rows('edges', mapId))) };
  };
  // Sibling numbers may have gaps before an export; only their order matters.
  const before = portable(map.id);
  assert.deepEqual(portable(copy), before);
  assert.equal(byLabel(graph).Plain.updated_at, full.updated_at);

  const files = Object.fromEntries(rows('assets', copy).map((asset) => [asset.name, asset]));
  assert.deepEqual(Object.keys(files).sort(), ['elsewhere.png', 'inline.png', 'map.png', 'notes ü.txt']);
  for (const [name, bytes] of [['map.png', PNG], ['notes ü.txt', Buffer.from('attached text')], ['elsewhere.png', PNG]]) {
    assert.deepEqual((await owner.download(copy, files[name].id)).bytes, bytes);
  }

  // Exporting the copy gives the same project again.
  const again = await owner.importFile((await owner.exportProject(copy)).text);
  assert.deepEqual(portable(again.map.id).nodes.map((node) => node.label), before.nodes.map((node) => node.label));
});
