import assert from 'node:assert/strict';
import test from 'node:test';
import { usedFiles, withFiles } from '../shared/ideaFiles.mjs';
import { clipHtml, clipText, createClip, fileName, readClip, unchangedSince } from '../src/utils/ideaClipboard.mjs';
import { openCutChannel } from '../src/utils/cutChannel.mjs';
import { copyBranches } from '../src/utils/ideaBranches.mjs';
import { ideaDefaults } from '../shared/ideaFields.mjs';
import { parseTextOutline } from '../shared/textOutline.mjs';

const file = (digit) => `asset_${String(digit).repeat(32)}`;
const idea = (id, fields = {}) => ({ ...ideaDefaults(), id, map_id: 'map_a', label: id, ...fields });
const child = (source, target, order = 0) => ({ id: `e_${target}`, map_id: 'map_a', source_node_id: source, target_node_id: target,
  kind: 'hierarchy', sort_order: order, label: '' });
const link = (source, target, label = '') => ({ id: `l_${source}_${target}`, map_id: 'map_a', source_node_id: source, target_node_id: target,
  kind: 'cross_link', sort_order: null, label });

const graph = () => ({
  nodes: [
    idea('root', { is_root: true }),
    idea('trip', { label: 'Trip & "more" <b>', color: 'sky', description: `See ![map](turbo-asset://${file(1)})\n\n- x`,
      asset_ids: [file(2)], images: [{ asset_id: file(2), alt: 'Beach' }], attachment_labels: { [file(2)]: 'Photo' } }),
    idea('book', { task: { status: 'done', priority: 'high', due_date: null, assignee: null } }),
    idea('pack'),
    idea('other')
  ],
  edges: [child('root', 'trip'), child('trip', 'pack', 1), child('trip', 'book', 0), child('root', 'other', 1),
    link('book', 'pack', 'before'), link('pack', 'other')]
});
const clipOf = (ids = ['trip'], options) => createClip(graph(), ids, { id: 'clip_1', source: { mapId: 'map_a', title: 'A' }, ...options });
// The clip as it is on the clipboard.
const payload = (clip) => /data-turbo-branches="([^"]*)"/.exec(clipHtml(clip))[1]
  .replace(/&(lt|gt|quot|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[name]);

test('copied ideas survive the clipboard with everything inside them', () => {
  const clip = readClip(payload(clipOf()));
  assert.deepEqual(clip.rootIds, ['trip']);
  assert.deepEqual(clip.nodes.map(({ id }) => id).sort(), ['book', 'pack', 'trip']);
  const original = graph().nodes;
  for (const node of clip.nodes) {
    const { is_root: _root, map_id: _map, x: _x, y: _y, ...fields } = original.find(({ id }) => id === node.id);
    for (const [name, value] of Object.entries(fields)) assert.deepEqual(node[name], value, `${node.id}.${name}`);
  }
  assert.deepEqual(clip.edges.filter(({ kind }) => kind !== 'hierarchy').map(({ source_node_id, target_node_id, label }) => [source_node_id, target_node_id, label]),
    [['book', 'pack', 'before']], 'links to ideas outside are left out');
  assert.deepEqual(clip.source, { mapId: 'map_a', title: 'A' });
  assert.equal(clip.cut, false);
  assert.equal(readClip(payload(clipOf(['trip'], { id: 'c', cut: true, source: { mapId: 'm', title: '' } }))).cut, true);
});

test('the root is copied as an ordinary idea', () => {
  const clip = readClip(payload(clipOf(['root'])));
  assert.ok(!clip.nodes.some((node) => node.is_root));
  const { nodes, edges } = copyBranches(clip, { mapId: 'map_b', parentId: 'there', order: 0 });
  assert.ok(nodes.every((node) => node.map_id === 'map_b' && !['root', 'trip'].includes(node.id)));
  assert.equal(edges.filter((edge) => edge.source_node_id === 'there').length, 1);
});

test('other apps get readable text, which the app reads back as the same outline', () => {
  const clip = clipOf();
  assert.equal(clipText(clip), `- Trip & "more" <b>\n\n  See ![map](turbo-asset://${file(1)})\n\n  - x\n\n  - [x] book\n  - pack`);
  assert.equal(clipText(clipOf(['pack'])), 'pack');
  assert.ok(clipHtml(clip).endsWith('<ul><li>Trip &amp; &quot;more&quot; &lt;b&gt;<ul><li>book</li><li>pack</li></ul></li></ul></div>'));
  assert.deepEqual(parseTextOutline(clipText(clipOf(['book', 'pack']))).ideas.map(({ label, task }) => [label, task?.status]), [['book', 'done'], ['pack', undefined]]);
});

test('a damaged or forged payload is refused, and unknown fields are dropped', () => {
  const change = (edit) => { const clip = JSON.parse(payload(clipOf())); edit(clip); return JSON.stringify(clip); };
  const trip = (clip) => clip.nodes.find((node) => node.id === 'trip');
  const refused = {
    'not JSON': '{',
    'null': 'null',
    'a list': '[]',
    'too long': `"${'x'.repeat(6_000_001)}"`,
    'no ideas': change((clip) => { clip.nodes = []; }),
    'a missing idea': change((clip) => { clip.nodes.pop(); }),
    'an idea twice': change((clip) => { clip.nodes.push(clip.nodes[0]); }),
    'a null idea': change((clip) => { clip.nodes.push(null); }),
    'an unsafe id': change((clip) => { trip(clip).id = '../x'; }),
    'an unsafe project': change((clip) => { clip.source.mapId = '../../auth'; }),
    'a second parent': change((clip) => { clip.edges.push({ ...clip.edges[0], source_node_id: 'pack', target_node_id: 'book' }); }),
    'a cycle': change((clip) => { clip.edges.push({ source_node_id: 'pack', target_node_id: 'trip', kind: 'hierarchy', sort_order: 0 }); }),
    'a wrong root': change((clip) => { clip.rootIds = ['book']; }),
    'an unlisted root': change((clip) => { clip.nodes.push({ id: 'lost', label: 'lost' }); }),
    'an unknown connection': change((clip) => { clip.edges.find((edge) => edge.kind !== 'hierarchy').kind = 'evil'; }),
    'a link to itself': change((clip) => { clip.edges.push({ source_node_id: 'pack', target_node_id: 'pack', kind: 'cross_link', label: '' }); }),
    'a wrong label type': change((clip) => { trip(clip).label = { html: 'x' }; }),
    'an unknown task status': change((clip) => { trip(clip).task = { status: 'evil' }; }),
    'a wrong file id': change((clip) => { trip(clip).asset_ids = ['../../etc/passwd']; }),
    'an image that is not attached': change((clip) => { trip(clip).images = [{ asset_id: file(9), alt: '' }]; }),
    'a label for no file': change((clip) => { trip(clip).attachment_labels = { [file(9)]: 'x' }; })
  };
  for (const [name, json] of Object.entries(refused)) assert.throws(() => readClip(json), /cannot be read/, name);
  assert.throws(() => readClip(change((clip) => { clip.format = 2; })), /newer version/);
  const kept = readClip(change((clip) => {
    Object.assign(trip(clip), { is_root: true, map_id: 'x', content_revision: 9, onclick: 'x', label: '  ' });
    clip.source.title = 7;
  }));
  const node = kept.nodes.find(({ id }) => id === 'trip');
  assert.ok(!node.is_root && !node.content_revision && !('onclick' in node) && !('map_id' in node));
  assert.equal(node.label, 'Untitled idea');
  assert.equal(kept.source.title, '');
});

test('files get their new ids everywhere, and missing ones are only detached', () => {
  const [trip] = readClip(payload(clipOf())).nodes.filter(({ id }) => id === 'trip');
  assert.deepEqual([...usedFiles([trip])].sort(), [file(1), file(2)]);
  const moved = withFiles(trip, { [file(1)]: file(3), [file(2)]: file(4) });
  assert.match(moved.description, new RegExp(`turbo-asset://${file(3)}`));
  assert.deepEqual([moved.asset_ids, moved.images, moved.attachment_labels], [[file(4)], [{ asset_id: file(4), alt: 'Beach' }], { [file(4)]: 'Photo' }]);
  const gone = withFiles(trip, {});
  assert.equal(gone.description, trip.description, 'the notes keep their text');
  assert.deepEqual([gone.asset_ids, gone.images, gone.attachment_labels], [[], [], {}]);
  assert.equal(fileName(clipOf(), file(2)), 'Photo');
  assert.equal(fileName(clipOf(), file(1)), 'map');
});

test('cut ideas count as unchanged only while nothing in them was edited', () => {
  const clip = clipOf(['trip'], { id: 'c', cut: true, source: { mapId: 'map_a', title: '' } });
  assert.ok(unchangedSince(clip, graph()));
  const edited = (edit) => { const copy = graph(); edit(copy); return unchangedSince(clip, copy); };
  assert.ok(edited(({ nodes }) => { nodes[1].x += 50; nodes[4].label = 'Elsewhere'; }), 'positions and other ideas do not count');
  assert.ok(edited(({ nodes }) => { nodes[2].task = { assignee: null, due_date: null, priority: 'high', status: 'done' }; }), 'nor does the order of fields');
  assert.ok(!edited(({ nodes }) => { nodes[2].description = 'new'; }));
  assert.ok(!edited(({ nodes, edges }) => { nodes.push(idea('new')); edges.push(child('pack', 'new')); }));
  assert.ok(!edited(({ nodes, edges }) => { nodes.splice(1, 1); edges.shift(); }));
});

test('another tab removes the ideas cut there, and silence is not an answer', async () => {
  const open = (events) => openCutChannel(`test-${process.pid}`, events);
  const spent = [];
  const pasting = open({ remove: () => null, spent: () => {} });
  const cutting = open({ remove: (id) => id === 'a' ? Promise.resolve(true) : id === 'b' ? Promise.reject(new Error('offline')) : null, spent: (id) => spent.push(id) });
  try {
    assert.equal(await pasting.removeElsewhere('a'), true);
    assert.equal(await pasting.removeElsewhere('b'), false);
    assert.equal(await pasting.removeElsewhere('unknown'), null);
    pasting.spend('a');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(spent, ['a']);
  } finally { pasting.close(); cutting.close(); }
  const alone = openCutChannel('x', { remove: () => null, spent: () => {} }, null);
  assert.equal(await alone.removeElsewhere('a'), null, 'without BroadcastChannel the originals stay');
});
