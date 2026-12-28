import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { buildMapPicture, escapeXml, parseColor, pictureSvg, plainNoteLines } from '../src/utils/mapPicture.mjs';
import { fitCanvas, MAX_PAGES, pageLabel, pageLayout, sheetSvg } from '../src/utils/pageLayout.mjs';
import { createPdf } from '../src/utils/pdfWriter.mjs';
import { computeSmartRoutedEdges, getCompactNodeHeight, getNodeDimensions } from '../src/utils/edgeRouter.js';
import { getUiTypographyMetrics, DEFAULT_UI_SETTINGS } from '../src/utils/uiSettings.mjs';
import { getTheme, THEMES } from '../src/themes.mjs';
import { BORDER_STYLES, CORNERS, NODE_SHAPES } from '../shared/nodeStyle.mjs';
import { largeMapFixture } from './fixtures/largeMap.mjs';

const look = { ...getUiTypographyMetrics(DEFAULT_UI_SETTINGS), radiusScale: 1, edgeWidth: 2 };
const idea = (id, label, x, y, extra = {}) => ({ id, map_id: 'map', label, description: '', x, y, color: 'default', emphasis: 'default', icon: 'none', asset_ids: [], images: [], style: {}, groups: [], ...extra });
const link = (source, target, extra = {}) => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind: 'hierarchy', sort_order: 0, label: '', ...extra });
const picture = (nodes, edges, options = {}) => buildMapPicture({
  nodes, edges, rootId: 'root', routed: computeSmartRoutedEdges(nodes, edges), dimensions: getNodeDimensions, compactHeight: getCompactNodeHeight,
  measure: (text, { size }) => Array.from(text).length * size * 0.55, palette: getTheme('dark').tokens, look, backdrop: '#0b0d12', ...options });
// librsvg refuses anything that is not well-formed XML.
const render = async (svg) => sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
const texts = (svg) => [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(([, inner]) => inner.replace(/<[^>]*>/g, ''));

const HOSTILE = '<script>alert(1)</script> & "quotes" \'n\' ]]>';

test('a picture holds every label as escaped text, in a file other programs can read', async () => {
  const nodes = [idea('root', 'Plan', 0, 0, { is_root: 1 }), idea('a', HOSTILE, 400, -200), idea('b', 'مرحبا (خطة)!', 400, 0), idea('c', '東京の計画 🎉', 400, 200),
    idea('d', 'bell\u0007 half\ud83d pair', 800, 0, { color: 'rose', icon: 'goal', is_starred: 1, asset_ids: ['x', 'y'], task: { status: 'blocked', priority: null, due_date: '2026-03-01', assignee: null } })];
  const edges = [link('root', 'a'), link('root', 'b'), link('root', 'c'), link('b', 'd'), link('a', 'd', { id: 'cross', kind: 'cross_link', label: 'needs <this> & that' })];
  const svg = pictureSvg(picture(nodes, edges), { title: HOSTILE, background: '#0b0d12' });
  const shown = texts(svg);
  for (const label of ['Plan', escapeXml(HOSTILE), 'مرحبا (خطة)!', '東京の計画 🎉', 'bell half pair', 'needs &lt;this&gt; &amp; that', '2', 'Blocked · due 2026-03-01']) {
    assert.ok(shown.some((text) => text === label), `${label} in ${JSON.stringify(shown)}`);
  }
  assert.match(svg, /direction="rtl"[^>]*>مرحبا/);
  assert.doesNotMatch(svg, /<script|foreignObject|rgba\(|var\(|color-mix|NaN|undefined/);
  const { info } = await render(svg);
  assert.deepEqual([info.width, info.height], [Number(/width="(\d+)"/.exec(svg)[1]), Number(/height="(\d+)"/.exec(svg)[1])]);
});

test('shapes, custom colors, lines, boundaries, summaries, notes and thumbnails are drawn', async () => {
  const png = `data:image/png;base64,${(await sharp({ create: { width: 160, height: 96, channels: 3, background: '#ff0000' } }).png().toBuffer()).toString('base64')}`;
  const nodes = [idea('root', 'Plan', 0, 0, { is_root: 1, groups: [{ id: 'g', kind: 'boundary', label: 'Around <these>', color: 'sky', node_ids: ['s1', 's2'] },
    { id: 's', kind: 'summary', label: 'What it all comes down to in the end', color: 'rose', node_ids: ['s1'] }] }),
  ...NODE_SHAPES.map(({ id }, index) => idea(`s${index}`, `Shape ${id}`, 400, index * 90 - 400, { style: { shape: id, fill: '#123456', line_color: '#abcdef', line_style: 'dashed', line_width: 6 } })),
  idea('image', 'Pictured', -400, 0, { images: [{ asset_id: 'one', alt: '' }] }), idea('lost', 'Lost picture', -400, 250, { images: [{ asset_id: 'two', alt: '' }] }),
  idea('note', 'Noted', -400, -300, { description: `# Heading\n\n- [x] **done** thing\n\n${'long words '.repeat(400)}`, width: 260, height: 200 })];
  const edges = nodes.slice(1).map((node) => link('root', node.id));
  const svg = pictureSvg(picture(nodes, edges, { images: new Map([['one', png], ['two', null]]) }));
  const shown = texts(svg);
  for (const { id } of NODE_SHAPES) assert.ok(shown.includes(`Shape ${id}`));
  assert.ok(shown.includes('Around &lt;these&gt;') && shown.includes('What it all comes down to in the end'));
  assert.ok(shown.includes('Image unavailable') && svg.includes(png));
  assert.ok(shown.some((text) => /^Heading ☑ done thing long words .*…$/.test(text)), 'a tall card shows the start of its note');
  // Shapes without an inside have no fill: text only, and an underline.
  assert.equal(svg.match(/fill="#123456"/g).length, NODE_SHAPES.length - 2);
  assert.match(svg, /stroke="#abcdef" stroke-width="6" stroke-linecap="round" stroke-dasharray="18 12"/);
  await render(svg);
  // Without thumbnails on the map, there are none in the picture.
  assert.doesNotMatch(pictureSvg(picture(nodes, edges)), /<image|Image unavailable/);
});

test('every border and corner is drawn, in the chosen color', async () => {
  for (const { id: border_style } of BORDER_STYLES) {
    const nodes = [...CORNERS.map(({ id }, index) => idea(`c${index}`, id, 0, index * 90, { style: { border_style, corners: id, border_color: '#abcdef' } })),
      ...NODE_SHAPES.map(({ id: shape }, index) => idea(`s${index}`, shape, 500, index * 120, { description: 'A note', height: 110, style: { border_style, shape, border_color: '#abcdef' } }))];
    const svg = pictureSvg(picture(nodes, []));
    assert.equal(svg.includes('stroke="#abcdef"'), border_style !== 'none', border_style);
    assert.doesNotMatch(svg, /NaN|undefined|var\(/, border_style);
    await render(svg);
  }
});

test('arrows are drawn at the chosen ends, in the line\'s color, instead of the dot', async () => {
  const drawn = (line_arrows) => pictureSvg(picture([idea('root', 'Plan', 0, 0, { is_root: 1 }), idea('a', 'A', 400, 0, { style: { line_arrows, line_color: '#abcdef', line_style: 'dashed', line_width: 6 } })], [link('root', 'a')]));
  for (const [arrows, heads, dots] of [['none', 0, 1], ['idea', 1, 0], ['parent', 1, 1], ['both', 2, 0]]) {
    const svg = drawn(arrows);
    assert.equal(svg.match(/stroke="#abcdef" stroke-width="6"/g).length, 1 + heads, arrows);
    assert.equal((svg.match(/<circle/g) || []).length, dots, arrows);
    await render(svg);
  }
});

test('ideas left out below a branch are counted, and text stays readable on the chosen background', () => {
  const nodes = [idea('root', 'Plan', 0, 0, { style: { shape: 'none' } })];
  assert.ok(texts(pictureSvg(picture(nodes, [], { hiddenCounts: new Map([['root', 12]]) }))).includes('+12'));
  assert.match(pictureSvg(picture(nodes, [], { backdrop: '#ffffff' })), /fill="#101218"[^>]*>Plan/);
  assert.match(pictureSvg(picture(nodes, [])), /fill="#f1f5f9"[^>]*>Plan/);
  for (const theme of THEMES) for (const color of Object.entries(theme.tokens)) if (!color[0].startsWith('--shadow')) parseColor(color[1]);
  assert.deepEqual(parseColor('rgba(255, 0, 128, 0.5)'), { hex: '#ff0080', opacity: 0.5 });
  assert.deepEqual(plainNoteLines('> *a* [b](c) [[d|e]] `f`'), ['a b e f']);
});

test('one page fits the whole map; several pages cover it with a shared strip', () => {
  const nodes = [idea('root', 'Left', 0, 0), idea('b', 'Right', 3000, 0), idea('c', 'Below', 3000, 1500)];
  const map = picture(nodes, [link('root', 'b'), link('b', 'c')]);
  const one = pageLayout(map, { paper: 'a4' });
  assert.equal(one.orientation, 'landscape');
  assert.equal(one.pages.length, 1);
  assert.equal(pageLabel(one, 0), '');
  const [{ area }] = one.pages;
  assert.ok(area.x >= one.inset - 0.01 && area.y >= one.inset - 0.01 && area.x + area.width <= one.sheet.width - one.inset + 0.01);

  const split = pageLayout(map, { paper: 'a4', orientation: 'portrait', split: true, overlap: 10 });
  assert.ok(split.rows > 1 && split.columns > 3);
  assert.ok(split.pages.length < split.rows * split.columns, 'empty pages are left out');
  for (const { bounds } of map.items) {
    for (const [x, y] of [[bounds.minX, bounds.minY], [bounds.maxX, bounds.maxY]]) {
      assert.ok(split.pages.some(({ view }) => x >= view.minX && x <= view.maxX && y >= view.minY && y <= view.maxY));
    }
  }
  const [first, second] = split.pages.map((page) => [page, split.pages.find((other) => other.row === page.row && other.column === page.column + 1)]).find(([, next]) => next);
  assert.ok(Math.abs(first.view.maxX - second.view.minX - 10 * 96 / 25.4) < 0.01);
  assert.match(sheetSvg(map, split, 1, { background: '#ffffff' }), new RegExp(`width="210mm" height="297mm".*Page 2 of ${split.pages.length} · row`));
  // Each sheet holds only what is on it.
  assert.ok(!sheetSvg(map, split, 0, { background: '#ffffff' }).includes('>Right<'));

  assert.throws(() => pageLayout(map, { paper: 'a5', split: true, scale: 20 }), new RegExp(`more than ${MAX_PAGES} pages`));
  assert.deepEqual(fitCanvas(1000, 500, 2, 1e9), { scale: 2, width: 2000, height: 1000 });
  const limited = fitCanvas(100_000, 100, 4, 1e9);
  assert.ok(limited.width <= 16_384 && limited.scale < 1);
  assert.ok(fitCanvas(9000, 9000, 4, 64e6).width <= 8000);
});

test('a map of thousands of ideas stays quick, and a page holds only its part', () => {
  const { nodes, edges } = largeMapFixture(3000);
  const started = performance.now();
  const map = picture(nodes, edges);
  const svg = pictureSvg(map);
  assert.ok(performance.now() - started < 20_000);
  for (const index of [0, 1500, 2999]) assert.ok(svg.includes(`>${nodes[index].label}<`));
  const layout = pageLayout(map, { split: true, scale: 0.5 });
  assert.ok(sheetSvg(map, layout, 0, { background: '#ffffff' }).length < svg.length / 4);
});

// The document as a reader finds it: from the end, through the offsets.
function readPdf(bytes) {
  const text = bytes.toString('latin1');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.ok(text.startsWith('xref\n', start));
  const offsets = [...text.slice(start, text.indexOf('trailer', start)).matchAll(/^(\d{10}) 00000 n $/gm)].map(([, offset]) => Number(offset));
  const objects = offsets.map((offset, index) => {
    assert.ok(text.startsWith(`${index + 1} 0 obj\n`, offset), `object ${index + 1}`);
    const dictionary = text.slice(text.indexOf('\n', offset) + 1, text.indexOf('\n', text.indexOf('<<', offset)));
    const length = /\/Length (\d+)/.exec(dictionary)?.[1];
    const from = text.indexOf('stream\n', offset) + 7;
    if (length) assert.ok(text.startsWith('\nendstream\nendobj\n', from + Number(length)));
    return { dictionary, stream: length && bytes.subarray(from, from + Number(length)) };
  });
  return { objects, pages: objects.filter(({ dictionary }) => dictionary.includes('/Type /Page ')) };
}

test('the PDF writer makes a document whose offsets, properties and pictures a reader finds', async () => {
  const jpeg = await sharp({ create: { width: 5, height: 7, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  const pdf = createPdf({ title: 'Ünï (code) 🎉', date: new Date('2026-01-02T03:04:05Z') });
  for (let page = 0; page < 3; page++) pdf.addPage({ width: 595.276, height: 841.89, jpeg: { width: 5, height: 7, data: jpeg } });
  const { objects, pages } = readPdf(Buffer.concat(pdf.finish()));
  assert.equal(pages.length, 3);
  assert.match(pages[0].dictionary, /\/MediaBox \[0 0 595\.276 841\.89\]/);
  assert.match(objects[1].dictionary, /\/Count 3 \/Kids \[4 0 R 7 0 R 10 0 R\]/);
  assert.match(objects[2].dictionary, /<FEFF00DC006E00EF.*\(D:20260102030405Z\)/);
  const images = objects.filter(({ dictionary }) => dictionary.includes('/Subtype /Image'));
  assert.equal(images.length, 3);
  for (const image of images) assert.deepEqual(image.stream, jpeg);
});
