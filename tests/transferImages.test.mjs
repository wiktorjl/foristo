import assert from 'node:assert/strict';
import test from 'node:test';
import { rmSync } from 'node:fs';
import { startTransferApi, byLabel, PNG } from './helpers/transferApi.mjs';
import { assetLinks, replaceAssetLinks } from '../shared/assetLinks.mjs';

const link = (asset) => `turbo-asset://${asset.id}`;

test('asset links are found wherever a note holds them, with their image description', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((digit) => `asset_${digit.repeat(32)}`);
  const text = `![one](turbo-asset://${a}) \`![x](turbo-asset://${b})\`\n\n[ref]: turbo-asset://${c}\nturbo-asset://${a} turbo-asset://asset_short`;
  assert.deepEqual([...assetLinks(text)], [[a, 'one'], [b, 'x'], [c, '']]);
  assert.equal(replaceAssetLinks(text, (id) => (id === c ? 'c.png' : undefined)), text.replace(`turbo-asset://${c}`, 'c.png'));
});

test('images in notes travel with an OPML export', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const owner = await server.account('owner');
  const other = await server.account('other');

  await t.test('every linked file is embedded once and its links follow it to the new project', async () => {
    const map = await owner.project('Pictures');
    const inline = await owner.upload(map.id, 'pasted.png');
    const attached = await owner.upload(map.id, 'attached.png', Buffer.concat([PNG, Buffer.from('2')]));
    const toured = await owner.upload(map.id, 'toured.png', Buffer.concat([PNG, Buffer.from('3')]));
    const note = `![pasted](${link(inline)}) and again ![pasted](${link(inline)})\n\n![ref][pic]\n\n[pic]: ${link(inline)} "Title"\n\n\`\`\`md\n![code](${link(attached)})\n\`\`\``;
    await owner.api('POST', `/maps/${map.id}/nodes`, { id: 'pictures-a', label: 'A', description: note, asset_ids: [attached.id], parentNodeId: map.root_node_id });
    await owner.api('POST', `/maps/${map.id}/nodes`, { label: 'B', description: `![same](${link(inline)})`, parentNodeId: map.root_node_id });
    await owner.api('PUT', `/maps/${map.id}/tour`, { stops: [{ id: 'stop', node_id: 'pictures-a', kind: 'node', title: 'Stop', notes: `See ${link(toured)}` }], expectedStops: [] });
    const { text, notices } = await owner.exportProject(map.id);
    assert.deepEqual(notices, []);
    assert.equal(text.match(/<turbo:asset /g).length, 3);
    await owner.api('DELETE', `/maps/${map.id}`);

    const graph = await other.importFile(text);
    assert.deepEqual(graph.notices, []);
    const { A, B } = byLabel(graph);
    const [newInline, newAttached] = assetLinks(A.description).keys();
    assert.equal(A.description, note.replaceAll(inline.id, newInline).replaceAll(attached.id, newAttached));
    assert.notEqual(newInline, inline.id);
    assert.deepEqual(A.asset_ids, [newAttached]);
    assert.equal(B.description, `![same](turbo-asset://${newInline})`);
    assert.deepEqual((await other.download(graph.map.id, newInline)).bytes, PNG);
    const [newToured] = assetLinks(JSON.parse(graph.map.tour_stops)[0].notes).keys();
    assert.equal((await other.download(graph.map.id, newToured)).status, 200);
  });

  await t.test('an image from another project of the account is included, another account’s never is', async () => {
    const source = await owner.project('Source');
    const mine = await owner.upload(source.id, 'mine.png');
    const theirProject = await other.project('Private');
    const secret = await other.upload(theirProject.id, 'secret.png', Buffer.concat([PNG, Buffer.from('secret')]));
    const map = await owner.project('Copied', [
      { label: 'Copied', description: `![mine](${link(mine)})` },
      { label: 'Guessed', description: `![guess](${link(secret)})` }
    ]);
    const { text, notices } = await owner.exportProject(map.id);
    assert.match(text, /name="mine\.png"/);
    assert.doesNotMatch(text, /secret\.png/);
    assert.ok(!text.includes(Buffer.from('secret').toString('base64').slice(0, 6)));
    assert.equal(notices.length, 1);
    assert.match(notices[0], /“guess” in “Guessed”/);
    assert.doesNotMatch(notices[0], /secret/, 'the notice does not reveal that the file exists');
    const { Copied } = byLabel(await owner.importFile(text));
    const [id] = assetLinks(Copied.description).keys();
    assert.notEqual(id, mine.id);
  });

  await t.test('files that are gone are named and never block the rest', async () => {
    const map = await owner.project('Damaged');
    const [gone, kept, attachment] = [await owner.upload(map.id, 'gone.png'), await owner.upload(map.id, 'kept.png'), await owner.upload(map.id, 'attachment.png')];
    await owner.api('POST', `/maps/${map.id}/nodes`, { label: '地図 idea', parentNodeId: map.root_node_id,
      description: `![写真](${link(gone)}) ![kept](${link(kept)})`, asset_ids: [attachment.id], images: [{ asset_id: attachment.id, alt: 'x' }],
      attachment_labels: { [attachment.id]: 'Plan' } });
    rmSync(server.storedFile(gone));
    rmSync(server.storedFile(attachment));
    const { text, notices } = await owner.exportProject(map.id);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^2 images or files could not be exported .*“Plan” in “地図 idea”, “写真” in “地図 idea”\. Everything else is in the export\.$/);
    const graph = await owner.importFile(text);
    const idea = byLabel(graph)['地図 idea'];
    assert.deepEqual([idea.asset_ids, idea.images, idea.attachment_labels], [[], [], {}]);
    assert.equal((await owner.download(graph.map.id, [...assetLinks(idea.description).keys()][1])).status, 200);
    assert.match(graph.notices[0], /^1 image is not in this file.*“写真” in “地図 idea”/);
  });

  await t.test('an export made by 1.1.26 still imports and names the images it lacks', async () => {
    const old = `<opml version="2.0" xmlns:turbo="https://gitlab.com/wiktorjl/turbo-maps/opml/1"><head><title>Old</title>
      <turbo:project version="1">{&quot;description&quot;:&quot;&quot;,&quot;root_node_id&quot;:&quot;r&quot;,&quot;last_edited_node_id&quot;:&quot;r&quot;,&quot;cross_links&quot;:[],&quot;tour_stops&quot;:[]}</turbo:project><turbo:assets></turbo:assets></head>
      <body><outline text="Root" _note="![pasted](turbo-asset://asset_${'0'.repeat(32)})" turbo:id="r" turbo:data="{&quot;asset_ids&quot;:[]}"></outline></body></opml>`;
    const id = 'old-export-1';
    const first = await owner.importFile(old, { id });
    assert.match(first.notices[0], /“pasted” in “Root”/);
    const retry = await owner.importFile(old, { id });
    assert.equal(retry.map.id, first.map.id);
    assert.deepEqual(retry.notices, first.notices, 'a retry after a lost reply still says what is missing');
  });

  await t.test('notices about many files stay within a header', async () => {
    const lost = (index) => `turbo-asset://asset_${index.toString(16).padStart(32, '0')}`;
    const map = await owner.project('Many', [{ label: '名'.repeat(100), description: Array.from({ length: 300 }, (_, i) => `![${'字'.repeat(50)}](${lost(i)})`).join('\n') }]);
    const response = await owner.send('GET', `/maps/${map.id}/export`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('x-turbo-notices').length <= 2000);
    assert.match(JSON.parse(response.headers.get('x-turbo-notices'))[0], /^300 images .* more\. Everything/);
  });

  await t.test('adjusted outlines import whole and the reply says what changed', async () => {
    const long = 'Long bullet '.repeat(60).trim();
    const graph = await owner.importFile(`<opml version="2.0"><head><title>${'T'.repeat(201)}</title></head><body><outline text="${long}"/><outline text=""/></body></opml>`);
    assert.equal(graph.nodes.length, 3);
    assert.ok(graph.nodes.some((node) => node.description === long));
    assert.equal(graph.nodes.find((node) => node.id === graph.map.root_node_id).description, 'T'.repeat(201));
    assert.equal(graph.notices.length, 3);
    assert.match(graph.notices[1], /^1 idea had more text than a title can hold \(512 characters\).*“Long bullet/);
  });

  await t.test('last edited times survive, except ones that cannot be right', async () => {
    const map = await owner.project('Dates', ['Old', 'Future', 'Broken', 'Missing'].map((label) => ({ label })));
    const edited = '2024-02-29T12:00:00.000Z';
    server.db.prepare("UPDATE nodes SET updated_at = ? WHERE map_id = ?").run(edited, map.id);
    const { text } = await owner.exportProject(map.id);
    const field = `&quot;updated_at&quot;:&quot;${edited}&quot;`;
    assert.equal(text.split(field).length, 6);
    const change = (label, to) => (source) => source.replace(new RegExp(`(text="${label}"[^>]*?)${field}`), (match, start) => start + to);
    const edits = [change('Future', '&quot;updated_at&quot;:&quot;2999-01-01T00:00:00.000Z&quot;'), change('Broken', '&quot;updated_at&quot;:&quot;yesterday&quot;'),
      change('Missing', '&quot;updated_at_old&quot;:0')];
    const started = new Date().toISOString();
    const graph = await owner.importFile(edits.reduce((source, edit) => edit(source), text));
    const nodes = byLabel(graph);
    assert.equal(nodes.Old.updated_at, edited);
    assert.equal(nodes.Root.updated_at, edited);
    for (const label of ['Future', 'Broken', 'Missing']) assert.ok(nodes[label].updated_at >= started && nodes[label].updated_at <= new Date().toISOString(), label);
    assert.deepEqual(graph.nodes.map((node) => node.label), ['Root', 'Old', 'Future', 'Broken', 'Missing'], 'the outline still decides the order');
    assert.ok(graph.map.updated_at >= started, 'the new project itself counts as just edited');
  });
});
