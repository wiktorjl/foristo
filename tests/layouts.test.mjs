import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAutoLayout, computeSmartRoutedEdges, findSmartChildPosition, getNodeDimensions } from '../src/utils/edgeRouter.js';
import { layoutCurrentView } from '../src/utils/visibleLayout.mjs';
import { findArrowNavigationTarget } from '../src/utils/spatialNavigation.mjs';
import { connectionShapes } from '../src/utils/connectionShapes.mjs';
import { groupGeometry } from '../src/utils/groupGeometry.mjs';
import { TREE_LAYOUTS } from '../src/utils/treeLayouts.mjs';
import { LAYOUT_MODES } from '../src/utils/layoutModes.mjs';
import { descendants } from '../shared/hierarchy.mjs';
import { largeMapFixture } from './fixtures/largeMap.mjs';

// A deterministic generator, so a failure reproduces.
function generator(seed) {
  let state = seed;
  const next = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
  return { next, pick: (n) => Math.floor(next() * n) };
}

// parentOf(i) is the index of an idea's parent, or null for a separate tree.
function tree(count, parentOf, spec = () => ({})) {
  const nodes = [], edges = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ id: `n${i}`, label: `Idea ${i}`, x: i * 7, y: i * 3, is_root: Number(i === 0), created_at: String(i).padStart(6, '0'), ...spec(i) });
    const parent = i ? parentOf(i) : null;
    if (parent !== null) edges.push({ id: `e${i}`, source_node_id: `n${parent}`, target_node_id: `n${i}`, kind: 'hierarchy', sort_order: i, created_at: '' });
  }
  return { nodes, edges };
}

const words = 'Quarterly planning review of the customer research interviews and follow up actions'.split(' ');
function randomTree(seed, count) {
  const { next, pick } = generator(seed);
  const bushiness = pick(4);
  return tree(count, (i) => next() < 0.03 ? null : bushiness === 0 ? i - 1 - pick(Math.min(i, 3)) : bushiness === 1 ? pick(Math.min(i, 6)) : pick(i), () => ({
    label: words.slice(0, 1 + pick(words.length)).join(' '),
    ...(next() < 0.08 ? { width: 200 + pick(700), height: 60 + pick(600) } : {}),
    ...(next() < 0.1 ? { asset_ids: ['a'], images: [{ asset_id: 'a', alt: '' }] } : {})
  }));
}

const box = (node) => {
  const { width, height } = getNodeDimensions(node);
  return { id: node.id, x: node.x, y: node.y, left: node.x - width / 2, right: node.x + width / 2, top: node.y - height / 2, bottom: node.y + height / 2 };
};
const touch = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
function overlaps(nodes) {
  const cards = nodes.map(box).sort((a, b) => a.left - b.left), found = [];
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length && cards[j].left < cards[i].right; j++) {
    if (touch(cards[i], cards[j])) found.push(`${cards[i].id}/${cards[j].id}`);
  }
  return found;
}
const boxes = (nodes) => new Map(nodes.map((node) => [node.id, box(node)]));
const shapesOf = (nodes, edges) => connectionShapes(new Map(nodes.map((node) => [node.id, node])), new Map(nodes.map((node) => [node.id, getNodeDimensions(node)])), edges);
const shuffled = (list, seed) => {
  const { next } = generator(seed);
  return list.map((item) => [next(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
};

test('structured layouts keep cards apart in trees of any shape, with cards of any size', () => {
  for (const mode of TREE_LAYOUTS) for (let seed = 1; seed <= 40; seed++) {
    const { nodes, edges } = randomTree(seed, 2 + seed * 4);
    const arranged = computeAutoLayout(nodes, edges, mode);
    assert.ok(arranged.every((node) => Number.isInteger(node.x) && Number.isInteger(node.y)), `${mode} ${seed}`);
    assert.deepEqual(overlaps(arranged), [], `${mode} ${seed}`);
    assert.deepEqual([arranged[0].x, arranged[0].y], [0, 0], 'the root stays at the origin');
  }
});

test('structured layouts depend only on the tree, not on input order, old positions or cross-links', () => {
  for (const mode of TREE_LAYOUTS) {
    const { nodes, edges } = randomTree(7, 80);
    const places = (list) => new Map(list.map((node) => [node.id, [node.x, node.y]]).sort((a, b) => a[0].localeCompare(b[0])));
    const expected = places(computeAutoLayout(nodes, edges, mode));
    const links = [{ id: 'x1', source_node_id: 'n3', target_node_id: 'n60', kind: 'cross_link', sort_order: null }];
    const moved = nodes.map((node) => ({ ...node, x: node.y * 9, y: -node.x }));
    assert.deepEqual(places(computeAutoLayout(shuffled(moved, 5), shuffled([...edges, ...links], 6), mode)), expected, mode);
  }
});

test('each layout grows in its own direction and keeps siblings in order', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { nodes, edges } = randomTree(seed, 60);
    const arrange = (mode) => boxes(computeAutoLayout(nodes, edges, mode));
    const children = new Map();
    for (const edge of edges) children.set(edge.source_node_id, [...(children.get(edge.source_node_id) || []), edge.target_node_id]);
    const pairs = [...children].flatMap(([parent, kids]) => kids.map((kid, index) => ({ parent, kid, next: kids[index + 1] })));

    const logic = arrange('logic'), chart = arrange('organization'), outline = arrange('vertical');
    for (const { parent, kid, next } of pairs) {
      assert.ok(logic.get(kid).left > logic.get(parent).right, 'logic chart: children to the right');
      assert.ok(chart.get(kid).top > chart.get(parent).bottom, 'organization chart: children below');
      assert.ok(outline.get(kid).top > outline.get(parent).bottom && outline.get(kid).left > outline.get(parent).x, 'vertical tree: children below, indented');
      if (!next) continue;
      assert.ok(logic.get(next).top > logic.get(kid).bottom);
      assert.ok(chart.get(next).left > chart.get(kid).right && Math.abs(chart.get(next).top - chart.get(kid).top) <= 1, 'a row of siblings');
      assert.ok(outline.get(next).top > outline.get(kid).bottom);
    }
    for (const [parent, kids] of children) {
      const middle = (chart.get(kids[0]).x + chart.get(kids.at(-1)).x) / 2;
      assert.ok(Math.abs(chart.get(parent).x - middle) <= 1, 'parents are centered above their children');
      // A boundary around a branch must not enclose anything else.
      for (const cards of [logic, chart, outline]) {
        const inside = new Set(descendants(edges, parent));
        const members = [...inside].map((id) => cards.get(id));
        const area = { left: Math.min(...members.map((card) => card.left)), right: Math.max(...members.map((card) => card.right)),
          top: Math.min(...members.map((card) => card.top)), bottom: Math.max(...members.map((card) => card.bottom)) };
        for (const card of cards.values()) assert.ok(inside.has(card.id) || !touch(card, area), `${card.id} lies within the branch of ${parent}`);
      }
    }

    const main = children.get('n0') || [];
    const line = arrange('timeline'), fish = arrange('fishbone');
    main.forEach((id, index) => {
      assert.equal(line.get(id).y, 0, 'timeline: main ideas on the axis');
      assert.equal(Math.sign(fish.get(id).y), index % 2 ? 1 : -1, 'fishbone: ribs alternate, the first above');
      assert.ok(Math.abs(Math.abs(fish.get(id).y) - Math.abs(fish.get(main[0]).y)) <= 1, 'ribs end at the same distance');
      const before = index ? main[index - 1] : 'n0';
      assert.ok(line.get(id).left > line.get(before).right);
      assert.ok(fish.get(id).x > fish.get(before).x);
      const kids = children.get(id) || [];
      kids.forEach((kid, order) => {
        assert.ok(index % 2 ? line.get(kid).top > line.get(id).bottom : line.get(kid).bottom < line.get(id).top, 'timeline: details alternate');
        assert.ok(index % 2 ? fish.get(kid).top > 0 && fish.get(kid).bottom < fish.get(id).top : fish.get(kid).bottom < 0 && fish.get(kid).top > fish.get(id).bottom, 'fishbone: children between the spine and the main idea');
        if (order) for (const cards of [line, fish]) assert.ok(cards.get(kid).top > cards.get(kids[order - 1]).bottom, 'children read from top to bottom');
      });
    });
  }
});

test('separate trees are arranged in the same way, below the main one', () => {
  for (const mode of TREE_LAYOUTS) {
    const { nodes, edges } = tree(400, (i) => i < 20 ? Math.floor((i - 1) / 3) : i % 4 ? i - i % 4 : null);
    const cards = boxes(computeAutoLayout(nodes, edges, mode));
    const lowest = Math.max(...nodes.slice(0, 20).map((node) => cards.get(node.id).bottom));
    const others = nodes.slice(20).map((node) => cards.get(node.id));
    assert.ok(others.every((card) => card.top > lowest), mode);
    const width = Math.max(...others.map((card) => card.right)) - Math.min(...others.map((card) => card.left));
    const height = Math.max(...others.map((card) => card.bottom)) - lowest;
    assert.ok(width < height * 4 && height < width * 4, `${mode}: ${width}x${height} is neither a line nor a column`);
  }
});

test('spacing can be widened through one options object', () => {
  const { nodes, edges } = tree(10, (i) => Math.floor((i - 1) / 3));
  const gap = (spacing) => {
    const cards = boxes(computeAutoLayout(nodes, edges, 'logic', true, spacing));
    return cards.get('n5').top - cards.get('n4').bottom;
  };
  assert.equal(gap({ sibling: 60 }) - gap(), 38);
});

test('very deep and very wide maps are arranged and connected', () => {
  const shapes = { deep: tree(12_000, (i) => i - 1), wide: tree(5_000, () => 0), 'ordinary 2,000': largeMapFixture(2_000) };
  for (const mode of TREE_LAYOUTS) for (const [name, { nodes, edges }] of Object.entries(shapes)) {
    const start = performance.now();
    const arranged = computeAutoLayout(nodes, edges, mode);
    const time = performance.now() - start;
    // Typically under 60 ms; the limit only catches quadratic work.
    assert.ok(time < 2_000, `${mode} ${name} took ${Math.round(time)} ms`);
    assert.deepEqual(overlaps(arranged).slice(0, 3), [], `${mode} ${name}`);
    assert.equal(computeSmartRoutedEdges(arranged, edges).edgePaths.length, edges.length);
  }
});

const sample = () => tree(26, (i) => i <= 6 ? 0 : i <= 20 ? 1 + i % 5 : 7 + i % 2, (i) => i % 4 ? {} : { label: 'A label that is long enough to wrap onto a second line' });
const expectedShapes = { logic: ['right'], organization: ['down'], vertical: ['list-down'], fishbone: ['rib-up', 'rib-down', 'twig', 'right'], timeline: ['axis', 'list-up', 'list-down'] };

test('connections are recognized from the arrangement and attach to facing sides', () => {
  for (const mode of TREE_LAYOUTS) {
    const { nodes, edges } = sample();
    const arranged = computeAutoLayout(nodes, edges, mode);
    const shapes = shapesOf(arranged, edges);
    const only = new Set(edges.filter((edge) => edges.some((other) => other !== edge && other.source_node_id === edge.source_node_id)).map((edge) => shapes.get(edge.id)));
    assert.deepEqual([...only].sort(), [...expectedShapes[mode]].sort(), mode);
    const cards = boxes(arranged);
    for (const routingStyle of ['bundled', 'metro', 'organic']) {
      const routed = computeSmartRoutedEdges(arranged, edges, { routingStyle });
      for (const edge of routed.edgePaths) {
        assert.ok(!/NaN|Infinity/.test(edge.path));
        const target = cards.get(edge.target_node_id);
        const side = edge.pEnd.y === target.top ? 'top' : edge.pEnd.y === target.bottom ? 'bottom' : edge.pEnd.x === target.left ? 'left' : 'right';
        const shape = shapes.get(edge.id);
        assert.equal(side, { down: 'top', 'rib-down': 'top', 'rib-up': 'bottom' }[shape] || 'left', `${mode} ${routingStyle} ${edge.id}`);
        // Every line stays in the free space between the cards.
        const [x1, x2] = [Math.min(edge.pStart.x, edge.pEnd.x), Math.max(edge.pStart.x, edge.pEnd.x)];
        assert.ok(edge.bounds.minX >= x1 - 30 && edge.bounds.maxX <= x2 + 30, `${mode} ${routingStyle} ${edge.id} swings out`);
      }
    }
  }
});

test('a fishbone with a single main idea has its rib as well', () => {
  const { nodes, edges } = tree(8, (i) => i === 1 ? 0 : i < 6 ? 1 : 2);
  const shapes = (mode) => { const map = shapesOf(computeAutoLayout(nodes, edges, mode), edges); return ['e1', 'e2', 'e5', 'e6'].map((id) => map.get(id)); };
  assert.deepEqual(shapes('fishbone'), ['rib-up', 'twig', 'twig', 'right']);
  assert.deepEqual(shapes('vertical'), Array(4).fill('list-down'));
  for (const mode of ['bilateral', 'radial', 'logic', 'organization', 'timeline']) assert.ok(!shapes(mode).includes('twig'), mode);
});

test('lines follow the arrangement after one card is renamed or moved away', () => {
  for (const mode of TREE_LAYOUTS) {
    const { nodes, edges } = sample();
    const arranged = computeAutoLayout(nodes, edges, mode);
    const before = shapesOf(arranged, edges);
    const renamed = arranged.map((node) => node.id === 'n3' ? { ...node, label: 'A longer name for the same idea' } : node);
    assert.deepEqual(shapesOf(renamed, edges), before, `${mode}: renaming`);
    const moved = arranged.map((node) => node.id === 'n3' ? { ...node, x: node.x - 900, y: node.y + 2600 } : node);
    const after = shapesOf(moved, edges);
    for (const id of ['e1', 'e2', 'e4', 'e5', 'e6']) assert.equal(after.get(id), before.get(id), `${mode}: ${id} after moving a sibling`);
  }
});

test('routing a drag incrementally in a structured layout equals routing everything', () => {
  for (const mode of TREE_LAYOUTS) for (const routingStyle of ['bundled', 'metro']) {
    const { next, pick } = generator(3);
    let { nodes, edges } = sample();
    nodes = computeAutoLayout(nodes, edges, mode);
    const cache = {};
    for (let frame = 0; frame < 30; frame++) {
      const index = pick(nodes.length);
      nodes = nodes.map((node, i) => i !== index ? node : frame % 3 ? { ...node, x: node.x + (next() - 0.5) * 200, y: node.y + (next() - 0.5) * 120 } : { ...node, label: `${node.label} more` });
      if (frame === 20) edges = edges.filter((edge) => edge.id !== 'e2');
      assert.deepEqual(computeSmartRoutedEdges(nodes, edges, { routingStyle, cache }), computeSmartRoutedEdges(nodes, edges, { routingStyle }), `${mode} frame ${frame}`);
    }
  }
});

test('a new child joins the arrangement of its family without covering a card', () => {
  for (const mode of TREE_LAYOUTS) {
    const { nodes, edges } = sample();
    const arranged = computeAutoLayout(nodes, edges, mode);
    const shapes = shapesOf(arranged, edges);
    for (const parent of arranged) {
      const position = findSmartChildPosition(parent, arranged, edges);
      const child = { id: 'new', label: 'New Idea', ...position };
      assert.deepEqual(overlaps([...arranged, child]), [], `${mode}: child of ${parent.id}`);
      const siblings = edges.filter((edge) => edge.source_node_id === parent.id);
      if (siblings.length < 2) continue;
      const card = box(child), from = box(parent);
      const shape = shapes.get(siblings[0].id);
      if (shape === 'down') assert.ok(card.top > from.bottom && siblings.every((edge) => card.left > box(arranged.find((node) => node.id === edge.target_node_id)).right), `${mode}: ${parent.id}`);
      if (shape === 'list-down') assert.ok(card.top > from.bottom && card.left > from.x, `${mode}: ${parent.id}`);
      if (shape === 'list-up') assert.ok(card.bottom < from.top && card.left > from.x, `${mode}: ${parent.id}`);
      if (shape === 'axis') assert.equal(child.y, parent.y);
      if (shape === 'right') assert.ok(card.left > from.right, `${mode}: ${parent.id}`);
    }
    // The main idea after the last one takes the next place on the axis, rib, row or list.
    const joined = [...arranged, { id: 'new', label: 'New Idea', ...findSmartChildPosition(arranged[0], arranged, edges) }];
    const link = { id: 'link', source_node_id: 'n0', target_node_id: 'new', kind: 'hierarchy', sort_order: 99 };
    assert.ok(expectedShapes[mode].includes(shapesOf(joined, [...edges, link]).get('link')), mode);
  }
});

test('the first child of an idea in a top-down layout goes below it', () => {
  const { nodes, edges } = sample();
  for (const mode of ['organization', 'vertical', 'timeline']) {
    const arranged = computeAutoLayout(nodes, edges, mode);
    const parent = arranged.find((node) => node.id === 'n6');
    const position = findSmartChildPosition(parent, arranged, edges);
    assert.ok(position.y > parent.y, mode);
    assert.ok(Math.abs(position.x - parent.x) < 400, mode);
  }
});

test('arranging one branch keeps its first idea and the other branches in place', () => {
  const { nodes, edges } = sample();
  const branch = new Set(descendants(edges, 'n2'));
  for (const mode of TREE_LAYOUTS) {
    const arranged = layoutCurrentView(nodes, edges, branch, mode, 'n2');
    arranged.forEach((node, index) => {
      if (node.id === 'n2' || !branch.has(node.id)) assert.deepEqual(node, nodes[index]);
    });
    assert.deepEqual(overlaps(arranged.filter((node) => branch.has(node.id))), []);
  }
});

test('arrow keys walk rows, timelines and ribs sideways and reach the level below', () => {
  const { nodes, edges } = tree(9, (i) => i <= 3 ? 0 : 1 + (i - 4) % 3);
  const go = (arranged, from, direction) => findArrowNavigationTarget(arranged, edges, arranged.find((node) => node.id === from), direction)?.id;
  const chart = computeAutoLayout(nodes, edges, 'organization');
  assert.equal(go(chart, 'n1', 'ArrowRight'), 'n2');
  assert.equal(go(chart, 'n3', 'ArrowLeft'), 'n2');
  assert.equal(go(chart, 'n3', 'ArrowUp'), 'n0');
  assert.equal(go(chart, 'n3', 'ArrowDown'), 'n6');
  const line = computeAutoLayout(nodes, edges, 'timeline');
  assert.equal(go(line, 'n0', 'ArrowRight'), 'n1');
  assert.equal(go(line, 'n1', 'ArrowRight'), 'n2');
  assert.equal(go(line, 'n1', 'ArrowLeft'), 'n0');
  assert.equal(go(line, 'n2', 'ArrowDown'), 'n5');
  const list = computeAutoLayout(nodes, edges, 'vertical');
  assert.equal(go(list, 'n1', 'ArrowDown'), 'n2');
  assert.equal(go(list, 'n1', 'ArrowRight'), 'n4');
  assert.equal(go(list, 'n4', 'ArrowLeft'), 'n1');
});

test('every offered layout has a name, a message and a picture', () => {
  assert.deepEqual(LAYOUT_MODES.map((mode) => mode.id), ['bilateral', 'radial', ...TREE_LAYOUTS]);
  for (const mode of LAYOUT_MODES) assert.ok(mode.label && mode.applied && mode.icon);
});

test('structured layouts leave room for boundaries and summaries of neighboring ideas, in trees of any shape', () => {
  for (const mode of TREE_LAYOUTS) for (let seed = 1; seed <= 25; seed++) {
    const { nodes, edges } = randomTree(seed, 45);
    const { pick } = generator(seed + 100);
    const children = new Map();
    for (const edge of edges) children.set(edge.source_node_id, [...children.get(edge.source_node_id) || [], edge.target_node_id]);
    const families = [...children].filter(([, kids]) => kids.length > 1);
    for (let i = 0; i < 4; i++) {
      const [owner, kids] = families[pick(families.length)];
      const from = pick(kids.length);
      const node = nodes.find((item) => item.id === owner);
      node.groups = [...node.groups || [], { id: `g${i}`, kind: i % 2 ? 'summary' : 'boundary', label: i ? 'What these ideas have in common' : '', color: 'default', node_ids: kids.slice(from, from + 1 + pick(3)) }];
    }
    const arranged = computeAutoLayout(nodes, edges, mode);
    assert.deepEqual(overlaps(arranged), [], `${mode} ${seed}`);
    for (const group of groupGeometry(arranged, edges, (node) => getNodeDimensions(node))) {
      const area = { left: group.bounds.minX, right: group.bounds.maxX, top: group.bounds.minY, bottom: group.bounds.maxY };
      const inside = arranged.filter((node) => !group.memberIds.includes(node.id) && touch(area, box(node)));
      assert.deepEqual(inside.map((node) => node.id), [], `${mode} ${seed} ${group.group.kind} ${group.group.id} of ${group.group.node_ids}`);
    }
  }
});

test('a list below a tall neighbor is still a list', () => {
  const { nodes, edges } = tree(5, (i) => i <= 2 ? 0 : 1, (i) => i === 2 ? { width: 300, height: 700, description: 'Long' } : {});
  const arranged = computeAutoLayout(nodes, edges, 'timeline');
  assert.equal(shapesOf(arranged, edges).get('e3'), 'list-up');
});
