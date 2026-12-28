import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNotesIn } from './helpers/noteViews.mjs';
import { launchBrowser } from './helpers/browser.mjs';

const require = createRequire(import.meta.url);

// A note as Obsidian writes one: properties, callouts of several kinds
// (foldable, nested, holding a list, a task and a table), wikilinks, tags,
// highlights, comments, a block id and an embedded file.
const SAMPLE = `---
tags: [project, obsidian]
aliases:
  - Vault copy
status: "in progress"
related: "[[Second note]]"
---
# Imported from Obsidian

Some ==highlighted text== and a #tag. See [[Second note]], [[Second note#Details|the details]] and [[Missing note]]. Hidden: %%a comment%% done. ^block1

> [!warning] Be careful
> This **warning** has a list:
> - one
> - [ ] a task inside
>
> | Col | Val |
> | --- | --- |
> | a | ==b== |

> [!info]
> Titled by its type.

> [!faq]- Folded question
> The answer.

> [!tip]+ Open fold
> A tip.

> [!note] Outer
> > [!bug] Nested bug
> > Inside.

![[diagram.png]]

%%
A comment over
several lines.
%%

Last line`;

const SECOND = '# Intro\n\nText\n\n## Details\n\nDetail text';

test('Obsidian Markdown: callouts, properties, wikilinks, tags, highlights, comments and embeds', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-obsidian-'));
  process.env.TURBO_DB_PATH = join(temp, 'test.db');
  process.env.TURBO_ASSET_DIR = join(temp, 'assets');
  process.env.TURBO_SEED_DEMO = '0';
  process.env.PORT = '0';
  process.env.VITE_DEV = 'false';
  let server, browser;
  t.after(async () => {
    await browser?.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index.js').startServer();
  browser = await launchBrowser();
  const baseURL = `http://localhost:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1600 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'obsidian-user', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const [{ id: mapId }] = (await (await context.request.get('/api/maps?view=metadata', { headers })).json()).maps;
  const graph = async () => (await context.request.get(`/api/maps/${mapId}`, { headers })).json();
  const { map: { root_node_id: parentNodeId } } = await graph();
  const create = async (id, label, description) => {
    const response = await context.request.post(`/api/maps/${mapId}/nodes`, { headers, data: { id, label, description, parentNodeId } });
    assert.ok(response.ok());
  };
  await create('note_obsidian_sample', 'Imported note', SAMPLE);
  await create('note_obsidian_second', 'Second note', SECOND);
  const listNotes = async () => (await graph()).nodes.map(({ id, label, description }) => ({ id, title: label, content: description }));
  const getNote = async (id) => (await listNotes()).find((note) => note.id === id);

  await openNotesIn(context, { newNoteView: 'live', noteView: 'live' });
  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // WebKit reports the keyboard setting in the viewport tag, which it ignores, as an error.
    if (message.type() === 'error' && !/^Viewport argument key "interactive-widget"/.test(message.text())) errors.push(message.text());
  });
  const reader = page.getByTestId('note-reader');
  const title = page.getByRole('textbox', { name: 'Note title' });
  const mode = (name) => page.getByRole('radio', { name, exact: true });
  const waitSaved = () => page.waitForFunction(() => document.querySelector('.note-save-status')?.textContent === 'Saved');
  const openSample = async () => {
    await page.locator('.notes-tree-row.note', { hasText: 'Imported note' }).click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Imported note');
  };
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `obsidian-${name}.png`), fullPage: true });
  };

  await page.goto('/');
  await page.getByRole('button', { name: 'Notes view', exact: true }).click();
  await openSample();

  await t.test('reading shows callouts, properties, links, tags and highlights, and hides comments', async () => {
    await mode('Reading').click();
    await reader.locator('.md-callout').first().waitFor();
    const properties = reader.getByRole('group', { name: 'Properties' });
    assert.deepEqual(await properties.locator('dt').allTextContents(), ['tags', 'aliases', 'status', 'related']);
    assert.deepEqual(await properties.locator('.md-tag').allTextContents(), ['#project', '#obsidian']);
    assert.deepEqual(await properties.locator('dd').allInnerTexts(), ['#project\n#obsidian', 'Vault copy', 'in progress', 'Second note']);
    assert.equal(await reader.locator('h1').textContent(), 'Imported from Obsidian', 'Front matter is not drawn as a heading or rules');
    assert.equal(await reader.locator('hr').count(), 0);

    const callouts = reader.locator('.md-callout');
    assert.deepEqual(await callouts.evaluateAll((boxes) => boxes.map((box) => box.dataset.callout)), ['warning', 'info', 'faq', 'tip', 'note', 'bug']);
    assert.deepEqual(await reader.locator('.md-callout-title-text').allTextContents(),
      ['Be careful', 'Info', 'Folded question', 'Open fold', 'Outer', 'Nested bug']);
    const warning = reader.locator('[data-callout="warning"]');
    assert.equal(await warning.getAttribute('role'), 'note');
    assert.equal(await warning.locator('li').count(), 2, 'A callout holds a list');
    assert.equal(await warning.locator('input[type="checkbox"]').count(), 1, 'and a task');
    assert.equal(await warning.locator('table td mark').textContent(), 'b', 'and a table, with Markdown in its cells');
    assert.equal(await reader.locator('[data-callout="note"] [data-callout="bug"]').count(), 1, 'Callouts nest');
    const [warningColor, infoColor] = await Promise.all(['warning', 'info'].map((type) =>
      reader.locator(`[data-callout="${type}"]`).evaluate((box) => getComputedStyle(box).borderLeftColor)));
    assert.notEqual(warningColor, infoColor, 'Each kind of callout has its own colour');

    // Foldable callouts start as written and open on click.
    const folded = reader.locator('details[data-callout="faq"]');
    assert.equal(await folded.evaluate((details) => details.open), false);
    assert.equal(await reader.locator('details[data-callout="tip"]').evaluate((details) => details.open), true);
    assert.equal(await folded.getByText('The answer.').isVisible(), false);
    await folded.locator('summary').click();
    assert.equal(await folded.getByText('The answer.').isVisible(), true);

    assert.deepEqual(await reader.locator('mark.md-highlight').allTextContents(), ['highlighted text', 'b']);
    assert.deepEqual(await reader.locator('.md-paragraph .md-tag').allTextContents(), ['#tag']);
    assert.deepEqual(await reader.locator('.md-paragraph .md-wikilink').allTextContents(), ['Second note', 'the details', 'Missing note']);
    assert.equal(await reader.locator('.md-wikilink.unresolved').textContent(), 'Missing note', 'A link to a note that does not exist looks different');
    assert.equal(await reader.locator('.md-embed').textContent(), 'diagram.png');
    const text = await reader.innerText();
    for (const hidden of ['a comment', 'several lines', '%%', '^block1', '[!']) assert.ok(!text.includes(hidden), `Reading hides ${hidden}`);
    assert.match(text, /Hidden: done\./);
    assert.match(text, /Last line$/);
    await screenshot('reading');
  });

  await t.test('tasks inside callouts toggle in reading and in live preview', async () => {
    await reader.locator('[data-callout="warning"] input[type="checkbox"]').click();
    await waitSaved();
    assert.match((await getNote('note_obsidian_sample')).content, /^> - \[x\] a task inside$/m);

    await mode('Live preview').click();
    // Choosing a view puts the cursor in the note; leave it, so every line renders.
    await title.click();
    const box = page.locator('.cm-md-callout-widget [data-callout="warning"] input[type="checkbox"]');
    await box.waitFor();
    assert.equal(await box.isChecked(), true);
    await box.click();
    await waitSaved();
    assert.match((await getNote('note_obsidian_sample')).content, /^> - \[ \] a task inside$/m);
    await page.locator('.cm-md-callout-widget [data-callout="warning"] input[type="checkbox"]:not(:checked)').waitFor();
    assert.equal(await page.locator('.cm-md-callout-source').count(), 0, 'Toggling a task does not open the callout for editing');
  });

  await t.test('live preview draws callouts and properties as reading does, and shows their Markdown while editing', async () => {
    assert.equal(await page.locator('.cm-md-properties-widget').getByRole('group', { name: 'Properties' }).count(), 1);
    assert.equal(await page.locator('.cm-line.cm-md-h1').textContent(), 'Imported from Obsidian');
    assert.equal(await page.locator('.cm-md-callout-widget').count(), 5, 'Each top-level callout is one block');
    const look = (selector) => page.locator(selector).first().evaluate((box) => {
      const style = getComputedStyle(box);
      const titleStyle = getComputedStyle(box.querySelector('.md-callout-title'));
      const bounds = box.getBoundingClientRect();
      return { left: bounds.left, width: bounds.width, background: style.backgroundColor, border: style.borderLeft,
        title: [titleStyle.color, titleStyle.fontSize, titleStyle.fontWeight], text: box.innerText };
    });
    const live = await look('.cm-md-callout-widget [data-callout="warning"]');
    await screenshot('live-preview');
    await mode('Reading').click();
    assert.deepEqual(await look('[data-testid="note-reader"] [data-callout="warning"]'), live, 'Callouts look the same in both modes');
    await mode('Live preview').click();
    // Choosing a view puts the cursor in the note; leave it, so every line renders.
    await title.click();

    // The fold opens in place, without opening the Markdown.
    const folded = page.locator('.cm-md-callout-widget details[data-callout="faq"]');
    await folded.locator('summary').click();
    assert.equal(await folded.evaluate((details) => details.open), true);
    assert.equal(await page.locator('.cm-md-callout-source').count(), 0);

    // Clicking a callout shows its Markdown until the cursor leaves it.
    await page.locator('.cm-md-callout-widget [data-callout="info"]').getByText('Titled by its type.').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.cm-line')].some((line) => line.textContent === '> [!info]'));
    assert.deepEqual(await page.locator('.cm-line.cm-md-callout-source').allTextContents(), ['> [!info]', '> Titled by its type.']);
    assert.equal(await page.locator('.cm-md-callout-widget').count(), 4, 'Other callouts stay rendered');
    await title.click();
    await page.waitForFunction(() => document.querySelectorAll('.cm-md-callout-widget').length === 5);

    // So do the properties.
    await page.locator('.cm-md-properties-widget dt').first().click();
    await page.waitForFunction(() => document.querySelector('.cm-line')?.textContent === '---');
    assert.ok((await page.locator('.cm-line.cm-md-frontmatter').allTextContents()).includes('tags: [project, obsidian]'));
    assert.equal(await page.locator('.cm-md-h2').count(), 0, 'Front matter is never drawn as a heading');
    await title.click();
    await page.locator('.cm-md-properties-widget').waitFor();

    // Inline syntax renders on lines away from the cursor.
    const paragraph = page.locator('.cm-line', { hasText: 'Some highlighted' });
    assert.equal(await paragraph.locator('.cm-md-highlight').textContent(), 'highlighted text');
    assert.equal(await paragraph.locator('.cm-md-tag-pill').textContent(), '#tag');
    assert.deepEqual(await paragraph.locator('.cm-md-wikilink').allTextContents(), ['Second note', 'the details', 'Missing note']);
    assert.equal(await paragraph.locator('.cm-md-wikilink-unresolved').textContent(), 'Missing note');
    assert.equal(await paragraph.locator('.cm-md-comment').textContent(), '%%a comment%%', 'Editing shows comments, muted');
    assert.equal(await page.locator('.cm-content .md-embed').textContent(), 'diagram.png');
  });

  await t.test('wikilinks open notes and headings, and create notes that do not exist yet', async () => {
    await page.locator('.cm-md-wikilink', { hasText: 'Second note' }).first().click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Second note');
    await page.locator('.cm-line.cm-md-h1').waitFor();

    await openSample();
    await page.locator('.cm-md-wikilink', { hasText: 'the details' }).click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Second note');
    // The heading's line holds the cursor, so it shows its Markdown.
    await page.waitForFunction(() => document.querySelector('.cm-activeLine, .cm-line.cm-md-h2')?.textContent === '## Details');

    await openSample();
    await mode('Reading').click();
    await reader.getByRole('button', { name: 'Missing note', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'Missing note');
    await waitSaved();
    assert.ok((await listNotes()).some((note) => note.title === 'Missing note'), 'The missing note was created');
    await page.locator('.notes-tree-row.note', { hasText: 'Missing note' }).waitFor();

    await openSample();
    await mode('Reading').click();
    assert.equal(await reader.locator('.md-wikilink.unresolved').count(), 0, 'The link now finds its note');
  });

  await t.test('tags search the notes', async () => {
    await reader.locator('.md-paragraph').getByRole('button', { name: '#tag', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Search notes' });
    assert.equal(await search.inputValue(), '#tag');
    const result = page.locator('.notes-result', { hasText: 'Imported note' });
    await result.waitFor();
    assert.equal(await page.locator('.notes-result').count(), 1, 'Only the note with the tag matches');
    await page.getByRole('button', { name: 'Clear search' }).click();
    assert.deepEqual(errors, []);
  });

  await t.test('idea notes show callouts and toggle the tasks in them', async () => {
    const graph = await (await context.request.get(`/api/maps/${mapId}`, { headers })).json();
    const created = await (await context.request.post(`/api/maps/${mapId}/nodes`, { headers, data: {
      label: 'Callout idea', description: '> [!todo] Next steps\n> - [ ] Write it up\n> - [x] Plan it',
      detail_view_mode: 'markdown', parentNodeId: graph.map.root_node_id, x: 320, y: 40
    } })).json();
    const nodeId = created.node.id;
    await page.reload();
    await page.getByRole('button', { name: 'Mind map view', exact: true }).click();
    const idea = page.locator(`[data-node-id="${nodeId}"]`);
    await idea.waitFor();
    await idea.getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.locator('#node-detail-view').getByRole('radio', { name: 'Reading', exact: true }).click();
    const preview = page.getByTestId('detail-markdown-view');
    const callout = preview.locator('[data-callout="todo"]');
    await callout.waitFor();
    assert.equal(await callout.locator('.md-callout-title-text').textContent(), 'Next steps');
    await callout.locator('input[type="checkbox"]').first().click();
    const saved = async () => (await (await context.request.get(`/api/maps/${mapId}`, { headers })).json()).nodes.find((node) => node.id === nodeId);
    for (let attempt = 0; attempt < 50 && !(await saved()).description.includes('[x] Write it up'); attempt += 1) await page.waitForTimeout(100);
    assert.equal((await saved()).description, '> [!todo] Next steps\n> - [x] Write it up\n> - [x] Plan it');
    assert.deepEqual(errors, []);
  });
});
