import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openDocument } from '../src/utils/importers/openDocument.mjs';
import { isNoteFile, outsideCode } from '../src/utils/importers/notesFolder.mjs';
import { pickedFiles } from '../src/utils/pickedFiles.mjs';

const { encode, noteFileName } = createRequire(import.meta.url)('../server/notesExport');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const limits = { maxBytes: 1e6, maxPerMap: 100, maxPerNode: 10, storageBytes: 1e8, projectTextBytes: 1e8, allowedTypes: ['image/png', 'application/pdf', 'application/octet-stream', 'text/plain'] };
const folder = (files, name = 'Vault') => ({ name, entries: Object.entries(files).map(([path, content]) => ({ path, file: new File([content], path.split('/').pop()) })) });
const build = async (chosen) => {
  const opened = await openDocument(chosen);
  const { title, ideas, notices, opml } = await opened.build('all', limits);
  const text = await opml.text();
  const notes = Object.fromEntries([...text.matchAll(/<outline text="([^"]*)" _note="([^"]*)"/g)].map(([, label, note]) => [label, note.replace(/&#10;/g, '\n').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));
  return { format: opened.format, title, outline: ideas.map(({ label, depth }) => `${' '.repeat(depth)}${label}`), notes, notices: notices.map(({ kind, count }) => [kind, count]) };
};

test('a folder of Markdown files becomes one project with a note for each file and its links', async () => {
  const { format, title, outline, notes, notices } = await build(folder({
    'Vault/.obsidian/app.json': '{}',
    'Vault/Databases/MVCC.md': '# Snapshots\n\nSee [[Database locks#Lock modes]] and [locks](Database%20locks.md#lock-modes).\n\n```md\n[example](Database%20locks.md)\n```',
    'Vault/Databases/Database locks.md': '---\ntags: [db]\n---\n\n## Lock modes\n\n| Mode | |\n|--|--|\n| Share | ![[lock.png|200]] |',
    'Vault/Databases.md': 'About databases.',
    'Vault/Note 10.md': 'ten', 'Vault/Note 2.md': 'two ![diagram](img/lock.png) [paper](img/paper.pdf) [web](https://example.com/a.md)',
    'Vault/img/lock.png': PNG, 'Vault/img/paper.pdf': '%PDF-1.4', 'Vault/img/unused.png': PNG
  }));
  assert.deepEqual([format, title], ['Markdown notes', 'Vault']);
  assert.deepEqual(outline, ['Vault', ' Databases', '  Database locks', '  MVCC', ' Note 2', ' Note 10'], 'a note beside a folder of the same name is its text');
  assert.equal(notes.Databases, 'About databases.');
  assert.match(notes.MVCC, /See \[\[Database locks#Lock modes\]\] and \[\[Database locks#lock-modes\|locks\]\]\./);
  assert.match(notes.MVCC, /\[example\]\(Database%20locks\.md\)/, 'code stays as written');
  assert.match(notes['Database locks'], /^---\ntags: \[db\]\n---\n\n## Lock modes/, 'headings and tables stay in the note');
  assert.match(notes['Database locks'], /!\[lock\|200\]\(turbo-asset:\/\/asset_\w+\)/);
  assert.match(notes['Note 2'], /^two !\[diagram\]\(turbo-asset:\/\/asset_\w+\) paper \[web\]\(https:\/\/example\.com\/a\.md\)$/);
  assert.deepEqual(notices, [['file-unused', 1]]);
});

test('several files chosen together are notes of one project; a pile of other files is refused', async () => {
  const several = pickedFiles([new File(['One [[B]]'], 'A.md'), new File(['Two'], 'B.md')]);
  const { outline, notes } = await build(several);
  assert.deepEqual(outline, ['Imported notes', ' A', ' B']);
  assert.equal(notes.A, 'One [[B]]');
  assert.ok(pickedFiles([new File(['x'], 'A.md')]) instanceof File, 'one file opens as it always did');
  await assert.rejects(openDocument(folder({ 'a.xmind': 'x', 'b.xmind': 'y' })), /no Markdown files/);
  assert.equal(isNoteFile('.trash/A.md'), false);
  assert.equal(outsideCode('a `a` ``a ` a`` a\n~~~\na\n~~~\na', (text) => text.replaceAll('a', 'b')), 'b `a` ``a ` a`` b\n~~~\na\n~~~\nb');
});

test('a project exported as notes opens again with the same ideas, notes, links and files', async () => {
  const ideas = [
    ['root', 'Physics: an overview?', 'Start with [[What is E=mc²? / notes]] and [[Waves#Sound|sound]].'],
    ['energy', 'What is E=mc²? / notes', `![formula](turbo-asset://asset_${'1'.repeat(32)})`], ['waves', 'Waves', '# Sound\n\nText'],
    ['same', 'waves', 'Another'], ['deep', 'CON', ''], ['empty', 'Folder only', ''], ['inside', 'Inside', 'x']
  ].map(([id, label, description]) => ({ id, label, description, created_at: id, is_starred: 0, asset_ids: [], groups: [], task: null }));
  Object.assign(ideas[2], { asset_ids: [`asset_${'2'.repeat(32)}`], task: { status: 'todo', assignee: 'Ana', due_date: null, priority: null } });
  const edge = (source, target, order, kind = 'hierarchy', label = '') => ({ source_node_id: source, target_node_id: target, kind, sort_order: order, label });
  const graph = { map: { title: 'Physics: 101', root_node_id: 'root' }, nodes: ideas, read: (id) => ideas.find((node) => node.id === id),
    edges: [edge('root', 'energy', 0), edge('root', 'waves', 1), edge('root', 'same', 2), edge('waves', 'deep', 0), edge('root', 'empty', 3), edge('empty', 'inside', 0), edge('waves', 'energy', null, 'cross_link', 'carry')] };
  const files = [{ id: `asset_${'1'.repeat(32)}`, name: 'formula (1).png' }, { id: `asset_${'2'.repeat(32)}`, name: 'paper.pdf' }];
  const bytes = Buffer.concat([...encode(graph, files, (file) => (file.name.endsWith('png') ? PNG : Buffer.from('%PDF-1.4')))]);
  const { title, outline, notes, notices } = await build(new File([bytes], 'Physics_ 101.zip'));
  assert.equal(title, 'Physics 101');
  assert.deepEqual(outline, ['Physics 101', ' Folder only', '  Inside', ' Physics an overview', ' Waves', '  CON_', ' waves 2', ' What is E=mc² notes']);
  assert.equal(notes['Physics an overview'], 'Start with [[What is E=mc² notes|What is E=mc²? / notes]] and [[Waves#Sound|sound]].');
  assert.match(notes['What is E=mc² notes'], /^!\[formula\]\(turbo-asset:\/\/asset_\w+\)$/);
  assert.equal(notes.Waves, '# Sound\n\nText\n\n*To do · Assigned to Ana*\n\n**Files:** paper.pdf\n\n**Connected to:**\n\n- [[What is E=mc² notes|What is E=mc²? / notes]] (carry)');
  assert.deepEqual(notices, []);
  assert.equal(noteFileName('..//..'), 'Untitled idea');
});
