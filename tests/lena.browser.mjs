import assert from 'node:assert/strict';
import test from 'node:test';
import { startLena } from './helpers/lenaServer.mjs';
import { openProject } from './helpers/projectActions.mjs';
import { waitFor } from './helpers/waitFor.mjs';

test('Lena retrieves project passages and proposes changes to approve in both views', async t => {
  let respond;
  const { context, page, headers, path, inputs, errors, call } = await startLena(t, (...args) => respond(...args));
  const { maps } = await (await context.request.get(path + '?view=metadata', { headers })).json();
  const mapPath = path + '/' + maps[0].id;
  const graph = async () => (await (await context.request.get(mapPath, { headers })).json()).nodes;
  const idea = (await graph())[0];
  // Another idea of the project, edited as a note.
  const { node: note } = await (await context.request.post(mapPath + '/nodes', { headers, data: { parentNodeId: idea.id, label: 'Brief',
    description: 'Intro. '.repeat(700) + 'Due Friday' } })).json();
  const savedNote = async () => (await graph()).find(node => node.id === note.id);
  respond = ({ results, view, ideas }, prompt) => {
    if (prompt === 'Which project is open?') return { message: 'You are in the new project.' };
    if (prompt === 'What is the idea called?') return { message: ideas.find(item => item.id === idea.id).label };
    const isNote = view === 'notes';
    let data;
    if (!results.length) data = isNote ? call('nodes.search', { query: 'Friday' }) : call('nodes.get', { ids: [idea.id] });
    else if (results.at(-1).name === 'nodes.search') data = call('notes.read', { nodeId: results.at(-1).data.items[0].id, find: 'Due Friday' });
    else if (results.at(-1).name === 'notes.read') data = call('notes.edit', { items: [{ id: note.id, edits: [{ find: 'Due Friday', replace: 'Due Monday' }] }] });
    else if (results.at(-1).name === 'nodes.get') data = call('nodes.update', { ids: [idea.id], changes: { label: view + ' approved' } });
    else data = { message: isNote ? 'I will move the deadline.' : 'I will rename the idea.' };
    return data;
  };
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/turbo/');
  const launcher = await button('Lena, AI chat').boundingBox();
  assert.equal(launcher.x + launcher.width, page.viewportSize().width);
  await button('Lena, AI chat').click();
  const panel = page.getByRole('complementary', { name: 'Lena project chat' });
  for (const view of ['mindmap','notes']) {
    if (view === 'notes') {
      await button('Notes view').click();
      await page.locator('.notes-tree-row.note', { hasText: 'Brief' }).click();
      await page.getByTestId('note-reader').waitFor();
    }
    const input = panel.getByRole('textbox');
    await input.fill('Change the ' + (view === 'notes' ? 'deadline and title' : 'idea name'));
    await input.press('Enter');
    await button('Approve').first().waitFor();
    if (view === 'notes') {
      assert.equal((await savedNote()).description, note.description);
      assert.match(inputs.at(-1).results.at(-2).data.text, /Due Friday/);
      await panel.getByText('Due Monday', { exact: true }).waitFor();
      assert.equal(inputs.at(-1).context.selectedId, note.id, 'Lena knows the open note');
      await button('Approve').click();
      await button('Approve').waitFor({ state: 'hidden' });
      assert.equal(await panel.getByText('Applied', { exact: true }).count(), 2);
      await page.waitForFunction(() => document.querySelector('.cm-content').cmTile.root.view.state.doc.toString().endsWith('Due Monday'));
      assert.equal((await savedNote()).label, 'Brief');
      assert.match((await savedNote()).description, /Due Monday$/);
    } else {
      assert.equal((await graph()).find(n => n.id === idea.id).label, view === 'mindmap' ? idea.label : 'mindmap approved');
      await button('Approve').click();
      await button('Approve').waitFor({ state: 'hidden' });
      assert.equal((await graph()).find(n => n.id === idea.id).label, view + ' approved');
    }
  }
  await panel.getByRole('textbox').fill('What is the idea called?');
  await panel.getByRole('textbox').press('Enter');
  await panel.locator('article').last().getByText('mindmap approved', { exact: true }).waitFor();
  assert.match(inputs[0].systemPrompt, /Be concise, direct/);
  await button('Collapse Lena').click();
  await button('Lena, AI chat').click();
  assert.equal(await panel.getByText('Applied', { exact: true }).count(), 2);
  await page.setViewportSize({ width: 320, height: 568 });
  await button('Collapse Lena').click();
  await button('Lena, AI chat').click();
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 321);
  assert.equal(await panel.getByText('Applied', { exact: true }).count(), 2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await button('Projects').click();
  await button('New project').click();
  await page.getByRole('textbox', { name: 'New project name' }).fill('Fresh project');
  await button('Create project').click();
  await panel.getByText('Fresh project', { exact: true }).waitFor();
  assert.equal(await panel.locator('article').count(), 0);
  await panel.getByRole('textbox').fill('Which project is open?');
  await panel.getByRole('textbox').press('Enter');
  await panel.getByText('You are in the new project.', { exact: true }).waitFor();
  assert.equal(inputs.at(-1).context.project, 'Fresh project');
  assert.ok(inputs.at(-1).context.ideas.every(doc => doc.id !== idea.id && doc.id !== note.id));

  const createdMap = (await (await context.request.get(path + '?view=metadata', { headers })).json()).maps.find(m => m.title === 'Fresh project');
  const freshGraph = async () => (await context.request.get(path + '/' + createdMap.id, { headers })).json();
  const before = await freshGraph();
  const composer = panel.getByRole('textbox', { name: 'Message Lena' });
  const userBubble = panel.locator('.from-user').last();
  const assistantBubble = panel.locator('.from-lena').last();
  assert.notEqual(await userBubble.evaluate(el => getComputedStyle(el).backgroundColor),
    await assistantBubble.evaluate(el => getComputedStyle(el).backgroundColor));
  // Paste rather than read the clipboard, which only Chromium lets a test allow.
  const pasted = async () => {
    await composer.fill('');
    await composer.press('ControlOrMeta+v');
    const text = await composer.inputValue();
    await composer.fill('');
    return text;
  };
  await assistantBubble.getByRole('button', { name: 'Copy message' }).click();
  await assistantBubble.getByRole('status').getByText('Copied', { exact: true }).waitFor();
  assert.equal(await pasted(), 'You are in the new project.');
  await userBubble.getByRole('button', { name: 'Copy message' }).click();
  await userBubble.getByRole('status').getByText('Copied', { exact: true }).waitFor();
  assert.equal(await pasted(), 'Which project is open?');

  let release;
  const hold = new Promise(done => { release = done; });
  let signalRequest;
  const requested = new Promise(done => { signalRequest = done; });
  let calls = 0;
  const addStages = { nodes: [{ label: 'Review', note: 'Review notes', children: [{ label: 'Collect' }, { label: 'Decide', starred: true }] }, { label: 'Publish' }] };
  respond = async ({ results }, prompt) => {
    if (results.length) return { message: 'I will add ideas for ' + prompt };
    calls++;
    signalRequest();
    await hold;
    return call('nodes.create_tree', addStages);
  };
  await button('Mind map view').click();
  await button('Edit message').click();
  await panel.getByRole('textbox', { name: 'Edit your message' }).fill('Add two stages');
  await button('Save and resend').click();
  try {
    await requested;
    const thinking = await panel.getByText('Thinking…', { exact: true }).boundingBox();
    const entry = await composer.boundingBox();
    assert.ok(thinking.y + thinking.height <= entry.y);
    assert.equal(await page.locator('.ai-activity:visible').count(), 0);
  } finally { release(); }
  await panel.getByText('I will add ideas for Add two stages').waitFor();
  assert.equal(await panel.locator('.from-user').count(), 1);
  await button('Regenerate reply').click();
  await button('Approve').first().waitFor();
  assert.equal(calls, 2);
  assert.equal((await freshGraph()).nodes.length, before.nodes.length);
  await panel.getByText('Add 4 ideas', { exact: true }).waitFor();
  assert.deepEqual(await panel.locator('.lena-changes li').allInnerTexts(), ['Review\nReview notes', 'Collect', 'Decide', 'Publish']);
  // A server that cannot answer leaves the proposal open to try again.
  await page.route('**/api/maps/*/changes', route => route.fulfill({ status: 503, json: { error: 'The server is busy.' } }), { times: 1 });
  await button('Approve').click();
  await panel.getByRole('alert').getByText('The server is busy.').waitFor();
  assert.equal((await freshGraph()).nodes.length, before.nodes.length);
  const versions = async () => (await (await context.request.get(path + '/' + createdMap.id + '/versions', { headers })).json()).versions;
  const versionCount = (await versions()).length;
  await button('Approve').click();
  await panel.getByText('Applied', { exact: true }).waitFor();
  const after = await freshGraph();
  const child = after.nodes.find(n => n.label === 'Review');
  assert.equal(after.nodes.length, before.nodes.length + 4);
  assert.equal(child.description, 'Review notes');
  assert.ok(after.edges.some(e => e.source_node_id === createdMap.root_node_id && e.target_node_id === child.id && e.kind === 'hierarchy'));
  assert.deepEqual([(await versions()).length, (await versions())[0].summary], [versionCount + 1, 'Lena: Added 4 ideas']);
  await page.locator('[data-node-id]', { hasText: 'Decide' }).first().waitFor();
  // One undo takes all of it back, and one redo returns it, also after a reload.
  await page.locator('#map-toolbar').getByRole('button', { name: /^Undo/ }).click();
  await waitFor(async () => (await freshGraph()).nodes.length === before.nodes.length);
  await page.locator('[data-node-id]', { hasText: 'Decide' }).waitFor({ state: 'detached' });
  await page.locator('#map-toolbar').getByRole('button', { name: /^Redo/ }).click();
  await waitFor(async () => (await freshGraph()).nodes.length === before.nodes.length + 4);
  await page.locator('[data-node-id]', { hasText: 'Decide' }).first().waitFor();
  const decide = (await freshGraph()).nodes.find(n => n.label === 'Decide');
  assert.equal(decide.is_starred, 1);

  // Another tab changed an idea first: nothing is overwritten unseen, and the
  // proposal then applies to the version it left.
  respond = ({ results }) => results.length ? { message: 'I will color it.' } : call('nodes.update', { ids: [decide.id], changes: { color: 'rose' } });
  await composer.fill('Make Decide rose');
  await composer.press('Enter');
  await panel.getByText('I will color it.').waitFor();
  assert.equal((await context.request.put(path + '/' + createdMap.id + '/nodes/' + decide.id, { headers, data: { description: 'From elsewhere' } })).status(), 200);
  await button('Approve').click();
  await panel.getByRole('alert').getByText(/“Decide” changed in another tab/).waitFor();
  assert.equal((await freshGraph()).nodes.find(n => n.id === decide.id).color, 'default');
  await button('Approve').click();
  await button('Approve').waitFor({ state: 'hidden' });
  const both = (await freshGraph()).nodes.find(n => n.id === decide.id);
  assert.deepEqual([both.color, both.description], ['rose', 'From elsewhere']);

  const { token: otherToken } = await (await context.request.post('/turbo/api/auth/signup', {
    data: { username: 'other-owner', password: 'lena-password' } })).json();
  // Stop, and collapsing the panel, end the lookups and put the question back.
  const thinking = panel.getByText('Thinking…', { exact: true });
  respond = async () => { calls++; await new Promise(done => setTimeout(done, 300)); return call('nodes.search', { query: 'anything' }); };
  const settledCalls = async () => {
    await page.waitForTimeout(700);
    const count = calls;
    await page.waitForTimeout(700);
    assert.equal(calls, count, 'No provider call follows');
  };
  const articles = await panel.locator('article').count();
  calls = 0;
  await composer.fill('Look everywhere');
  await composer.press('Enter');
  await thinking.waitFor();
  await button('Stop Lena').click();
  await panel.getByText('Stopped. Nothing was changed.').waitFor();
  assert.ok(calls <= 2);
  await settledCalls();
  assert.equal(await composer.inputValue(), 'Look everywhere');
  assert.equal(await panel.locator('article').count(), articles);
  await composer.press('Enter');
  await thinking.waitFor();
  await button('Collapse Lena').click();
  await settledCalls();
  await button('Lena, AI chat').click();
  assert.equal(await composer.inputValue(), 'Look everywhere');

  // Approving a new idea in Notes keeps the open note and its running @ai.
  respond = ({ results }) => results.length ? { message: 'I will add it.' } : call('nodes.create_tree', { nodes: [{ label: 'Quiet idea' }] });
  await button('Notes view').click();
  await page.locator('.notes-tree-row.note', { hasText: 'Review' }).click();
  let answerInline;
  await page.route('**/api/ai/requests', async route => {
    if (!route.request().postDataJSON().label.startsWith('Note @ai')) return route.fallback();
    await new Promise(done => { answerInline = done; });
    const data = { insert: 'Written meanwhile.', edits: [] };
    return route.fulfill({ json: { text: JSON.stringify(data), data } });
  });
  await page.getByRole('radio', { name: 'Source', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('@ai continue');
  await page.keyboard.press('Enter');
  await page.locator('.cm-ai-running').waitFor();
  await composer.fill('Add an idea');
  await composer.press('Enter');
  await button('Approve').last().click();
  await waitFor(async () => (await freshGraph()).nodes.some(n => n.label === 'Quiet idea'));
  assert.equal(await page.getByLabel('Note title').inputValue(), 'Review');
  assert.equal(await page.locator('.cm-ai-running').count(), 1);
  answerInline();
  await page.locator('.cm-line', { hasText: 'Written meanwhile.' }).waitFor();

  // From the open project, Lena searches the others, changes one of them, and
  // never reaches a project of another account.
  await button('Mind map view').click();
  const otherHeaders = { Authorization: 'Bearer ' + otherToken };
  const foreign = (await (await context.request.post(path, { headers: otherHeaders, data: { title: 'Foreign project' } })).json()).map;
  assert.equal((await context.request.post(path + '/' + foreign.id + '/nodes', { headers: otherHeaders,
    data: { parentNodeId: foreign.root_node_id, label: 'Foreign Brief', description: 'Due Monday, private' } })).status(), 201);
  const firstTitle = maps[0].title;
  const ofLast = (name, results) => results.findLast(result => result.name === name);
  respond = ({ results }) => {
    if (!results.length) return { tool_calls: [{ name: 'projects.list' }, { name: 'projects.search', arguments: { query: 'Due Monday' } },
      { name: 'map.get_tree', arguments: { projectId: foreign.id } }, { name: 'nodes.create_tree', arguments: { projectId: foreign.id, nodes: [{ label: 'Intruder' }] } }] };
    if (results.at(-1).name === 'nodes.create_tree' && !results.at(-1).ok) {
      const [{ projectId, id }] = ofLast('projects.search', results).data.items;
      return { tool_calls: [{ name: 'notes.edit', arguments: { projectId, items: [{ id, append: 'Checked by Lena' }] } },
        { name: 'nodes.create_tree', arguments: { projectId, nodes: [{ label: 'Follow up' }] } }, { name: 'nodes.create_tree', arguments: { nodes: [{ label: 'See the brief' }] } }] };
    }
    return { message: 'I will change both projects.' };
  };
  await composer.fill('Find the brief in my projects and add a follow-up');
  await composer.press('Enter');
  await panel.getByText('I will change both projects.').waitFor();
  const lookups = inputs.at(-1).results;
  assert.deepEqual(ofLast('projects.list', lookups).data.items.map(item => item.projectId).sort(), [maps[0].id, createdMap.id].sort());
  assert.deepEqual(ofLast('projects.search', lookups).data.items.map(item => [item.projectId, item.label]), [[maps[0].id, 'Brief']]);
  assert.deepEqual(lookups.filter(result => !result.ok).map(result => result.error.code), ['NOT_FOUND', 'NOT_FOUND']);
  assert.doesNotMatch(JSON.stringify(inputs), /Foreign Brief|Foreign project/);
  const there = panel.getByRole('region', { name: 'Proposed changes in ' + firstTitle, exact: true });
  const here = panel.getByRole('region', { name: 'Proposed changes', exact: true }).last();
  await there.getByText('Add 1 idea, edit 1 idea', { exact: true }).waitFor();
  await there.getByText(firstTitle, { exact: true }).waitFor();
  assert.ok(!(await graph()).some(n => n.label === 'Follow up'));
  // Edited elsewhere since: the approval applies to the latest version.
  assert.equal((await context.request.put(mapPath + '/nodes/' + note.id, { headers, data: { description: (await savedNote()).description + ' at noon' } })).status(), 200);
  await there.getByRole('button', { name: 'Approve' }).click();
  await there.getByText('Applied', { exact: true }).waitFor();
  assert.match((await savedNote()).description, /Due Monday at noon\n\nChecked by Lena$/);
  assert.ok((await graph()).some(n => n.label === 'Follow up'));
  assert.ok(!(await freshGraph()).nodes.some(n => n.label === 'See the brief'), 'Each project is approved on its own');
  assert.equal(await panel.locator('header small').innerText(), 'Fresh project', 'The open project stays open');
  await here.getByRole('button', { name: 'Reject' }).click();
  await here.getByText('Rejected', { exact: true }).waitFor();
  // Its undo waits in the project it belongs to.
  await openProject(page, firstTitle);
  await panel.locator('header small', { hasText: firstTitle }).waitFor();
  await page.locator('[data-node-id]', { hasText: 'Follow up' }).first().waitFor();
  await page.locator('#map-toolbar').getByRole('button', { name: /^Undo/ }).click();
  await waitFor(async () => !(await graph()).some(n => n.label === 'Follow up'));
  assert.match((await savedNote()).description, /Due Monday at noon$/);

  const denied = await context.request.get(mapPath, { headers: { Authorization: 'Bearer ' + otherToken } });
  assert.equal(denied.status(), 404);
  assert.deepEqual(errors, []);
});
