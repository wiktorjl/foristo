import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { brand } from '../shared/branding.mjs';

// Use the real app and API with an isolated database and browser profile.
const require = createRequire(import.meta.url);
const output = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/screenshots');
const temp = mkdtempSync(join(tmpdir(), 'turbo-screenshots-'));
Object.assign(process.env, {
  TURBO_DB_PATH: join(temp, 'showcase.db'), TURBO_ASSET_DIR: join(temp, 'assets'),
  TURBO_SEED_DEMO: '0', PORT: '0', VITE_DEV: 'false', TURBO_BASE_PATH: '/',
});

const examples = [
  {
    slug: 'sepia-writing', theme: 'Sepia', title: 'The Sunday Table · essay collection', root: 'The Sunday Table',
    description: 'An essay collection about food, family, and the places we call home.\n\n**Working question:** What do we carry with us when we leave?',
    branches: [
      { label: 'People & places', icon: 'idea', color: 'amber', children: [
        ['Grandma’s kitchen', 'The blue enamel pot. Radio on before sunrise. Ask Mum for the lentil soup recipe.'],
        ['The corner bakery', 'Interview Elena about taking over the shop. Bring the old street photograph.'],
        ['A table for twelve', 'Three generations, four languages, one very small dining room.'],
      ] },
      { label: 'Threads to follow', icon: 'question', color: 'default', children: [
        ['Recipes as memory', 'Instructions in the margins; the things nobody thought to write down.'],
        ['Leaving & belonging', 'A suitcase full of ingredients. The first meal in a new city.'],
        ['Who gets to tell it?', 'Let each person read their scenes before the final edit.'],
      ] },
      { label: 'Shape of the book', icon: 'goal', color: 'default', children: [
        ['I · Before the guests', 'Open with the kitchen at 6 am. End with the doorbell.'],
        ['II · Around the table', 'The meals we remember, and the conversations we avoid.', { is_starred: true }],
        ['III · What we keep', 'Return to the recipe box. Leave room for a new card.'],
      ] },
      { label: 'Next writing sessions', icon: 'task', color: 'emerald', children: [
        ['Record Mum’s stories', 'Sunday afternoon. Ask about the first dinner in the new house.', { is_starred: true }],
        ['Draft the opening scene', 'Start with sound and smell. Keep it under 1,200 words.'],
        ['Read it out loud', 'Circle anything that sounds polished but does not sound like me.'],
      ] },
    ],
    // The chapter's full note, written after the map is captured with its short one.
    note: { label: 'I · Before the guests', description: 'The kitchen at 6 am: the radio already on, the blue enamel pot ticking as it warms.\n\n> “Nobody measured anything. You watched until your hands knew.”\n\n## Scenes to keep\n- The bread rising under a tea towel\n- Grandma counting chairs out loud\n- The doorbell, too early, every time\n\n## Still to do\n- [x] Record Mum’s version of the lentil soup\n- [ ] Check the year they moved into the house\n- [ ] Read the opening out loud\n\n| Draft | Words | Status |\n| --- | --- | --- |\n| First pass | 1,180 | Done |\n| Second pass | 960 | Editing |\n' },
  },
  {
    slug: 'dark-product-launch', theme: `${brand.name} Dark`, title: 'Fieldnotes · beta launch', root: 'Fieldnotes beta',
    description: 'A calmer home for customer research.\n\n**Launch target:** November 18\n**First cohort:** 30 small product teams',
    branches: [
      { label: 'Customer discovery', icon: 'question', color: 'sky', children: [
        ['12 researcher interviews', 'Recurring pain: the useful quote disappears into a folder.'],
        ['Recruit 30 beta teams', 'Start with small product teams that run at least two interviews a week.', { is_starred: true }],
        ['Test the first-run flow', 'Can a new researcher reach their first insight without a walkthrough?'],
      ] },
      { label: 'Build the essentials', icon: 'idea', color: 'violet', children: [
        ['Interview import', 'Paste notes or upload a transcript. Preserve speaker names.'],
        ['Tags & saved highlights', 'Keep original quotes one click away from every summary.'],
        ['Shareable insight board', 'Read-only sharing for teammates. No account needed to review.'],
      ] },
      { label: 'Tell the story', icon: 'goal', color: 'amber', children: [
        ['Landing page & demo', 'One real workflow: interview → highlight → insight.'],
        ['Founder-led invitations', 'A short personal note to each team, with a clear feedback ask.'],
        ['Launch-day checklist', '## Launch day\n\n**Owner:** Maya · **Target:** November 18\n\n### Before invitations go out\n- [x] Check the demo workspace\n- [x] Review the welcome email\n- [ ] Test signup on mobile\n- [ ] Confirm the support rotation\n\n### What success looks like\n30 teams invited. At least 10 publish their first insight in week one.\n\n### Decision\nKeep the beta small. Review feedback every Friday before opening more places.', { is_starred: true }],
      ] },
      { label: 'Learn from the beta', icon: 'task', color: 'emerald', children: [
        ['First insight in < 10 min', 'Measure time from signup to the first saved insight.'],
        ['Friday feedback calls', 'Ask what felt slow, what felt clear, and what they tried next.'],
        ['Week-two retention', 'Look for teams returning with a second research project.'],
      ] },
    ],
    crossLink: ['Build the essentials', 'Tell the story', 'powers the demo'],
    detail: 'Launch-day checklist',
  },
  {
    slug: 'nord-community-garden', theme: 'Nord', title: 'Oak Street · community garden', root: 'Oak Street garden',
    description: 'A shared growing space for the neighbourhood.\n\n**Opening day:** April 10\n**First season:** 12 raised beds',
    branches: [
      { label: 'People & partnerships', icon: 'idea', color: 'sky', children: [
        ['Neighbourhood listening', 'Knock on the closest doors first. Ask what would make the space useful.'],
        ['Saturday volunteer crew', 'Two-hour shifts. Pair first-timers with an experienced grower.', { is_starred: true }],
        ['School growing club', 'Reserve two beds for the after-school group.'],
      ] },
      { label: 'Make the space work', icon: 'task', color: 'emerald', children: [
        ['Soil test & site survey', 'Wait for lab results before deciding where food crops will go.', { is_starred: true }],
        ['12 accessible raised beds', 'Wide paths, reachable edges, and a place to sit nearby.'],
        ['Rainwater & tool storage', 'Check tap access. Ask the library about a tool-sharing partnership.'],
      ] },
      { label: 'First growing season', icon: 'goal', color: 'amber', children: [
        ['Peas, greens & radishes', 'Start with forgiving crops that give new growers an early win.'],
        ['Shared herb patch', 'Rosemary, thyme, mint in pots, and plenty of parsley.'],
        ['Pollinator border', 'Choose native plants with staggered flowering times.'],
      ] },
      { label: 'Keep it sustainable', icon: 'question', color: 'violet', children: [
        ['$2,400 starter budget', 'Beds $1,200 · soil $700 · tools $300 · seeds $200.'],
        ['Watering rota', 'A simple weekly schedule with a backup for hot weekends.'],
        ['Monthly garden potluck', 'Share surplus, swap recipes, and plan next month together.'],
      ] },
    ],
  },
];

let server, browser;
try {
  server = await require('../server/index.js').startServer();
  browser = await chromium.launch(process.env.TURBO_BROWSER_EXECUTABLE
    ? { executablePath: process.env.TURBO_BROWSER_EXECUTABLE, headless: true }
    : { channel: 'chrome', headless: true });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  const request = async (method, url, data, token) => {
    const response = await context.request[method](url, { data, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    assert.ok(response.ok(), `${method} ${url}: ${await response.text()}`);
    return response.json();
  };
  const { token } = await request('post', '/api/auth/signup', { username: 'showcase', password: 'local-showcase-only' });
  for (const example of examples) {
    const { map } = await request('post', '/api/maps', { title: example.title, rootLabel: example.root, description: example.description }, token);
    example.map = map;
    example.nodes = new Map([[example.root, map.root_node_id]]);
    await request('put', `/api/maps/${map.id}/nodes/${map.root_node_id}`, {
      color: 'default', icon: 'goal', width: 250, height: 142,
    }, token);
    for (const [index, branch] of example.branches.entries()) {
      const side = example.detail ? 1 : index < 2 ? -1 : 1;
      const y = example.detail ? (index - 1.5) * 180 : index % 2 === 0 ? -195 : 195;
      const { node } = await request('post', `/api/maps/${map.id}/nodes`, {
        label: branch.label, parentNodeId: map.root_node_id, x: side * 310, y,
        color: branch.color, icon: branch.icon, emphasis: 'strong', width: 250,
      }, token);
      example.nodes.set(branch.label, node.id);
      for (const [childIndex, [label, description, formatting]] of branch.children.entries()) {
        const { node: child } = await request('post', `/api/maps/${map.id}/nodes`, {
          label, description, parentNodeId: node.id, x: side * 655, y: y + (childIndex - 1) * (example.detail ? 56 : 108),
          color: branch.color, width: example.detail ? 290 : 260, ...formatting,
        }, token);
        example.nodes.set(label, child.id);
      }
    }
    if (example.crossLink) {
      const [source, target, label] = example.crossLink;
      await request('post', `/api/maps/${map.id}/edges`, {
        source_node_id: example.nodes.get(source), target_node_id: example.nodes.get(target), kind: 'cross_link', label,
      }, token);
    }
  }
  const byTitle = (slug) => examples.find((example) => example.slug === slug);
  await context.addInitScript((token) => {
    localStorage.setItem('turbo_auth_token', token);
  }, token);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator('[data-node-id]').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(output, { recursive: true });
  const openExample = async (example, theme) => {
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.locator('#project-switcher').getByRole('button', { name: `Open project ${example.title}`, exact: true }).click();
    await page.locator('#project-switcher').waitFor({ state: 'detached' });
    await page.locator(`[data-node-id="${example.map.root_node_id}"], .notes-workspace`).first().waitFor();
    await page.getByRole('button', { name: 'Settings and account', exact: true }).click();
    await page.getByRole('button', { name: 'Choose a theme', exact: true }).click();
    await page.getByRole('group', { name: 'Color themes', exact: true }).getByRole('button', { name: theme, exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
  };
  for (const example of examples) {
    await openExample(example, example.theme);
    if (example.detail) {
      await page.locator(`[data-node-id="${example.nodes.get(example.detail)}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    } else {
      await page.locator(`[data-node-id="${example.map.root_node_id}"] .node-label-text`).click();
    }
    await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
    // Leave space above the floating minimap.
    await page.mouse.move(800, 170);
    await page.mouse.down();
    await page.mouse.move(800, 110, { steps: 8 });
    await page.mouse.up();
    await page.mouse.move(1590, 990);
    // Let theme/drawer transitions and the node action halo finish naturally.
    await page.waitForTimeout(2800);
    assert.equal(await page.locator('[data-node-id]').count(), example.nodes.size);
    if (example.crossLink) await page.getByRole('button', { name: `Edit cross-link label: ${example.crossLink[2]}`, exact: true }).waitFor();
    const obscured = await page.evaluate(() => {
      const overlays = [...document.querySelectorAll('.minimap-card, .detail-drawer, .canvas-bottom-hud, .top-hud-bar')]
        .map((element) => element.getBoundingClientRect());
      const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const nodes = [...document.querySelectorAll('[data-node-id]')];
      return nodes.filter((node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.left < 0 || bounds.top < 0 || bounds.right > innerWidth || bounds.bottom > innerHeight
          || overlays.some((overlay) => intersects(bounds, overlay));
      }).map((node) => node.querySelector('.node-label-text').textContent);
    });
    assert.deepEqual(obscured, [], `${example.slug}: all ideas should be visible and clear of controls`);
    const screenshot = await page.screenshot({ animations: 'disabled' });
    const filename = join(output, `${example.slug}.png`);
    await sharp(screenshot).png({ compressionLevel: 9, palette: true, colours: 256 }).toFile(filename);
    console.log(`Captured ${filename}`);
    if (example.detail) await page.getByRole('button', { name: 'Close detail view', exact: true }).click();
  }
  // Key features beyond the map itself.
  const capture = async (target, name) => {
    await page.mouse.move(1590, 990);
    await page.waitForTimeout(1200);
    const filename = join(output, `${name}.png`);
    await sharp(await target.screenshot({ animations: 'disabled' })).png({ compressionLevel: 9, palette: true, colours: 256 }).toFile(filename);
    console.log(`Captured ${filename}`);
  };

  // The project switcher: every project, and the open one's actions and key ideas.
  const launch = byTitle('dark-product-launch');
  await openExample(launch, `${brand.name} Dark`);
  await page.locator(`[data-node-id="${launch.map.root_node_id}"]`).waitFor();
  await page.getByRole('button', { name: 'Fit map to overview', exact: true }).click();
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.locator('#project-switcher').getByRole('region', { name: 'Jump to', exact: true }).waitFor();
  await capture(page, 'project-switcher');
  await page.keyboard.press('Escape');

  // An idea as a Markdown note in Live preview, with the map's branches as folders.
  const essay = byTitle('sepia-writing');
  await request('put', `/api/maps/${essay.map.id}/nodes/${essay.nodes.get(essay.note.label)}`, { description: essay.note.description }, token);
  await openExample(essay, 'Sepia');
  await page.getByRole('button', { name: 'Notes view', exact: true }).click();
  const notesList = page.getByRole('navigation', { name: 'Folders and notes' });
  for (const { label } of essay.branches.slice(0, 3)) await notesList.getByRole('button', { name: `Expand ${label}`, exact: true }).click();
  await notesList.getByRole('button', { name: essay.note.label, exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.note-title-input')?.value === 'I · Before the guests');
  // Notes with text open in Reading.
  await page.getByRole('radio', { name: 'Live preview', exact: true }).click();
  await page.locator('.cm-content').waitFor();
  await page.locator('.note-title-input').focus();
  await page.locator('.note-title-input').blur();
  await capture(page, 'notes-live-preview');
  await page.getByRole('button', { name: 'Mind map view', exact: true }).click();
  await openExample(launch, `${brand.name} Dark`);

  // Phones: the map with its touch toolbar, and the project sheet.
  const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phone.addInitScript((token) => localStorage.setItem('turbo_auth_token', token), token);
  const mobile = await phone.newPage();
  mobile.on('pageerror', (error) => errors.push(error.message));
  await mobile.goto('/');
  await mobile.locator('[data-node-id]').first().waitFor({ state: 'attached' });
  // A new device opens the first project; switch to the launch from the project sheet.
  await mobile.getByRole('button', { name: 'Projects', exact: true }).tap();
  await mobile.locator('#project-switcher').getByRole('button', { name: `Open project ${launch.title}`, exact: true }).tap();
  await mobile.locator(`[data-node-id="${launch.map.root_node_id}"]`).waitFor({ state: 'attached' });
  await mobile.locator('#project-switcher').waitFor({ state: 'detached' });
  await mobile.evaluate(() => document.fonts.ready);
  await mobile.getByRole('button', { name: 'Fit map to overview', exact: true }).tap();
  await mobile.waitForTimeout(1200);
  const phoneShots = [await mobile.screenshot({ animations: 'disabled' })];
  await mobile.getByRole('button', { name: 'Projects', exact: true }).tap();
  await mobile.locator('#project-switcher').waitFor();
  await mobile.waitForTimeout(600);
  phoneShots.push(await mobile.screenshot({ animations: 'disabled' }));
  await phone.close();
  // Two rounded phone screens side by side on a transparent background.
  const [width, height, radius, gap] = [780, 1688, 56, 64];
  const corners = Buffer.from(`<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" ry="${radius}"/></svg>`);
  const screens = await Promise.all(phoneShots.map((shot) => sharp(shot).resize(width, height)
    .composite([{ input: corners, blend: 'dest-in' }]).png().toBuffer()));
  const phones = join(output, 'mobile.png');
  await sharp({ create: { width: width * 2 + gap, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(screens.map((input, index) => ({ input, left: index * (width + gap), top: 0 })))
    .png({ compressionLevel: 9, palette: true, colours: 256 }).toFile(phones);
  console.log(`Captured ${phones}`);

  assert.deepEqual(errors, [], 'The showcase should render without browser errors');
  await context.close();
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
