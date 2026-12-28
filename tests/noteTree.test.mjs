import assert from 'node:assert/strict';
import test from 'node:test';
import { isPassingFailure } from '../src/utils/nodeSaveQueue.mjs';
import { buildNoteTree, canMoveNote, findNoteBacklinks, findOutgoingWikiLinks, findWikiLinks, isCurrentNoteTree, newNoteParent, noteHeadings, noteLinkResolver, noteOutline,
  notePath, noteSaveStatus, searchNotes, searchWikiNotes } from '../src/utils/noteTree.mjs';

const idea = (id, label, description = '', created = 1) => ({ id, label, description, created_at: `2026-01-0${created}`, updated_at: `2026-02-0${created}` });
const link = (parent, child, order, kind = 'hierarchy') => ({ id: `${parent}-${child}`, kind, source_node_id: parent, target_node_id: child,
  sort_order: kind === 'hierarchy' ? order : null });
const nodes = [idea('loose', 'Loose branch', '', 3), idea('root', 'Project', 'About it', 5), idea('b', 'Beta', '', 2), idea('a', 'Alpha'), idea('a1', 'Deep'), idea('loose1', 'Inside loose')];
const edges = [link('root', 'a', 1), link('root', 'b', 0), link('a', 'a1', 0), link('loose', 'loose1', 0), link('b', 'loose', null, 'cross_link')];

test('the folder tree mirrors the mind map: its root, sibling order and separate branches', () => {
  const tree = buildNoteTree(nodes, edges, 'root');
  assert.deepEqual(tree.roots.map((note) => note.title), ['Project', 'Loose branch'], 'The root comes first; cross-links are not folders');
  assert.deepEqual(tree.childrenById.get('root').map((note) => note.title), ['Beta', 'Alpha'], 'In the order siblings have on the map');
  assert.deepEqual([...tree.childrenById.keys()].sort(), ['a', 'loose', 'root'], 'Only ideas with ideas under them are folders');
  assert.deepEqual(notePath(tree, 'a1').map((note) => note.title), ['Project', 'Alpha']);
  assert.deepEqual(notePath(tree, 'root'), []);
});

test('the tree is rebuilt for a new name or structure, not for text typed into a note', () => {
  const tree = buildNoteTree(nodes, edges, 'root');
  const edit = (patch) => nodes.map((node) => node.id === 'a' ? { ...node, ...patch } : node);
  assert.equal(isCurrentNoteTree(null, nodes, edges, 'root'), false);
  assert.equal(isCurrentNoteTree(tree, edit({ description: 'typed' }), edges, 'root'), true);
  assert.equal(isCurrentNoteTree(tree, edit({ label: 'Renamed' }), edges, 'root'), false);
  assert.equal(isCurrentNoteTree(tree, nodes.slice(1), edges, 'root'), false);
  assert.equal(isCurrentNoteTree(tree, nodes, [...edges], 'root'), false);
});

test('a note moves into any note but itself, its own contents and where it already is', () => {
  const tree = buildNoteTree(nodes, edges, 'root');
  assert.equal(canMoveNote(tree, 'a', 'b'), true);
  assert.equal(canMoveNote(tree, 'loose', 'a1'), true, 'A separate branch can be filed into the project');
  for (const [id, parent] of [['a', 'a'], ['a', 'a1'], ['a', 'root'], ['root', 'loose'], ['gone', 'a'], ['a', 'gone']]) {
    assert.equal(canMoveNote(tree, id, parent), false, `${id} into ${parent}`);
  }
});

test('a new note goes inside an open folder, or beside an open note', () => {
  const tree = buildNoteTree(nodes, edges, 'root');
  assert.equal(newNoteParent(tree, 'a'), 'a');
  assert.equal(newNoteParent(tree, 'a1'), 'a');
  assert.equal(newNoteParent(tree, 'b'), 'root');
  assert.equal(newNoteParent(tree, null), 'root');
  assert.equal(newNoteParent(buildNoteTree([idea('root', 'Only')], [], 'root'), 'root'), 'root');
});

test('search matches titles and text in any alphabet, newest first, with the text around the match', () => {
  const long = `${'before '.repeat(20)}the Ελληνικά word\n\n${'after '.repeat(40)}`;
  const found = searchNotes([idea('old', 'ΕΛΛΗΝΙΚΆ', '', 1), idea('new', 'Plan', long, 4), idea('other', 'Other', 'nothing', 5)], ' ελληνικά ');
  assert.deepEqual(found.map((note) => note.id), ['new', 'old']);
  assert.match(found[0].excerpt, /^….*the Ελληνικά word after.*…$/);
  assert.equal(found[1].excerpt, '');
  assert.deepEqual(searchNotes(nodes, '  '), []);
  assert.equal(searchNotes(Array.from({ length: 80 }, (_, i) => idea(`n${i}`, 'same')), 'same').length, 50);
});

test('the save status says whether waiting can help', () => {
  const failed = (extra) => ({ status: 'error', ...extra });
  assert.equal(noteSaveStatus(undefined, undefined), 'saved');
  assert.equal(noteSaveStatus(undefined, { status: 'saving' }), 'saving');
  assert.equal(noteSaveStatus(failed(), { status: 'saving' }), 'retrying');
  assert.equal(noteSaveStatus(failed({ httpStatus: 503 })), 'retrying');
  assert.equal(noteSaveStatus(failed({ httpStatus: 409, conflict: {} })), 'conflict');
  assert.equal(noteSaveStatus(failed({ httpStatus: 404 })), 'missing');
  assert.equal(noteSaveStatus(failed({ httpStatus: 400 })), 'error');
  assert.equal(isPassingFailure({ status: 'saving' }), false);
  assert.equal(isPassingFailure(failed({ httpStatus: 429 })), true);
});

test('wikilinks find notes by title, ignoring case, a .md ending and folders', () => {
  const resolve = noteLinkResolver([['n1', 'Project Plan'], ['n2', 'Ideas.md'], ['n3', 'project plan'], ['n4', '  Spaced  ']]);
  assert.equal(resolve('Project Plan'), 'n1');
  assert.equal(resolve('project PLAN.md'), 'n1', 'The first of two equal titles wins');
  assert.equal(resolve('ideas'), 'n2');
  assert.equal(resolve('Vault/Folder/Ideas'), 'n2', 'A path matches by its last part');
  assert.equal(resolve('Spaced'), 'n4');
  assert.equal(resolve('Missing'), null);
  assert.equal(resolve(''), null);
});

test('headings are found the way Markdown reads them, skipping code and front matter', () => {
  const content = [
    '---', 'title: Not a heading', '---',
    '# Plan **for** `launch`',
    'Intro paragraph',
    '## Goals ##',
    '```md', '# Inside code', '```',
    '~~~', '## Also code', '~~~',
    '    # indented code',
    '#hashtag is not a heading',
    '',
    'Two line',
    'underlined heading',
    '==========',
    '- list item',
    'lazy continuation',
    '---',
    '### [Linked](https://example.com) and snake_case_name',
    '#',
    'Plain',
    '---',
    '> quote',
    '###### Six'
  ].join('\n');
  assert.deepEqual(noteHeadings(content), [
    { level: 1, text: 'Plan for launch', line: 3 },
    { level: 2, text: 'Goals', line: 5 },
    { level: 1, text: 'Two line underlined heading', line: 15 },
    { level: 3, text: 'Linked and snake_case_name', line: 21 },
    { level: 2, text: 'Plain', line: 23 },
    { level: 6, text: 'Six', line: 26 }
  ]);
  assert.deepEqual(noteHeadings('a\r\n# Windows\r\nb'), [{ level: 1, text: 'Windows', line: 1 }]);
  assert.deepEqual(noteHeadings(''), []);
});

test('the outline nests each heading under the nearest higher one', () => {
  const outline = noteOutline('## Before\n# One\n### Deep\n## Two\n#### Deeper\n# Three');
  const shape = (items) => items.map((item) => [item.text, ...(item.children.length ? [shape(item.children)] : [])]);
  assert.deepEqual(shape(outline), [['Before'], ['One', [['Deep'], ['Two', [['Deeper']]]]], ['Three']]);
});

test('wikilink extraction, autocomplete search, outgoing links, and backlinks skip code and file embeds', () => {
  const md = [
    'See [[Plan]] and [[Notes/Roadmap#Q2|Q2 plan]].',
    'Skip `[[Inline Code]]` and ![[diagram.png]] but keep ![[Design Spec]].',
    '```md',
    '[[Inside Fence]]',
    '```',
    'Missing [[Unwritten]] and duplicate [[plan]].'
  ].join('\n');
  assert.deepEqual(findWikiLinks(md).map((link) => link.target), ['Plan', 'Notes/Roadmap', 'Design Spec', 'Unwritten', 'plan']);

  const nodes = [
    { id: 'n1', label: 'Plan', description: md },
    { id: 'n2', label: 'Roadmap', description: 'Links back to [[Plan]] and [[Design Spec]].' },
    { id: 'n3', label: 'Design Spec', description: 'See [[Plan#Goals]].' },
    { id: 'n4', label: 'Planner Notes', description: '' }
  ];
  const resolve = noteLinkResolver(nodes.map((node) => [node.id, node.label]));
  const byId = new Map(nodes.map((node) => [node.id, node]));

  assert.deepEqual(searchWikiNotes(nodes, 'plan', 'n4').map((item) => item.id), ['n1']);
  assert.deepEqual(searchWikiNotes(nodes, 'plan').map((item) => item.id), ['n1', 'n4']);

  assert.deepEqual(
    findOutgoingWikiLinks(md, resolve, byId).map(({ id, title, exists }) => ({ id, title, exists })),
    [
      { id: 'n1', title: 'Plan', exists: true },
      { id: 'n2', title: 'Roadmap', exists: true },
      { id: 'n3', title: 'Design Spec', exists: true },
      { id: null, title: 'Unwritten', exists: false }
    ]
  );

  assert.deepEqual(findNoteBacklinks('n1', nodes, resolve).map((item) => item.id), ['n3', 'n2']);
  assert.deepEqual(findNoteBacklinks('n3', nodes, resolve).map((item) => item.id), ['n1', 'n2']);
});
