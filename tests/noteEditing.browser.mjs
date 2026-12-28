import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { pasteFiles } from './helpers/input.mjs';
import { detailNotesEditor, getDetailNotesValue, setDetailNotesSelection } from './helpers/detailTools.mjs';

const require = createRequire(import.meta.url);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const SYNTAX = `# Syntax

Text with a footnote[^1], another[^two] and one inline^[Written in place].
Inline $x^2$ costs $5 or $10, H<sub>2</sub>O, <kbd>Ctrl</kbd> and <script>alert(1)</script>.

- one
  - nested
    - deeper
- [x] done
  - [ ] child task

3. third
4. fourth

~~~js
const answer = 42; // code
~~~

\`\`\`mermaid
graph TD; Start-->Finish;
\`\`\`

$$
\\int_0^1 x\\,dx
$$

Underlined heading
------------------

##### Fifth level

Bare https://example.test/a_b_c, <https://example.test/angle>, mail@example.test, [by label][home] and [to a heading](#fifth-level). Escaped \\*stars\\*.

<details><summary>More **here**</summary>

- [ ] hidden task

</details>

<div align="center" onclick="alert(1)"><b>Centered</b><img src="x" onerror="alert(1)"></div>

    indented code

[home]: https://example.test/home "Home"
[^1]: The first note.
[^two]: The second,
    with more.`;

test('notes are edited the same way in Notes and in idea details', { timeout: 240_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-note-editing-'));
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
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 900 } });
  const { token } = await (await context.request.post('/api/auth/signup', { data: { username: 'note-editing', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Editing', rootLabel: 'Center' });
  const add = async (label, description, x, y) => (await api('POST', `/maps/${map.id}/nodes`, { label, description, parentNodeId: map.root_node_id, x, y })).node;
  const LONG = Array.from({ length: 80 }, (_, index) => `## Section ${index + 1}\n\nParagraph ${index + 1} of the long note.`).join('\n\n');
  const empty = await add('Empty', '', 340, -220);
  const written = await add('Written', 'Some **bold** text.', 340, -60);
  const syntax = await add('Syntax', SYNTAX, 340, 100);
  const long = await add('Long', LONG, 340, 260);
  const plainText = await add('Plain', 'Some plain text.', -340, -200);
  await add('Links', 'See [[Long#Section 40]].', -340, 0);

  await context.addInitScript((value) => localStorage.setItem('turbo_auth_token', value), token);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/^Viewport argument key|Failed to load resource/.test(message.text())) errors.push(message.text());
  });
  const shot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `note-${name}.png`) });
  };
  const mode = async (scope, name, checked = 'true') => {
    await scope.locator(`[role="radio"][aria-label="${name}"][aria-checked="${checked}"]`).waitFor();
  };
  const details = page.locator('#node-detail-view');
  const notes = page.locator('.notes-main');
  const openIdea = async (id) => {
    if (await details.isVisible()) await details.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await page.locator(`[data-node-id="${id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await details.waitFor();
  };
  const openNote = async (label) => {
    await page.locator('.notes-tree-row.note').filter({ hasText: label }).first().click();
    await page.waitForFunction((title) => document.querySelector('.note-title-input')?.value === title, label);
  };
  const toNotes = () => page.getByRole('button', { name: 'Notes view', exact: true }).click();
  const toMap = () => page.getByRole('button', { name: 'Mind map view', exact: true }).click();
  const topHeading = (selector) => page.evaluate((selected) => {
    const scroller = document.querySelector(selected);
    const top = scroller.getBoundingClientRect().top;
    return [...scroller.querySelectorAll('.md-heading, .cm-md-h2')].filter((element) => element.getClientRects().length && element.getBoundingClientRect().bottom > top)[0]?.textContent;
  }, selector);
  const section = (text) => Number(/\d+/.exec(text || '')?.[0]);
  await page.goto('/');
  await page.locator('.mindmap-node').first().waitFor();

  await t.test('empty notes open in Live preview and notes with text in Reading, in both places', async () => {
    await openIdea(empty.id);
    await mode(details, 'Live preview');
    await openIdea(written.id);
    await mode(details, 'Reading');
    await details.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await toNotes();
    await openNote('Empty');
    await mode(notes, 'Live preview');
    await openNote('Written');
    await mode(notes, 'Reading');
    assert.equal(await notes.locator('.md-paragraph strong').textContent(), 'bold');
    // A new note: its name first, then its text.
    await page.locator('.notes-sidebar').getByRole('button', { name: 'New note', exact: true }).first().click();
    await mode(notes, 'Live preview');
    await page.waitForFunction(() => document.activeElement?.matches('.note-title-input'));
    await page.keyboard.type('Fresh');
    await page.keyboard.press('Enter');
    await page.keyboard.type('# Hello');
    await mode(notes, 'Live preview');
    assert.equal(await notes.locator('.cm-line').first().textContent(), '# Hello', 'writing does not change the view');
    await openNote('Written');
    await openNote('Fresh');
    await mode(notes, 'Reading');
    assert.equal(await notes.locator('.note-reader h1').textContent(), 'Hello');
    // Its name can be changed while reading; Enter goes on to the text.
    await notes.getByRole('textbox', { name: 'Note title' }).fill('Fresher');
    await page.keyboard.press('Enter');
    await mode(notes, 'Live preview');
    await page.waitForFunction(() => document.activeElement?.classList.contains('cm-content'));
  });

  await t.test('the view switch, keys and double-click work alike', async () => {
    for (const place of ['notes', 'details']) {
      if (place === 'notes') await openNote('Written');
      else { await toMap(); await openIdea(written.id); }
      const scope = place === 'notes' ? notes : details;
      await mode(scope, 'Reading');
      const reader = scope.getByRole('group', { name: 'Notes preview' });
      await reader.locator('.md-paragraph').dblclick();
      await mode(scope, 'Live preview');
      await page.waitForFunction(() => document.activeElement?.classList.contains('cm-content'));
      await scope.getByRole('radio', { name: 'Live preview' }).click();
      await page.keyboard.press('Control+e');
      await mode(scope, 'Reading');
      await page.waitForFunction(() => document.activeElement?.matches('.note-pane-reader'));
      await page.keyboard.press('Enter');
      await mode(scope, 'Live preview');
      await scope.getByRole('radio', { name: 'Live preview' }).focus();
      await page.keyboard.press('ArrowRight');
      await mode(scope, 'Source');
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Source');
    }
  });

  await t.test('changing views keeps the place in the text', async () => {
    for (const place of ['details', 'notes']) {
      if (place === 'details') await openIdea(long.id);
      else { await details.getByRole('button', { name: 'Close detail view', exact: true }).click(); await toNotes(); await openNote('Long'); }
      const scope = place === 'notes' ? notes : details;
      const scroller = place === 'notes' ? '.note-body' : '.detail-drawer-body';
      await mode(scope, 'Reading');
      await page.evaluate((selector) => {
        const element = document.querySelector(selector);
        const target = [...element.querySelectorAll('.md-heading')].find((heading) => heading.textContent === 'Section 40');
        element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - 4;
      }, scroller);
      await scope.getByRole('radio', { name: 'Live preview' }).click();
      await page.waitForTimeout(300);
      const live = section(await topHeading(scroller));
      assert.ok(Math.abs(live - 40) <= 1, `${place}: Live preview stays near section 40, not ${live}`);
      await page.keyboard.press('Control+e');
      await page.waitForTimeout(100);
      const read = section(await topHeading(scroller));
      assert.ok(Math.abs(read - 40) <= 1, `${place}: Reading stays near section 40, not ${read}`);
      // Headings are the same size in both views.
      const size = (selector) => scope.locator(selector).first().evaluate((element) => getComputedStyle(element).fontSize);
      const readingSize = await size('.md-h2');
      await scope.getByRole('radio', { name: 'Live preview' }).click();
      assert.equal(await size('.cm-md-h2'), readingSize);
    }
  });

  await t.test('links to a heading open it, in Reading too', async () => {
    await toMap();
    const links = (await api('GET', `/maps/${map.id}`)).nodes.find((node) => node.label === 'Links');
    await openIdea(links.id);
    await details.getByRole('button', { name: 'Long > Section 40' }).click();
    await page.waitForFunction(() => document.activeElement?.matches('.md-heading') && document.activeElement.textContent === 'Section 40');
    await mode(details, 'Reading');
  });

  await t.test('Reading draws the extensions Obsidian, VS Code and GitHub know', async () => {
    await openIdea(syntax.id);
    const reader = page.getByTestId('detail-markdown-view');
    await reader.locator('.md-diagram-drawing svg').waitFor({ timeout: 30_000 });
    await reader.locator('.katex').first().waitFor();
    await reader.locator('.md-code-keyword').first().waitFor();
    assert.equal(await reader.locator('.md-math-block .katex-display').count(), 1);
    assert.equal(await reader.locator('.katex-error').count(), 0);
    assert.match(await reader.innerText(), /costs \$5 or \$10/);
    assert.equal(await reader.locator('sub').textContent(), '2');
    assert.equal(await reader.locator('.md-paragraph kbd').textContent(), 'Ctrl');
    assert.equal(await reader.locator('.md-ul > li > .md-list > li > .md-list > li').textContent(), 'deeper', 'lists nest');
    assert.equal(await reader.locator('.md-task-item.checked .md-task-item input').isChecked(), false);
    assert.equal(await reader.locator('ol.md-ol').first().getAttribute('start'), '3');
    assert.equal(await reader.locator('h2').textContent(), 'Underlined heading');
    assert.equal(await reader.locator('h5').textContent(), 'Fifth level');
    assert.deepEqual(await reader.locator('.md-paragraph a.md-link').evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
      ['https://example.test/a_b_c', 'https://example.test/angle', 'mailto:mail@example.test', 'https://example.test/home', '#fifth-level']);
    assert.match(await reader.innerText(), /Escaped \*stars\*\./);
    // Footnotes are numbered as they are used and link both ways.
    assert.deepEqual(await reader.locator('.md-footnote-ref').allTextContents(), ['1', '2', '3']);
    assert.match(await reader.locator('.md-footnotes').innerText(), /The first note\.[^]*The second,[^]*with more\.[^]*Written in place/);
    await reader.getByRole('link', { name: 'Footnote 2', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.footnote === '2');
    // HTML is rebuilt from safe parts.
    assert.equal(await reader.locator('script, [onclick], [onerror]').count(), 0);
    assert.equal(await reader.locator('.md-html b').textContent(), 'Centered');
    assert.equal(await reader.locator('.md-code-block', { hasText: 'indented code' }).count(), 1);
    await reader.locator('.md-details summary').click();
    await reader.locator('.md-details input[type="checkbox"]').click();
    await page.waitForFunction(() => document.querySelector('.md-details input')?.checked);
    await reader.locator('.md-heading', { hasText: 'Syntax' }).scrollIntoViewIfNeeded();
    await shot('reading-drawer');
    await reader.locator('.md-paragraph a', { hasText: 'to a heading' }).click();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Fifth level');
    assert.match((await getSaved(syntax.id)), /- \[x\] hidden task/);
  });
  async function getSaved(id) {
    let text = '';
    for (let attempt = 0; attempt < 40; attempt += 1) {
      text = (await api('GET', `/maps/${map.id}`)).nodes.find((node) => node.id === id).description;
      if (text.includes('[x] hidden task')) break;
      await page.waitForTimeout(100);
    }
    return text;
  }

  await t.test('Live preview draws them too', async () => {
    await details.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await toNotes();
    await openNote('Syntax');
    await notes.locator('.md-diagram-drawing svg').waitFor({ timeout: 30_000 });
    await shot('reading-notes');
    await notes.getByRole('radio', { name: 'Live preview' }).click();
    await notes.locator('.cm-line sub').waitFor();
    assert.equal(await notes.locator('.cm-line sub').textContent(), '2');
    await notes.locator('.cm-line .katex').first().waitFor();
    await notes.locator('.cm-md-codeblock .md-code-keyword').waitFor();
    await notes.locator('.cm-md-math-widget .katex-display').waitFor();
    await notes.locator('.cm-md-diagram-widget svg').waitFor();
    await shot('live-notes');
    assert.equal(await notes.locator('.cm-md-footnote-ref').first().textContent(), '[^1]');
    await notes.locator('.cm-md-diagram-widget').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.cm-line')].some((line) => line.textContent === '```mermaid'));
  });

  await t.test('writing helpers and pasted images work in idea details as in Notes', async () => {
    await toMap();
    await openIdea(empty.id);
    await detailNotesEditor(page).click();
    // Through the real clipboard: Firefox ignores the data of a made-up paste event.
    await page.keyboard.type('https://example.test/guide');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+x');
    await page.keyboard.type('Read the guide today');
    await setDetailNotesSelection(page, 9, 14);
    await page.keyboard.press('ControlOrMeta+v');
    assert.equal(await getDetailNotesValue(page), 'Read the [guide](https://example.test/guide) today');
    await setDetailNotesSelection(page, 0, 4);
    await page.keyboard.type('**');
    assert.equal(await getDetailNotesValue(page), '**Read** the [guide](https://example.test/guide) today');
    await page.keyboard.press('ControlOrMeta+End');
    await pasteFiles(detailNotesEditor(page), [{ name: 'pic.png', type: 'image/png', bytes: PNG }]);
    await page.waitForFunction(() => /!\[pic\]\(turbo-asset:/.test(document.querySelector('[data-testid="detail-note-editor"] .cm-content')?.textContent));
  });

  await t.test('the settings choose the views', async () => {
    await details.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await page.keyboard.press('Control+,');
    await page.getByRole('button', { name: 'Display and UI settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Display & UI settings' });
    await dialog.getByRole('button', { name: /^Notes & Editing/ }).click();
    await dialog.getByRole('group', { name: 'New and empty notes open in' }).getByRole('button', { name: 'Live preview' }).click();
    await dialog.getByRole('group', { name: 'Notes with text open in' }).getByRole('button', { name: 'Last used' }).click();
    await shot('settings');
    await dialog.getByRole('button', { name: 'Compact', exact: true }).click();
    assert.equal(await dialog.getByRole('button', { name: 'Last used' }).getAttribute('aria-pressed'), 'true', 'presets keep it');
    await dialog.getByRole('button', { name: 'Done' }).click();
    const blank = await add('Blank', '', -340, 200);
    await page.reload();
    await openIdea(blank.id);
    await mode(details, 'Live preview');
    await openIdea(written.id);
    await details.getByRole('radio', { name: 'Source' }).click();
    await openIdea(long.id);
    await openIdea(written.id);
    await mode(details, 'Source');
    await details.getByRole('button', { name: 'Close detail view', exact: true }).click();
    await toNotes();
    await openNote('Written');
    await mode(notes, 'Source');
  });

  await t.test('selected text is highlighted in Source and Live preview, in both places', async () => {
    await toMap();
    for (const place of ['details', 'notes']) {
      if (place === 'details') await openIdea(plainText.id);
      else { await details.getByRole('button', { name: 'Close detail view', exact: true }).click(); await toNotes(); await openNote('Plain'); }
      const scope = place === 'notes' ? notes : details;
      for (const view of ['Source', 'Live preview']) {
        await scope.getByRole('radio', { name: view }).click();
        const line = scope.locator('.cm-line').first();
        await line.click();
        await page.keyboard.press('ControlOrMeta+End');
        // Screenshots leave out the caret, so only the highlight can differ.
        const plain = await line.screenshot();
        await page.keyboard.press('ControlOrMeta+a');
        assert.equal(await page.evaluate(() => getSelection().toString()), 'Some plain text.', `${place}, ${view}: all text is selected`);
        await shot(`selection-${place}-${view === 'Source' ? 'source' : 'live'}`);
        assert.ok(!plain.equals(await line.screenshot()), `${place}, ${view}: the selection is visible`);
        // Dragging the mouse over the text selects and highlights it too.
        await page.keyboard.press('ControlOrMeta+End');
        const box = await line.boundingBox();
        await page.mouse.move(box.x + 8, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 90, box.y + box.height / 2, { steps: 6 });
        await page.mouse.up();
        const dragged = await page.evaluate(() => getSelection().toString());
        assert.ok(dragged.length > 3 && 'Some plain text.'.includes(dragged), `${place}, ${view}: dragging selects text, not "${dragged}"`);
        assert.ok(!plain.equals(await line.screenshot()), `${place}, ${view}: the dragged selection is visible`);
      }
    }
  });

  assert.deepEqual(errors, []);
});
