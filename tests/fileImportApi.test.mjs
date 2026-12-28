import assert from 'node:assert/strict';
import test from 'node:test';
import { openDocument } from '../src/utils/importers/openDocument.mjs';
import { FREEMIND, FREEPLANE, launchFiles, launchSheet, mindManagerFile, textFile, xmind8File, xmindFile } from './helpers/mapFiles.mjs';
import { byLabel, startTransferApi } from './helpers/transferApi.mjs';

test('maps from other apps arrive complete through the import endpoint', { timeout: 60000 }, async (t) => {
  const server = await startTransferApi(t);
  const user = await server.account('importer');
  const limits = await user.api('GET', '/import-limits');
  assert.deepEqual(limits, { maxBytes: 10485760, maxPerMap: 200, maxPerNode: 32, storageBytes: 1024 ** 3, projectTextBytes: 64 * 1024 ** 2,
    allowedTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'] });
  assert.equal((await fetch(`${server.origin}/api/import-limits`)).status, 401);

  const send = async (file, choice = 'all') => {
    const built = await (await openDocument(file)).build(choice, limits);
    const graph = await user.importFile(await built.opml.text());
    // What the preview showed is what arrives, without surprises from the server.
    assert.deepEqual(graph.notices, []);
    const inOrder = [...graph.nodes].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    assert.deepEqual(inOrder.map((node) => node.label), built.ideas.map((idea) => idea.label));
    const names = new Map(graph.nodes.map((node) => [node.id, node.label]));
    return { ...graph, ideas: byLabel(graph), folded: built.folded.map((index) => inOrder[index].label),
      links: graph.edges.filter((edge) => edge.kind === 'cross_link').map((edge) => [names.get(edge.source_node_id), names.get(edge.target_node_id), edge.label ?? '']),
      groups: (label) => byLabel(graph)[label].groups.map((group) => [group.kind, group.label, group.color, group.node_ids.map((id) => names.get(id))]) };
  };

  await t.test('Xmind', async () => {
    const { map, ideas, links, groups, folded } = await send(xmindFile([launchSheet], launchFiles));
    assert.equal(map.title, 'Product launch');
    assert.deepEqual(folded, ['Research']);
    assert.deepEqual(ideas.Research.task, { status: 'in_progress', priority: 'urgent', due_date: null, assignee: null });
    assert.deepEqual(ideas.Research.style, { fill: '#ffe9a8', text_color: '#0f172a', shape: 'diamond', border_width: 3, border_style: 'dashed' });
    assert.equal(ideas.Research.description, 'Ask **customers**\n- Price\n- Need\n\n- **Progress:** 50%\n- **Labels:** market, q3\n\n');
    assert.deepEqual(ideas.Design.task, { status: 'done', priority: null, due_date: '2026-03-04', assignee: 'Mia' });
    assert.equal(ideas.Design.images.length, 1);
    assert.equal((await user.download(map.id, ideas.Interviews.asset_ids[0])).bytes.toString(), 'Call Ada first');
    assert.deepEqual([ideas['Build and test'].is_starred, ideas['Build and test'].icon], [1, 'question']);
    assert.match(ideas.Survey.description, /https:\/\/example\.com\/survey/);
    assert.deepEqual(links.sort(), [['Build and test', 'Survey', ''], ['Survey', 'Design', 'informs']]);
    assert.deepEqual(groups('Product launch'), [['boundary', 'Discovery', 'emerald', ['Research', 'Design']], ['summary', 'First quarter', 'default', ['Design', 'Build and test']]]);
  });

  await t.test('a copied Xmind sheet keeps its connections to itself', async () => {
    const copy = JSON.parse(JSON.stringify(launchSheet).replaceAll('"title":"', '"title":"Copy of '));
    const { links } = await send(xmindFile([launchSheet, copy], launchFiles));
    assert.deepEqual(links.sort(), [['Build and test', 'Survey', ''], ['Copy of Build and test', 'Copy of Survey', ''],
      ['Copy of Survey', 'Copy of Design', 'Copy of informs'], ['Survey', 'Design', 'informs']]);
  });

  await t.test('Xmind 8', async () => {
    const { map, ideas, links, groups } = await send(xmind8File(), 0);
    assert.equal(map.title, 'Garden – Plan');
    assert.deepEqual(ideas.Beds.style, { fill: '#123456', text_color: '#ffffff', shape: 'ellipse' });
    assert.match(ideas.Beds.description, /^Dig \*\*deep\*\*\n\n!\[[^\]]*\]\(turbo-asset:\/\/asset_[0-9a-f]{32}\)$/);
    assert.equal(ideas.North.style.line_color, '#ff0000');
    assert.equal(ideas['plan.txt'].asset_ids.length, 2);
    assert.deepEqual(links, [['North', 'Compost', 'feeds']]);
    assert.deepEqual(groups('Garden'), [['boundary', 'All of it', 'default', ['Garden']], ['summary', 'Spring', 'default', ['Beds', 'plan.txt']]]);
  });

  await t.test('FreeMind and Freeplane', async () => {
    const trip = await send(textFile('Trip.mm', FREEMIND));
    assert.deepEqual(trip.ideas['Pack & go'].task, { status: 'done', priority: 'urgent', due_date: null, assignee: null });
    assert.deepEqual(trip.ideas['Pack & go'].style, { fill: '#ffff99', text_color: '#990000', line_color: '#00cc33', line_width: 4 });
    assert.equal(trip.ideas['Pack & go'].emphasis, 'strong');
    assert.equal(trip.ideas.Tent.style.line_color, '#00cc33');
    assert.match(trip.ideas['Call Jo'].task.due_date, /^2026-01-0[12]$/);
    assert.deepEqual(trip.links.sort(), [['Camp site', 'Pack & go', ''], ['Camp site', 'Tent', '']]);
    assert.equal(trip.groups('Camp site')[0][0], 'boundary');
    const course = await send(textFile('Course.mm', FREEPLANE));
    assert.deepEqual(course.ideas.Lectures.style, { fill: '#003366', text_color: '#ffffff', shape: 'ellipse', line_color: '#ff8800', line_style: 'dotted' });
    assert.deepEqual(course.groups('Lectures'), [['summary', 'Basics', 'default', ['One', 'Two']]]);
    assert.ok(course.links.some(([from, to, label]) => from === '\u{1F9EA} Lab' && to === 'One' && label === 'uses'));
  });

  await t.test('MindManager', async () => {
    const { map, ideas, links, groups, folded } = await send(mindManagerFile());
    assert.deepEqual(ideas.Hire.task, { status: 'in_progress', priority: 'urgent', due_date: '2026-02-06', assignee: 'Ann, Raj' });
    assert.deepEqual([ideas.Hire.style, ideas.Hire.emphasis], [{ fill: '#d5e8ff', text_color: '#112233', border_color: '#336699', shape: 'diamond' }, 'strong']);
    assert.deepEqual([ideas.Budget.icon, ideas.Budget.images.length, ideas.Budget.asset_ids.length], ['question', 1, 2]);
    const costs = ideas.Budget.asset_ids.find((id) => id !== ideas.Budget.images[0].asset_id);
    assert.equal((await user.download(map.id, costs)).bytes.toString(), 'Salaries: 2');
    assert.deepEqual([links, folded], [[['Post ad', 'Budget', 'costs']], ['Hire']]);
    assert.deepEqual(groups('Hire'), [['boundary', '', 'emerald', ['Hire']]]);
  });

  await t.test('Markdown', async () => {
    const { map, ideas } = await send(textFile('Week plan.md', '---\ntags: [home]\n---\n# Monday\n- [x] Shop\n  milk & eggs\n\n# Tuesday\n> rest\n'));
    assert.equal(map.title, 'Week plan');
    assert.equal(ideas['Week plan'].description, '---\ntags: [home]\n---');
    assert.equal(ideas['Shop milk & eggs'].task.status, 'done');
    assert.equal(ideas.Tuesday.description, '> rest');
  });
});
