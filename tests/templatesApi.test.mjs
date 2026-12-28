import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILT_IN_TEMPLATES } from '../shared/builtInTemplates.mjs';
import { MAX_TEMPLATES, MAX_TEMPLATE_IDEAS } from '../shared/templates.mjs';
import { outlineGraph, templateProject } from '../src/utils/templateGraphs.mjs';
import { startApi } from './helpers/apiServer.mjs';

const { createBackup } = createRequire(import.meta.url)('../server/backups');

test('personal templates and projects made from templates', { timeout: 120_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-templates-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(directory, 'app.db'), TURBO_ASSET_DIR: join(directory, 'uploads'),
    TURBO_SEED_DEMO: '0', TURBO_SCRYPT_N: '16384', TURBO_ACCOUNT_TEXT_BYTES: '' });
  let api = await startApi();
  t.after(async () => { await api.close(); rmSync(directory, { recursive: true, force: true }); });
  const account = async (username) => {
    const reply = await fetch(`${api.origin}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'a-long-password' }) });
    const { token, user } = await reply.json();
    return { id: user.id, token, call: async (method, path, body) => {
      const response = await fetch(`${api.origin}/api${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, data: await response.json() };
    } };
  };
  const owner = await account('template-owner'), other = await account('template-other');
  const { map } = (await owner.call('POST', '/maps', { title: 'Source' })).data;
  const add = async (id, parentNodeId, fields = {}) => {
    const { status, data } = await owner.call('POST', `/maps/${map.id}/nodes`, { id, label: id, parentNodeId, ...fields });
    assert.equal(status, 201, data.error);
  };
  await add('branch', map.root_node_id, { x: 300, y: 40, style: { shape: 'pill' }, description: `![Plan](turbo-asset://asset_${'a'.repeat(32)}) stays readable` });
  await add('inside', 'branch', { x: 600, y: 40, task: { status: 'done', due_date: '2026-01-01' } });
  await add('second', 'branch', { x: 600, y: 140 });
  await owner.call('PUT', `/maps/${map.id}/nodes/branch`, { groups: [{ id: 'group', kind: 'summary', label: 'Both', node_ids: ['inside', 'second'] }] });
  await owner.call('POST', `/maps/${map.id}/edges`, { id: 'link', source_node_id: 'inside', target_node_id: 'second', kind: 'cross_link', label: 'blocks' });
  const versions = async (mapId) => (await owner.call('GET', `/maps/${mapId}/versions`)).data.versions;

  await t.test('a project from a template is one version, and a retry does not make another', async () => {
    const payload = templateProject(outlineGraph(BUILT_IN_TEMPLATES[0].outline), 'Relaunch');
    const first = await owner.call('POST', '/maps', payload);
    assert.equal(first.status, 201, first.data.error);
    assert.equal(first.data.nodes.length, payload.nodes.length);
    assert.equal(first.data.edges.length, payload.edges.length);
    const root = first.data.nodes.find((node) => node.is_root);
    assert.deepEqual([root.id, root.label, first.data.map.root_node_id], [payload.rootNodeId, 'Relaunch', payload.rootNodeId]);
    assert.ok(first.data.nodes.some((node) => node.task?.status === 'todo'));
    assert.deepEqual(first.data.nodes.map((node) => [node.id, node.x, node.y]).sort(), payload.nodes.map((node) => [node.id, node.x, node.y]).sort());
    const retry = await owner.call('POST', '/maps', payload);
    assert.equal(retry.status, 200);
    assert.equal(retry.data.map.id, payload.id);
    assert.equal((await versions(payload.id)).length, 1);
    assert.equal((await other.call('POST', '/maps', payload)).status, 409);
    // Restoring the first version after an edit brings every idea back.
    const child = payload.nodes.find((node) => node.id !== payload.rootNodeId);
    await owner.call('DELETE', `/maps/${payload.id}/nodes/${child.id}`);
    const { map: edited } = (await owner.call('GET', `/maps/${payload.id}`)).data;
    const restored = await owner.call('POST', `/maps/${payload.id}/rollback`, { version: 1, expectedVersion: edited.version, expectedRevision: edited.revision });
    assert.equal(restored.data.nodes.length, payload.nodes.length);
    assert.equal(restored.data.edges.length, payload.edges.length);
  });

  await t.test('invalid starting ideas are refused and leave no project behind', async () => {
    const count = () => api.db.prepare('SELECT count(*) AS count FROM maps').get().count;
    const before = count();
    const node = (id, fields) => ({ id, label: id, x: 0, y: 0, ...fields });
    const edge = (id, source, target, fields) => ({ id, source_node_id: source, target_node_id: target, kind: 'hierarchy', sort_order: 0, ...fields });
    const refused = async (expected, nodes, edges = []) => {
      const { status, data } = await owner.call('POST', '/maps', { id: 'map_refused', title: 'Refused', rootNodeId: 'start', nodes, edges });
      assert.equal(status, expected, JSON.stringify(data));
    };
    await refused(400, 'ideas');
    await refused(400, []);
    await refused(400, [node('start'), node('start')]);
    await refused(400, [node('start', { style: { shape: 'cloud' } })]);
    await refused(400, [node('start', { asset_ids: [`asset_${'a'.repeat(32)}`] })]);
    await refused(400, [node('start'), node('leaf')], [edge('e1', 'start', 'elsewhere')]);
    await refused(400, [node('start'), node('leaf')], [edge('e1', 'leaf', 'start')]);
    await refused(400, [node('start'), node('p'), node('q')], [edge('e1', 'p', 'q'), edge('e2', 'q', 'p')]);
    await refused(400, Array.from({ length: MAX_TEMPLATE_IDEAS + 2 }, (_, index) => node(index ? `n${index}` : 'start')));
    await refused(409, [node('start'), node('branch')]);
    await refused(409, [node('start'), node('leaf')], [edge('link', 'start', 'leaf')]);
    assert.equal(count(), before);
  });

  const body = { id: 'template_branch', name: ' Branch ', description: 'Mine', mapId: map.id, nodeIds: ['branch', 'inside'], clearTasks: true };
  await t.test('a branch is saved whole, without files and task progress', async () => {
    const saved = await owner.call('POST', '/templates', body);
    assert.equal(saved.status, 201, saved.data.error);
    assert.deepEqual([saved.data.template.name, saved.data.template.idea_count], ['Branch', 3]);
    assert.equal((await owner.call('POST', '/templates', body)).status, 200, 'a retry finds the saved template');
    const listed = (await owner.call('GET', '/templates')).data.templates;
    assert.equal(listed.length, 1);
    assert.equal('content' in listed[0], false);
    assert.deepEqual(listed[0].outline.map((row) => row.label), ['branch', 'inside', 'second']);
    const { content } = (await owner.call('GET', '/templates/template_branch')).data.template;
    const [branch, inside, second] = content.nodes;
    assert.equal(branch.description, 'Plan stays readable');
    assert.deepEqual(branch.style, { shape: 'pill' });
    assert.deepEqual(branch.groups[0].node_ids, [inside.id, second.id]);
    assert.deepEqual([inside.task.status, inside.task.due_date], ['todo', null]);
    assert.equal(content.edges.find((edge) => edge.kind === 'cross_link').label, 'blocks');
    const made = await owner.call('POST', '/maps', templateProject(content, 'From mine'));
    assert.equal(made.status, 201, made.data.error);
    assert.deepEqual(made.data.nodes.map((node) => node.label).sort(), ['From mine', 'inside', 'second']);
  });

  await t.test('names are unique; renaming and replacing keep the template', async () => {
    assert.equal((await owner.call('POST', '/templates', { ...body, id: 'template_twin', name: 'BRANCH' })).status, 409);
    const whole = await owner.call('POST', '/templates', { id: 'template_whole', name: 'Whole', mapId: map.id });
    assert.equal(whole.data.template.idea_count, 4);
    assert.equal((await owner.call('PUT', '/templates/template_whole', { name: 'branch' })).status, 409);
    const renamed = await owner.call('PUT', '/templates/template_whole', { name: 'Everything' });
    assert.deepEqual([renamed.data.template.name, renamed.data.template.idea_count], ['Everything', 4]);
    const replaced = await owner.call('PUT', '/templates/template_whole', { mapId: map.id, nodeIds: ['second'] });
    assert.deepEqual([replaced.data.template.name, replaced.data.template.idea_count], ['Everything', 1]);
    for (const name of ['', ' ', 'two\nlines', 'x'.repeat(101), 5]) assert.equal((await owner.call('PUT', '/templates/template_whole', { name })).status, 400, String(name));
    assert.equal((await owner.call('POST', '/templates', { ...body, id: 'template_none', name: 'None', nodeIds: ['missing'] })).status, 404);
    assert.equal((await owner.call('POST', '/templates', { ...body, id: 'template_none', name: 'None', nodeIds: [] })).status, 400);
  });

  await t.test('other accounts can neither see, change nor read from them', async () => {
    assert.deepEqual((await other.call('GET', '/templates')).data.templates, []);
    assert.equal((await other.call('GET', '/templates/template_branch')).status, 404);
    assert.equal((await other.call('PUT', '/templates/template_branch', { name: 'Taken' })).status, 404);
    assert.equal((await other.call('DELETE', '/templates/template_branch')).status, 200);
    assert.equal((await owner.call('GET', '/templates/template_branch')).status, 200, 'nothing was deleted');
    assert.equal((await other.call('POST', '/templates', { ...body, id: 'template_stolen' })).status, 404, 'the project belongs to someone else');
    const { map: own } = (await other.call('POST', '/maps', { title: 'Own' })).data;
    assert.equal((await other.call('POST', '/templates', { ...body, mapId: own.id, nodeIds: undefined })).status, 409, 'the id is taken');
    assert.equal((await other.call('POST', '/templates', { id: 'template_other', name: 'Branch', mapId: own.id })).status, 201, 'names are per account');
    assert.equal((await fetch(`${api.origin}/api/templates`)).status, 401);
  });

  await t.test('files are copied into a template and from it into projects, and each copy is independent', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const blobs = () => readdirSync(process.env.TURBO_ASSET_DIR).filter((name) => name.endsWith('.blob')).map((name) => name.slice(0, -5)).sort();
    const bytes = async () => (await owner.call('GET', '/account/sessions')).data.storageBytes;
    const upload = async (mapId, name, body) => {
      const reply = await fetch(`${api.origin}/api/maps/${mapId}/assets`, { method: 'POST', body, headers: { Authorization: `Bearer ${owner.token}`, 'X-File-Name': name } });
      assert.equal(reply.status, 201);
      return (await reply.json()).asset.id;
    };
    const { map: trip } = (await owner.call('POST', '/maps', { title: 'Trip' })).data;
    const photo = await upload(trip.id, 'photo.png', png), plan = await upload(trip.id, 'plan.txt', 'Pack the bags'), gone = await upload(trip.id, 'gone.txt', 'Lost');
    const packed = await owner.call('POST', `/maps/${trip.id}/nodes`, { id: 'packing', label: 'Packing', parentNodeId: trip.root_node_id,
      asset_ids: [photo, plan, gone], images: [{ asset_id: photo, alt: 'Bags' }], attachment_labels: { [plan]: 'The plan' }, description: `![Bags](turbo-asset://${photo}) and [lost](turbo-asset://${gone})` });
    assert.equal(packed.status, 201, packed.data.error);
    rmSync(join(process.env.TURBO_ASSET_DIR, `${gone}.blob`));
    const before = await bytes();
    const request = { id: 'template_trip', name: 'Trip', mapId: trip.id, keepFiles: true };
    const saved = await owner.call('POST', '/templates', request);
    assert.equal(saved.status, 201, saved.data.error);
    assert.deepEqual([saved.data.template.file_count, saved.data.missingFiles], [2, ['gone.txt']]);
    assert.equal(await bytes() - before, png.length + 13, 'templates count toward the storage quota');
    const files = blobs();
    assert.equal((await owner.call('POST', '/templates', request)).status, 200);
    assert.deepEqual(blobs(), files, 'a retry copies nothing');

    const { content } = (await owner.call('GET', '/templates/template_trip')).data.template;
    const idea = content.nodes.find((node) => node.label === 'Packing');
    assert.equal(idea.asset_ids.length, 2);
    assert.ok(!idea.asset_ids.includes(photo));
    assert.deepEqual([idea.images, idea.attachment_labels], [[{ asset_id: idea.asset_ids[0], alt: 'Bags' }], { [idea.asset_ids[1]]: 'The plan' }]);
    assert.equal(idea.description, `![Bags](turbo-asset://${idea.asset_ids[0]}) and lost`);

    // The template and what is made from it need neither the project nor each other.
    await owner.call('DELETE', `/maps/${trip.id}`);
    const payload = templateProject({ ...content, templateId: 'template_trip' }, 'Next trip');
    assert.equal(payload.templateId, 'template_trip');
    assert.equal((await other.call('POST', '/maps', payload)).status, 404, 'a template of another account');
    assert.equal((await owner.call('POST', '/maps', { ...payload, nodes: payload.nodes.map((node) => ({ ...node, asset_ids: [7] })) })).status, 400);
    assert.equal((await owner.call('POST', '/maps', { ...payload, nodes: payload.nodes.map((node) => ({ ...node, asset_ids: [photo] })) })).status, 409);
    const made = await owner.call('POST', '/maps', payload);
    assert.equal(made.status, 201, made.data.error);
    const after = blobs();
    assert.equal((await owner.call('POST', '/maps', payload)).status, 200);
    assert.deepEqual(blobs(), after, 'a retry copies nothing');
    const copy = made.data.nodes.find((node) => node.label === 'Packing');
    const { map: target } = (await owner.call('POST', '/maps', { title: 'Target' })).data;
    assert.equal((await other.call('POST', `/maps/${target.id}/assets/copy`, { templateId: 'template_trip', assetIds: idea.asset_ids })).status, 404);
    const inserted = await owner.call('POST', `/maps/${target.id}/assets/copy`, { templateId: 'template_trip', assetIds: idea.asset_ids });
    assert.deepEqual([inserted.status, Object.keys(inserted.data.assets)], [200, idea.asset_ids]);
    assert.deepEqual((await owner.call('POST', `/maps/${target.id}/assets/copy`, { templateId: 'template_trip', assetIds: idea.asset_ids })).data, inserted.data);

    // A backup has them, and a restart keeps them.
    const backup = createBackup(api.db, { directory: join(directory, 'manual') });
    assert.equal(backup.complete, true);
    for (const id of idea.asset_ids) assert.ok(existsSync(join(backup.directory, 'uploads', `${id}.blob`)));
    await api.close();
    api = await startApi();
    for (const id of idea.asset_ids) assert.ok(blobs().includes(id));

    // Replacing and deleting remove the template's files only.
    const replaced = await owner.call('PUT', '/templates/template_trip', { mapId: payload.id, keepFiles: true });
    assert.equal(replaced.data.template.file_count, 2, replaced.data.error);
    assert.ok(idea.asset_ids.every((id) => !blobs().includes(id)));
    const without = await owner.call('PUT', '/templates/template_trip', { mapId: payload.id });
    assert.equal(without.data.template.file_count, 0);
    assert.equal((await owner.call('GET', '/templates/template_trip')).data.template.content.nodes.find((node) => node.label === 'Packing').description, 'Bags and lost');
    await owner.call('PUT', '/templates/template_trip', { mapId: payload.id, keepFiles: true });
    await owner.call('DELETE', '/templates/template_trip');
    assert.deepEqual(blobs(), [...copy.asset_ids, ...Object.values(inserted.data.assets)].sort());
    for (const id of [payload.id, target.id]) await owner.call('DELETE', `/maps/${id}`);
    assert.deepEqual(blobs(), []);
  });

  await t.test('templates outlive their project and a restart, and older ones gain new fields', async () => {
    await owner.call('DELETE', `/maps/${map.id}`);
    const stored = api.db.prepare('SELECT content FROM templates WHERE id = ?');
    const old = JSON.parse(stored.get('template_branch').content);
    for (const node of old.nodes) { delete node.style; delete node.groups; }
    api.db.prepare('UPDATE templates SET content = ? WHERE id = ?').run(JSON.stringify(old), 'template_branch');
    await api.close();
    api = await startApi();
    const { content } = (await owner.call('GET', '/templates/template_branch')).data.template;
    assert.deepEqual([content.nodes[0].style, content.nodes[0].groups, content.nodes[0].emphasis], [{}, [], 'default']);
    assert.equal((await owner.call('POST', '/maps', templateProject(content, 'Later'))).status, 201);
  });

  await t.test('limits on count, size and rate', async () => {
    const { map: big } = (await owner.call('POST', '/maps', { title: 'Big' })).data;
    const long = 'x'.repeat(1_100_000);
    for (const id of ['long-1', 'long-2']) {
      assert.equal((await owner.call('POST', `/maps/${big.id}/nodes`, { id, label: id, description: long, parentNodeId: big.root_node_id })).status, 201);
    }
    assert.equal((await owner.call('POST', '/templates', { id: 'template_big', name: 'Big', mapId: big.id })).status, 413);
    const used = (await owner.call('GET', '/account/sessions')).data.textBytes;
    assert.equal((await owner.call('POST', '/templates', { id: 'template_big', name: 'Big', mapId: big.id, nodeIds: ['long-1'] })).status, 201);
    assert.ok((await owner.call('GET', '/account/sessions')).data.textBytes - used > 1_100_000, 'templates count toward the account text limit');

    const insert = api.db.prepare(`INSERT INTO templates SELECT 'fill_' || ?, user_id, 'Fill ' || ?, '', '{}', '[]', 1, created_at, updated_at FROM templates WHERE id = 'template_big'`);
    for (let count = api.db.prepare('SELECT count(*) AS count FROM templates WHERE user_id = ?').get(owner.id).count; count < MAX_TEMPLATES; count++) insert.run(count, count);
    const full = await owner.call('POST', '/templates', { id: 'template_more', name: 'More', mapId: big.id, nodeIds: ['long-1'] });
    assert.equal(full.status, 413);
    assert.match(full.data.error, /at most 100 templates/);
    let limited;
    for (let index = 0; index < 60 && !limited; index++) limited = (await owner.call('DELETE', '/templates/missing')).status === 429;
    assert.ok(limited);
    assert.equal((await owner.call('GET', '/templates')).status, 200, 'reading stays possible');
  });

  await t.test('deleting the account deletes its templates only', async () => {
    const deleted = await owner.call('DELETE', '/account', { currentPassword: 'a-long-password', confirmUsername: 'template-owner' });
    assert.equal(deleted.status, 200, deleted.data.error);
    assert.deepEqual(api.db.prepare('SELECT id FROM templates').all().map((row) => row.id), ['template_other']);
  });
});
