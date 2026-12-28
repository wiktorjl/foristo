import assert from 'node:assert/strict';
import test from 'node:test';
import { startLena } from './helpers/lenaServer.mjs';
import { openProject } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

test('Lena reads and arranges the map, with one undo for everything approved', async t => {
  let respond;
  const { context, page, headers, path, errors, call } = await startLena(t, (...args) => respond(...args));
  const post = async (url, data) => { const reply = await context.request.post(path + url, { headers, data }); assert.equal(reply.status(), 201); return reply.json(); };
  const { map: createdMap } = await post('', { title: 'Fresh project' });
  await post('', { title: 'Second project' });
  const add = async (label, parentNodeId = createdMap.root_node_id) => (await post('/' + createdMap.id + '/nodes', { parentNodeId, label })).node;
  const review = await add('Review');
  await add('Collect', review.id);
  const decide = await add('Decide', review.id);
  await add('Publish');
  const freshGraph = async () => (await context.request.get(path + '/' + createdMap.id, { headers })).json();
  const versions = async () => (await (await context.request.get(path + '/' + createdMap.id + '/versions', { headers })).json()).versions;
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/turbo/');
  await openProject(page, 'Fresh project');
  await page.locator('[data-node-id]', { hasText: 'Publish' }).first().waitFor();
  await button('Lena, AI chat').click();
  const panel = page.getByRole('complementary', { name: 'Lena project chat' });
  const composer = panel.getByRole('textbox', { name: 'Message Lena' });

  // The map's own tools: read the layout, arrange, and one undo for all of it.
  const results = [];
  const script = (...calls) => { let step = 0; respond = ({ results: all }) => { results.splice(0, results.length, ...all); return calls[step++] ?? { message: 'Step done ' + results.length }; }; };
  const ask = async (question) => { await composer.fill(question); await composer.press('Enter'); await panel.getByText('Thinking…').waitFor({ state: 'hidden' }); };
  const undo = page.locator('#map-toolbar').getByRole('button', { name: /^Undo/ });
  const redo = page.locator('#map-toolbar').getByRole('button', { name: /^Redo/ });
  const places = ({ nodes }) => Object.fromEntries(nodes.map(({ id, x, y }) => [id, [x, y]]));
  const settledAt = (expected) => waitFor(async () => JSON.stringify(places(await freshGraph())) === JSON.stringify(expected));
  const start = await freshGraph();
  script(call('canvas.get_layout', {}), call('canvas.arrange', { layout: 'organization' }));
  await ask('Make it an organization chart');
  assert.equal(results[0].data.items.length, start.nodes.length);
  assert.ok(results[0].data.view.onScreen && results[0].data.items.every(({ width, height }) => width > 0 && height > 0));
  assert.equal(results[1].data.overlaps, undefined);
  await panel.getByRole('img', { name: 'The map after these changes' }).waitFor();
  await panel.getByText('Organization chart: the whole map').waitFor();
  assert.deepEqual(places(await freshGraph()), places(start), 'Nothing moves before approval');
  const versionsBefore = (await versions()).length;
  await button('Approve').click();
  await waitFor(async () => JSON.stringify(places(await freshGraph())) !== JSON.stringify(places(start)));
  const chart = places(await freshGraph());
  assert.equal((await versions()).length, versionsBefore, 'Positions are not a version of the content');
  await undo.click();
  await settledAt(places(start));
  await redo.click();
  await settledAt(chart);

  // New ideas, a style, a boundary and an arrangement are one proposal and one undo.
  const publish = start.nodes.find(n => n.label === 'Publish');
  script(call('nodes.create_tree', { parentId: publish.id, nodes: [{ label: 'Draft' }, { label: 'Print' }] }),
    { tool_calls: [...call('nodes.update', { ids: [publish.id], changes: { style: { shape: 'hexagon', fill: '#224466' } } }).tool_calls,
      ...call('groups.create', { kind: 'boundary', ids: [publish.id], label: 'Release' }).tool_calls, ...call('canvas.arrange', { layout: 'timeline' }).tool_calls] });
  await ask('Plan the release');
  await panel.getByText('Add 2 ideas, edit 1 idea, change 1 group, arrange', { exact: false }).waitFor();
  await button('Approve').click();
  await button('Approve').waitFor({ state: 'hidden' });
  await waitFor(async () => (await freshGraph()).nodes.length === start.nodes.length + 2);
  await page.waitForTimeout(500);
  const planned = await freshGraph();
  assert.equal(planned.nodes.find(n => n.id === publish.id).style.shape, 'hexagon');
  assert.equal(planned.nodes.flatMap(n => n.groups).length, 1);
  await page.getByText('Release', { exact: true }).first().waitFor();
  await undo.click();
  await settledAt(chart);
  const back = await freshGraph();
  assert.deepEqual([back.nodes.length, back.nodes.find(n => n.id === publish.id).style, back.nodes.flatMap(n => n.groups)], [start.nodes.length, {}, []]);
  await redo.click();
  await settledAt(places(planned));

  // Looking around needs no approval and changes nothing.
  const untouched = await freshGraph();
  await button('Notes view').click();
  script(call('canvas.set_view', { collapseIds: [review.id], lines: 'metro', show: 'all' }));
  await ask('Show me the overview');
  await page.locator(`[data-node-id="${decide.id}"]`).waitFor({ state: 'detached' });
  assert.equal(await page.getByLabel(/routing/i).inputValue(), 'metro');
  script(call('canvas.set_view', { selectIds: [decide.id, publish.id], show: 'selection' }));
  await ask('Select Decide and Publish');
  await page.locator(`[data-node-id="${decide.id}"]`).waitFor();
  await page.getByText(/2 (ideas )?selected/).first().waitFor();
  assert.deepEqual(await freshGraph(), untouched, 'The project is as it was');

  await openProject(page, 'Second project');
  await panel.locator('header small', { hasText: 'Second project' }).waitFor();
  // Another project can be arranged too, with its own undo, but only the open one shown.
  const elsewhere = { projectId: createdMap.id };
  const unarranged = await freshGraph();
  script({ tool_calls: [...call('canvas.arrange', { ...elsewhere, layout: 'logic' }).tool_calls, ...call('canvas.set_view', { ...elsewhere, show: 'all' }).tool_calls,
    ...call('canvas.get_layout', elsewhere).tool_calls] });
  await ask('Arrange the fresh project');
  assert.match(results[1].error.message, /Only the open project/);
  assert.equal(results[2].data.overlaps, undefined);
  assert.equal(results[2].data.view, undefined);
  const arrangement = panel.getByRole('region', { name: 'Proposed changes in Fresh project', exact: true });
  await arrangement.getByRole('button', { name: 'Approve' }).click();
  await arrangement.getByText('Applied', { exact: true }).waitFor();
  const proposed = Object.fromEntries(results[2].data.items.map(({ id, x, y }) => [id, [x, y]]));
  await waitFor(async () => Object.entries(places(await freshGraph())).every(([id, at]) => !proposed[id] || at.every((value, axis) => Math.abs(value - proposed[id][axis]) <= 1)));
  assert.notDeepEqual(places(await freshGraph()), places(unarranged));
  assert.equal(await panel.locator('header small').innerText(), 'Second project');
  await openProject(page, 'Fresh project');
  await page.locator('[data-node-id]', { hasText: 'Publish' }).first().waitFor();
  await undo.click();
  await settledAt(places(unarranged));

  assert.deepEqual(errors, []);
});
