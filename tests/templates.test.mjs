import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILT_IN_TEMPLATES } from '../shared/builtInTemplates.mjs';
import { withoutAssetLinks } from '../shared/assetLinks.mjs';
import { validateHierarchy } from '../shared/hierarchy.mjs';
import { ideaDefaults, normalizeIdeaFields } from '../shared/ideaFields.mjs';
import { hasTaskProgress, templateContent, templateFileCount, templateGraph, templateOutline, templateText } from '../shared/templates.mjs';
import { getNodeDimensions } from '../src/utils/edgeRouter.js';
import { outlineGraph, templateBranches, templateProject } from '../src/utils/templateGraphs.mjs';

function assertNoOverlap(nodes, message) {
  const cards = nodes.map((node) => ({ node, ...getNodeDimensions(node) }));
  cards.forEach((a, index) => {
    for (const b of cards.slice(index + 1)) {
      const apart = Math.abs(a.node.x - b.node.x) >= (a.width + b.width) / 2 || Math.abs(a.node.y - b.node.y) >= (a.height + b.height) / 2;
      assert.ok(apart, `${message}: “${a.node.label}” overlaps “${b.node.label}”`);
    }
  });
}
const uniqueIds = (rows) => assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
const idea = (id, fields = {}) => ({ ...ideaDefaults(), id, label: id, x: 0, y: 0, ...fields });
const below = (source, target, order = 0) => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind: 'hierarchy', sort_order: order, label: '' });

test('every built-in template is a valid map of its own', () => {
  uniqueIds(BUILT_IN_TEMPLATES);
  assert.ok(BUILT_IN_TEMPLATES.length >= 8);
  const known = new Set(Object.keys(ideaDefaults()));
  const check = (item, path) => {
    const { children = [], ...fields } = item;
    for (const name of Object.keys(fields)) assert.ok(known.has(name), `${path}: unknown field ${name}`);
    assert.ok(item.label && item.label.length <= 60, `${path} needs a short label`);
    normalizeIdeaFields(fields, ideaDefaults());
    children.forEach((child) => check(child, `${path} / ${child.label}`));
  };
  for (const { name, description, group, outline } of BUILT_IN_TEMPLATES) {
    templateText(name, description);
    assert.ok(description && group);
    check(outline, name);
  }
});

test('projects and branches made from built-in templates have fresh ids and no overlapping cards', () => {
  for (const { name, outline } of BUILT_IN_TEMPLATES) {
    const graph = outlineGraph(outline);
    const first = templateProject(graph, 'My project'), second = templateProject(graph, 'My project');
    uniqueIds([...first.nodes, ...second.nodes]);
    uniqueIds([...first.edges, ...second.edges]);
    validateHierarchy(first.nodes, first.edges, first.rootNodeId);
    const root = first.nodes.find((node) => node.id === first.rootNodeId);
    assert.deepEqual([root.label, root.is_root, first.nodes.filter((node) => node.is_root).length], ['My project', 1, 1]);
    assert.equal(first.edges.length, first.nodes.length - 1);
    assertNoOverlap(first.nodes, name);

    const inserted = templateBranches(graph, { mapId: first.id, parentId: first.rootNodeId, nodes: first.nodes, edges: first.edges });
    assert.equal(inserted.rootIds.length, 1);
    assert.equal(inserted.nodes.some((node) => node.is_root), false);
    uniqueIds([...first.nodes, ...inserted.nodes]);
    validateHierarchy([...first.nodes, ...inserted.nodes], [...first.edges, ...inserted.edges], first.rootNodeId);
    assertNoOverlap([...first.nodes, ...inserted.nodes], `${name} inserted`);
  }
});

test('a template keeps content, links and groups, and leaves out files', () => {
  const asset = `asset_${'a'.repeat(32)}`, other = `asset_${'b'.repeat(32)}`;
  const nodes = [
    idea('root', { x: 500, y: 100, style: { shape: 'pill' }, groups: [{ id: 'g', kind: 'boundary', label: 'Pair', color: 'sky', node_ids: ['a', 'gone'] },
      { id: 'h', kind: 'summary', label: '', color: 'default', node_ids: ['gone'] }] }),
    idea('a', { x: 800, y: 60, asset_ids: [asset], images: [{ asset_id: asset, alt: 'x' }], attachment_labels: { [asset]: 'x' },
      description: `See ![A plan|300](turbo-asset://${other}) and [the file](turbo-asset://${asset}).` }),
    idea('b', { x: 800, y: 160, task: { status: 'done', priority: 'high', due_date: '2026-01-02', assignee: 'Sam' } })
  ];
  const edges = [below('root', 'a'), below('root', 'b', 1), { id: 'link', source_node_id: 'a', target_node_id: 'b', kind: 'cross_link', sort_order: null, label: 'needs' }];
  const source = { nodes, edges, rootIds: ['root'] };
  assert.equal(templateFileCount(nodes), 2);
  assert.equal(hasTaskProgress(nodes), true);
  const stored = JSON.parse(JSON.stringify(templateContent(source)));
  assert.equal(JSON.stringify(stored).includes('asset'), false);
  assert.equal('icon' in stored.nodes[0], false, 'defaults are not stored');
  const graph = templateGraph(stored);
  const [root, a, b] = graph.nodes;
  assert.deepEqual([root.x, root.y, a.x, a.y], [0, 0, 300, -40]);
  assert.deepEqual(root.style, { shape: 'pill' });
  assert.deepEqual(root.groups, [{ id: 'g1', kind: 'boundary', label: 'Pair', color: 'sky', node_ids: [a.id] }]);
  assert.equal(a.description, 'See A plan and the file.');
  assert.deepEqual(a.asset_ids, []);
  assert.equal(b.task.status, 'done');
  assert.equal(graph.edges[2].label, 'needs');
  assert.deepEqual(templateGraph(templateContent(source, { clearTasks: true })).nodes[2].task, { status: 'todo', priority: 'high', due_date: null, assignee: 'Sam' });
  assert.deepEqual(templateOutline(graph).map(({ label, depth }) => [label, depth]), [['root', 0], ['a', 1], ['b', 1]]);

  const project = templateProject(graph, 'Copy');
  const copied = new Map(project.nodes.map((node) => [node.label, node]));
  assert.deepEqual(copied.get('Copy').groups[0].node_ids, [copied.get('a').id]);
});

test('a template refers to its own copies of files, and leaves out those without one', () => {
  const [kept, gone, copy] = ['a', 'b', 'c'].map((letter) => `asset_${letter.repeat(32)}`);
  const source = { rootIds: ['root'], edges: [], nodes: [idea('root', { asset_ids: [kept, gone],
    images: [{ asset_id: kept, alt: 'x' }, { asset_id: gone, alt: 'y' }], attachment_labels: { [kept]: 'Plan', [gone]: 'Old' },
    description: `![A plan|300](turbo-asset://${kept}) and [the old one](turbo-asset://${gone})` })] };
  const [node] = templateContent(source, { files: { [kept]: copy } }).nodes;
  assert.deepEqual(node.asset_ids, [copy]);
  assert.deepEqual(node.images, [{ asset_id: copy, alt: 'x' }]);
  assert.deepEqual(node.attachment_labels, { [copy]: 'Plan' });
  assert.equal(node.description, `![A plan|300](turbo-asset://${copy}) and the old one`);
});

test('a template saved before a field existed gets its default, and damaged ones are refused', () => {
  const [node] = templateGraph({ rootIds: ['n1'], nodes: [{ id: 'n1', label: 'Old', x: 0, y: 0, color: 'chartreuse' }], edges: [] }).nodes;
  assert.deepEqual([node.style, node.groups, node.task, node.color], [{}, [], null, 'default']);
  assert.throws(() => templateGraph({ rootIds: ['n1'], nodes: [], edges: [] }), /no usable ideas/);
  assert.throws(() => templateGraph({ rootIds: ['n1'], nodes: [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 0, y: 0 }],
    edges: [below('n1', 'n2'), below('n2', 'n1')] }), /cycle/);
});

test('several saved branches get a root of their own in a new project', () => {
  const graph = templateGraph(templateContent({ nodes: [idea('a'), idea('b', { y: 90 }), idea('c', { x: 300, y: 90 })], edges: [below('b', 'c')], rootIds: ['a', 'b'] }));
  const project = templateProject(graph, 'Both');
  assert.equal(project.nodes.length, 4);
  validateHierarchy(project.nodes, project.edges, project.rootNodeId);
  assert.equal(project.edges.filter((edge) => edge.source_node_id === project.rootNodeId).length, 2);
  assertNoOverlap(project.nodes, 'Both');
});

test('file links leave readable text behind', () => {
  const link = `turbo-asset://asset_${'0'.repeat(32)}`;
  assert.equal(withoutAssetLinks(`![](${link})`), '');
  assert.equal(withoutAssetLinks(`[Plan](<${link}> "Open it") and ${link}`), 'Plan and ');
  assert.equal(withoutAssetLinks('[Web](https://example.org) stays'), '[Web](https://example.org) stays');
});

test('inserted branches do not overlap when an idea is taller than what is inside it', () => {
  const root = idea('root', { is_root: 1 });
  const branch = [idea('first'), idea('tall', { height: 400 }), idea('inside'), idea('last')];
  const graph = templateGraph(templateContent({ nodes: branch, edges: [below('tall', 'inside')], rootIds: ['first', 'tall', 'last'] }));
  const { nodes } = templateBranches(graph, { mapId: 'map', parentId: 'root', nodes: [root], edges: [] });
  assertNoOverlap([root, ...nodes], 'Tall idea');
});

test('clearing task progress also takes out the progress an import wrote into the notes', () => {
  const nodes = [{ ...ideaDefaults(), id: 'a', label: 'A', x: 0, y: 0, description: 'Plan\n\n- **Progress:** 40%\n- **Owner:** Ann\n' }];
  assert.equal(hasTaskProgress(nodes), true);
  const source = { nodes, edges: [], rootIds: ['a'] };
  assert.equal(templateContent(source, { clearTasks: true }).nodes[0].description, 'Plan\n\n- **Owner:** Ann\n');
  assert.match(templateContent(source).nodes[0].description, /Progress/);
});
