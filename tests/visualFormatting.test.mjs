import assert from 'node:assert/strict';
import test from 'node:test';
import { BORDER_STYLES, CORNERS, NODE_SHAPES, NODE_STYLE_DEFAULTS, nodeStyle } from '../shared/nodeStyle.mjs';
import { THEMES } from '../src/themes.mjs';
import { computeSmartRoutedEdges, getCompactNodeHeight, getNodeDimensions, getPortPoint } from '../src/utils/edgeRouter.js';
import { cardStyling, contrastRatio, copiedFormat, formatPatch, ideaAppearance, parseHexColor, readableTextColor, RESET_FORMAT } from '../src/utils/ideaAppearance.mjs';
import { arrowHead } from '../src/utils/lineArrows.mjs';
import { borderStrokes } from '../src/utils/nodeBorders.mjs';
import { nodeShapePath } from '../src/utils/nodeShapes.mjs';
import { createRoutingSelector } from '../src/utils/routingInputs.js';
import { createWorkspaceCommands } from '../src/utils/workspaceCommands.mjs';

const idea = (style, extra = {}) => ({ id: 'a', label: 'An idea', x: 0, y: 0, color: 'default', emphasis: 'default', icon: 'none', style, ...extra });
const LONG = 'A label long enough to wrap over several lines inside whatever outline it is given';

test('text on any fill is readable, and hex codes are read as people type them', () => {
  for (let index = 0; index < 4096; index += 7) {
    const fill = `#${[...index.toString(16).padStart(3, '0')].map((digit) => digit + digit).join('')}`;
    assert.ok(contrastRatio(readableTextColor(fill), fill) >= 4.5, fill);
  }
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(parseHexColor(' ABC '), '#aabbcc');
  assert.equal(parseHexColor('#1E293b'), '#1e293b');
  for (const text of ['', 'red', '#12', '#12345', '#1234567', 'url(x)']) assert.equal(parseHexColor(text), null);
});

test('every theme gives concrete colors, and a chosen fill gets readable text in all of them', () => {
  for (const { id, tokens } of THEMES) {
    for (const color of ['default', 'amber', 'indigo']) {
      const plain = ideaAppearance(idea({}, { color }), tokens);
      for (const hex of [plain.fill, plain.text, plain.border.color, plain.line.color]) assert.match(hex, /^#[0-9a-f]{6}$/i, `${id} ${color}`);
      assert.equal(plain.border.stripe, color === 'default' ? 0 : 4.5);
    }
    for (const fill of ['#fef3c7', '#1e293b', '#f59e0b']) {
      const look = ideaAppearance(idea({ fill }), tokens);
      assert.equal(look.background, fill);
      assert.ok(contrastRatio(look.text, fill) >= 4.5, `${id} ${fill}`);
    }
    // Without an area the text sits on the canvas, where a fill must not decide its color.
    const open = ideaAppearance(idea({ shape: 'underline', fill: '#ffffff' }), tokens);
    assert.deepEqual([open.fill, open.background, open.text], [null, tokens['--bg-canvas'], tokens['--text-primary']]);
  }
  const { tokens } = THEMES[0];
  assert.equal(ideaAppearance(idea({ border_style: 'none' }), tokens).border, null);
  assert.deepEqual(ideaAppearance(idea({ line_color: '#112233', line_style: 'dotted', line_width: 5 }), tokens).line, { color: '#112233', style: 'dotted', width: 5, arrows: 'none' });
});

test('a card without a look of its own gets no styling, whatever its line looks like', () => {
  for (const style of [undefined, {}, { line_color: '#112233', line_width: 3 }]) {
    const node = idea(style);
    assert.equal(cardStyling(node, getNodeDimensions(node)), null);
    assert.deepEqual(getNodeDimensions(node), getNodeDimensions(idea(undefined)));
  }
  const node = idea({ fill: '#fef3c7' });
  assert.match(cardStyling(node, getNodeDimensions(node)).className, /custom-fill custom-text/);
});

test('contents stay inside every shape, for short, long and resized cards', () => {
  const plain = Object.fromEntries(['An idea', LONG].map((label) => [label, getNodeDimensions(idea({}, { label }))]));
  for (const { id: shape } of NODE_SHAPES) {
    for (const label of ['An idea', LONG]) for (const size of [{}, { width: 400 }, { width: 340, height: 300 }, { height: 260 }]) {
      const node = idea({ shape }, { label, ...size });
      const { width, height, insetX = 0, insetY = 0 } = getNodeDimensions(node);
      const name = `${shape} ${label.length} ${JSON.stringify(size)}`;
      assert.ok(width >= (size.width || 0) && height >= (size.height || 0), name);
      assert.ok(width >= plain[label].width, name);
      assert.ok(getCompactNodeHeight(node) <= height, name);
      const innerWidth = width - 2 * insetX, innerHeight = height - 2 * insetY;
      assert.ok(innerWidth > 100 && innerHeight >= 40, name);
      // The first and last line may be shorter than the full width, as those of a
      // centered paragraph are; the middle of the contents must fit exactly.
      const x = innerWidth / 2 - 12, y = Math.max(0, innerHeight / 2 - 24);
      if (shape === 'diamond') assert.ok(x / (width / 2) + y / (height / 2) <= 1.001, name);
      if (shape === 'ellipse') assert.ok((x / (width / 2)) ** 2 + (y / (height / 2)) ** 2 <= 1.001, name);
      if (shape === 'hexagon') assert.ok(insetX >= Math.min(height / 2, width * 0.18, 26) - 1, name);
    }
  }
  // The row of buttons below an image reaches the lower corners of the contents.
  const image = getNodeDimensions(idea({ shape: 'diamond' }, { asset_ids: ['file'], images: [{ asset_id: 'file' }] }));
  assert.ok((image.width / 2 - image.insetX - 10) / (image.width / 2) + (image.height / 2 - image.insetY - 10) / (image.height / 2) < 1);
  // Borders are drawn inside the box, so a thicker one needs more room.
  const thin = getNodeDimensions(idea({ border_width: 1 }, { label: 'Twenty letters here' })), thick = getNodeDimensions(idea({ border_width: 3 }, { label: 'Twenty letters here' }));
  assert.equal(thick.height - thin.height, 4);
  assert.ok(thick.width - thin.width >= 4);
});

test('every border is drawn on every shape, the same each time, and stays by its card', () => {
  const width = 180, height = 90, side = 4;
  for (const { id: shape } of NODE_SHAPES) for (const { id: corners } of CORNERS) for (const { id: style } of BORDER_STYLES) {
    const name = `${shape} ${corners} ${style}`;
    const outline = nodeShapePath(shape, width - side, height - side, { x: side / 2, y: side / 2, corners });
    const draw = (seed) => borderStrokes({ outline, shape, corners, style, width, height, side, seed, ruling: { gap: 18, middle: 36, top: 12, margin: 40 } });
    const strokes = draw(5);
    assert.equal(strokes.length > 0, style !== 'none' && shape !== 'none', name);
    assert.deepEqual(draw(5), strokes, name);
    if (['sketch', 'crayon'].includes(style) && strokes.length) assert.notDeepEqual(draw(6), strokes, name);
    for (const { d, width: line } of strokes) {
      assert.ok(line > 0, name);
      assert.doesNotMatch(d, /NaN|undefined|Infinity/, name);
      if (d.includes('A')) continue;
      const numbers = d.match(/-?\d+(\.\d+)?/g).map(Number);
      numbers.forEach((value, index) => assert.ok(value >= -5 && value <= (index % 2 ? height : width) + 5, `${name}: ${value}`));
    }
  }
});

test('the lines of a notepad page run between the lines of its label', () => {
  for (const label of ['An idea', LONG]) for (const size of [{}, { height: 200 }]) {
    const node = idea({ border_style: 'notepad' }, { label, ...size });
    const { height, ruling } = getNodeDimensions(node);
    const lines = (height - 2 * ruling.middle) / ruling.gap;
    assert.ok(Math.abs(lines - Math.round(lines)) < 0.05 && Math.round(lines) >= 1, `${label.length} ${lines}`);
  }
  assert.equal(getNodeDimensions(idea({ border_style: 'crayon' })).ruling, undefined);
});

test('a chosen fill or border turns an idea that cannot show it into a card, and nothing else does', () => {
  const after = (shape, style) => formatPatch(idea({ shape }), { style }).style.shape;
  for (const style of [{ fill: '#10b981' }, { border_color: '#10b981' }, { border_width: 3 }, { border_style: 'default' }, { border_style: 'crayon' }]) assert.equal(after('none', style), undefined);
  for (const style of [{ fill: '' }, { border_style: 'none' }, { text_color: '#10b981' }, { line_width: 3 }]) assert.equal(after('none', style), 'none');
  assert.deepEqual([after('underline', { fill: '#10b981' }), after('underline', { border_width: 3 }), after('diamond', { fill: '#10b981' })], [undefined, 'underline', 'diamond']);
  // A pasted style brings its own shape.
  assert.equal(formatPatch(idea({}), copiedFormat(idea({ shape: 'none', fill: '#10b981' }))).style.shape, 'none');
});

test('arrows point out of a line at the chosen ends, in every routing style and layout', () => {
  const route = 'M 0.0 0.0 C 50.0 0.0, 50.0 100.0, 100.0 100.0';
  const [[, startX], [, endX]] = [['start'], ['end']].map(([end]) => arrowHead(route, end, { width: 2 }).match(/L (-?[\d.]+)/));
  assert.ok(Number(startX) < 3 && Number(endX) > 97);
  assert.ok(Number(arrowHead(route, 'start', { width: 2, gap: 34 }).match(/L (-?[\d.]+)/)[1]) > 20);
  // A short line keeps its arrow on it.
  assert.doesNotMatch(arrowHead('M 0 0 L 5 0', 'start', { width: 12, gap: 50 }), /NaN/);
  assert.equal(arrowHead('M 0 0 L 0 0', 'end', { width: 2 }), '');
  assert.throws(() => nodeStyle({ line_arrows: 'left' }), { status: 400 });
  assert.deepEqual(nodeStyle({ line_arrows: 'none' }), {});

  const edges = ['a', 'b', 'c'].map((id, index) => ({ id: `r-${id}`, source_node_id: 'r', target_node_id: id, kind: 'hierarchy', sort_order: index }));
  const cross = { id: 'x', source_node_id: 'a', target_node_id: 'b', kind: 'cross_link' };
  const places = { tree: (index) => ({ x: 500, y: index * 90 - 90 }), list: (index) => ({ x: 130, y: 90 + index * 70 }), left: (index) => ({ x: -500, y: index * 90 - 90 }) };
  for (const [place, at] of Object.entries(places)) for (const routingStyle of ['bundled', 'organic', 'metro']) {
    const nodes = [idea({}, { id: 'r', is_root: 1 }), ...['a', 'b', 'c'].map((id, index) => idea({ line_arrows: ['idea', 'both', 'none'][index] }, { id, ...at(index) }))];
    const { edgePaths, trunks } = computeSmartRoutedEdges(nodes, [...edges, cross], { routingStyle });
    const name = `${place} ${routingStyle}`, arrows = (id) => edgePaths.find((path) => path.id === id).arrows;
    assert.deepEqual([arrows('r-a')?.end, arrows('r-b')?.end, Boolean(arrows('r-c')?.end), arrows('x')?.end], [true, true, false, true], name);
    assert.equal(arrows('x').start, false, 'a cross-link points one way');
    // Exactly one arrow at the parent: on the stem, or on the line that reaches it.
    assert.equal([...edgePaths, ...trunks].filter((part) => part.arrows?.start).length, 1, name);
    // The collapse button is on the right of the parent.
    assert.equal([...edgePaths, ...trunks].find((part) => part.arrows?.start).arrows.beside, place === 'tree', name);
    // Arrows do not take a common look from a stem, and changing them reroutes.
    const cache = {};
    computeSmartRoutedEdges(nodes, edges, { cache, routingStyle });
    const next = nodes.map((node) => node.id === 'c' ? { ...node, style: { line_arrows: 'parent' } } : node);
    assert.deepEqual(computeSmartRoutedEdges(next, edges, { cache, routingStyle }), computeSmartRoutedEdges(next, edges, { routingStyle }), name);
  }
});

test('corners are checked, leave the accent stripe out, and are drawn only where CSS cannot', () => {
  assert.deepEqual(nodeStyle({ corners: 'cut', border_style: 'crayon' }), { border_style: 'crayon', corners: 'cut' });
  assert.throws(() => nodeStyle({ corners: 'torn' }), { status: 400 });
  const styled = (style) => { const node = idea(style, { color: 'sky' }); return cardStyling(node, getNodeDimensions(node)); };
  assert.deepEqual(['small', 'large', 'cut', 'scooped'].map((corners) => styled({ corners }).drawn), [false, false, true, true]);
  assert.match(styled({ corners: 'large' }).className, /corners-large uniform-border/);
  // They belong to the rounded shape alone.
  assert.equal(styled({ shape: 'pill', corners: 'cut' }).drawn, false);
  for (const border of ['sketch', 'crayon', 'notepad']) assert.equal(styled({ border_style: border }).variables['--node-border-style'], 'solid');
  const node = idea({ corners: 'cut' }), dim = getNodeDimensions(node);
  assert.equal(getPortPoint(node, dim, 'E', 0).x, dim.width / 2);
  assert.equal(getPortPoint(node, dim, 'E', dim.height / 2).x, dim.width / 2 - 10);
});

test('connections meet the outline of a shape, not its box', () => {
  const at = (shape, side, offset) => {
    const node = idea({ shape });
    const dim = getNodeDimensions(node);
    return { ...getPortPoint(node, dim, side, offset), hw: dim.width / 2, hh: dim.height / 2 };
  };
  for (const { id } of NODE_SHAPES.filter(({ id }) => !['parallelogram', 'underline', 'none'].includes(id))) {
    const { x, hw } = at(id, 'E', 0);
    assert.equal(x, hw, id);
  }
  const ellipse = at('ellipse', 'E', 10);
  assert.ok(Math.abs((ellipse.x / ellipse.hw) ** 2 + (ellipse.y / ellipse.hh) ** 2 - 1) < 1e-9);
  const diamond = at('diamond', 'N', 20);
  assert.ok(Math.abs(Math.abs(diamond.x) / diamond.hw + Math.abs(diamond.y) / diamond.hh - 1) < 1e-9);
  const line = at('underline', 'W', 0);
  assert.deepEqual([line.x, line.y], [-line.hw, line.hh - 0.75]);
});

test('lines carry their look in every routing style; changing it, or a shape, reroutes, and a fill does not', () => {
  const edges = ['a', 'b', 'c'].map((id, index) => ({ id: `r-${id}`, source_node_id: 'r', target_node_id: id, kind: 'hierarchy', sort_order: index }));
  const nodes = [idea({}, { id: 'r', is_root: 1 }), ...['a', 'b', 'c'].map((id, index) => idea({ line_color: '#f43f5e', line_width: 4 }, { id, x: 500, y: index * 90 - 90 }))];
  for (const routingStyle of ['bundled', 'organic', 'metro']) {
    const { edgePaths, trunks } = computeSmartRoutedEdges(nodes, edges, { routingStyle });
    assert.equal(edgePaths.length, 3, routingStyle);
    for (const item of [...edgePaths, ...trunks]) assert.deepEqual(item.line, { color: '#f43f5e', style: 'default', width: 4 }, routingStyle);
  }
  // A shared stem is styled only when all its branches agree, and a cross-link never is.
  const differing = nodes.map((node) => node.id === 'c' ? { ...node, style: { line_color: '#0ea5e9' } } : node);
  const cross = { id: 'x', source_node_id: 'a', target_node_id: 'c', kind: 'cross_link' };
  const mixed = computeSmartRoutedEdges(differing, [...edges, cross], {});
  assert.ok(mixed.trunks.some((trunk) => !trunk.line));
  assert.equal(mixed.edgePaths.find((path) => path.id === 'x').line, undefined);

  const cache = {};
  computeSmartRoutedEdges(nodes, edges, { cache });
  for (const style of [{ line_color: '#0ea5e9' }, { shape: 'diamond' }, { shape: 'ellipse', line_style: 'dashed' }, {}]) {
    const next = nodes.map((node) => node.id === 'b' ? { ...node, style } : node);
    const incremental = computeSmartRoutedEdges(next, edges, { cache });
    const full = computeSmartRoutedEdges(next, edges, {});
    for (const part of ['edgePaths', 'trunks', 'junctions']) assert.deepEqual(incremental[part], full[part]);
  }

  const select = createRoutingSelector();
  const before = select(nodes, edges);
  const restyle = (style) => nodes.map((node) => node.id === 'b' ? { ...node, style: { ...node.style, ...style } } : node);
  assert.equal(select(restyle({ fill: '#ffffff' }), edges), before);
  assert.notEqual(select(restyle({ shape: 'ellipse' }), edges), before);
});

test('a format change keeps the rest of the style; copying takes the look but not the icon', () => {
  const node = idea({ shape: 'pill', fill: '#112233' }, { color: 'amber', emphasis: 'strong', icon: 'task' });
  assert.deepEqual(formatPatch(node, { style: { shape: 'diamond' } }), { style: { shape: 'diamond', fill: '#112233' } });
  assert.deepEqual(formatPatch(node, { icon: 'goal' }), { icon: 'goal' });
  const copied = copiedFormat(node);
  assert.equal('icon' in copied, false);
  // Pasting replaces what the target had, including what the source leaves at its default.
  assert.deepEqual(formatPatch(idea({ border_width: 5, line_color: '#ffffff' }), copied), { color: 'amber', emphasis: 'strong', style: { shape: 'pill', fill: '#112233' } });
  assert.deepEqual(formatPatch(node, RESET_FORMAT), { color: 'default', emphasis: 'default', icon: 'none', style: {} });
  assert.deepEqual(copiedFormat({}).style, { ...NODE_STYLE_DEFAULTS });
});

test('style shortcuts go by the place of the key and leave plain copy and collapse alone', () => {
  const calls = [];
  const run = (name) => () => calls.push(name);
  const commands = createWorkspaceCommands({ hasSelection: () => true, hasDetails: () => false, copyStyle: run('copy'), pasteStyle: run('paste'), collapse: run('collapse'), undo: run('undo'), redo: run('redo') });
  const press = (key, code, modifiers) => commands.dispatch('canvas', { key, code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {}, ...modifiers });
  assert.ok(press('ç', 'KeyC', { metaKey: true, altKey: true }));
  assert.ok(press('v', 'KeyV', { ctrlKey: true, altKey: true }));
  press('c', 'KeyC', { ctrlKey: true });
  press('ç', 'KeyC', { altKey: true });
  press('c', 'KeyC');
  press('z', 'KeyZ', { ctrlKey: true });
  assert.deepEqual(calls, ['copy', 'paste', 'collapse', 'undo']);
});
