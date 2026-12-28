import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdownOutline } from '../src/utils/importers/markdown.mjs';
import { openDocument } from '../src/utils/importers/openDocument.mjs';

const tree = (text) => {
  const show = (ideas) => ideas.map(({ label, children }) => (children.length ? [label, show(children)] : label));
  return show(parseMarkdownOutline(text).ideas);
};
const find = (ideas, label) => { for (const idea of ideas) { const found = idea.label === label ? idea : find(idea.children, label); if (found) return found; } return null; };
const idea = (text, label) => find(parseMarkdownOutline(text).ideas, label);

test('headings nest by level, also when levels are skipped or underlined', () => {
  assert.deepEqual(tree('# A\n## B\n#### C\n## D ##\n# E'), [['A', [['B', ['C']], 'D']], 'E']);
  assert.deepEqual(tree('Title\n=====\n\nPart\n----\n\n- x'), [['Title', [['Part', ['x']]]]]);
  assert.deepEqual(tree('#hashtag\n\n# Real'), ['Real']);
});

test('lists nest by indentation, with tabs, numbers and uneven spaces', () => {
  assert.deepEqual(tree('- a\n  - b\n    - c\n  - d\n- e'), [['a', [['b', ['c']], 'd']], 'e']);
  assert.deepEqual(tree('1. a\n   1. b\n2) c\n\t* d'), [['a', ['b']], ['c', ['d']]]);
  assert.deepEqual(tree('# H\n- a\n     - b\n   - c\n\n# I\n+ d'), [['H', [['a', ['b', 'c']]]], ['I', ['d']]]);
});

test('task lists become tasks with their state', () => {
  const text = '- [ ] todo\n- [x] done\n- [/] going\n- [-] dropped\n- [link](https://a.b)';
  assert.deepEqual(['todo', 'done', 'going', 'dropped', 'link'].map((label) => idea(text, label).task?.status), ['todo', 'done', 'in_progress', 'canceled', undefined]);
});

test('text between headings and items becomes their notes, as written', () => {
  const text = ['# Plan', 'First line', 'second line', '', 'New **paragraph**', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '> quote', '',
    '- item', '', '  its note', '', '  ```js', '  - not a list', '  # not a heading', '  ```', '- other', '', 'Back outside'].join('\n');
  assert.deepEqual(tree(text), [['Plan', ['item', 'other']]]);
  assert.equal(idea(text, 'Plan').description, 'First line\nsecond line\n\nNew **paragraph**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n\nBack outside');
  assert.equal(idea(text, 'item').description, 'its note\n\n```js\n- not a list\n# not a heading\n```');
});

test('an item goes on over several lines, and an open or tilde fence is closed', () => {
  assert.deepEqual(tree('- one\n  goes on\n- two'), ['one goes on', 'two']);
  assert.equal(idea('# A\n~~~\n# code', 'A').description, '```\n# code\n```');
});

test('titles lose their marks, and links stay in the notes', () => {
  const text = '# **Bold** and `a*b*c` with snake_case_name\n- See [docs](https://x.y/a) ![pic](https://x.y/p.png)\n- ~~old~~ *new* 2 * 3 * 4';
  assert.deepEqual(tree(text), [['Bold and a*b*c with snake_case_name', ['See docs pic', 'old new 2 * 3 * 4']]]);
  assert.equal(idea(text, 'See docs pic').description, 'See [docs](https://x.y/a) ![pic](https://x.y/p.png)');
});

test('links by reference are written out, except in code', () => {
  const text = '# A\nRead [the guide][g] or [g] and `[g]`.\n\n```\n[g]\n```\n\n[g]: https://x.y/guide "Guide"\n[^1]: A footnote';
  assert.equal(idea(text, 'A').description, 'Read [the guide](https://x.y/guide) or [g](https://x.y/guide) and `[g]`.\n\n```\n[g]\n```\n\n[^1]: A footnote');
  assert.deepEqual(parseMarkdownOutline(text).notices, ['1 footnote is kept as plain text in the notes.']);
});

test('front matter names the document and stays in the notes', () => {
  const outline = parseMarkdownOutline('---\ntitle: "My plan"\ntags: [a]\n---\n\nIntro\n\n# One\n# Two\n');
  assert.deepEqual([outline.title, outline.preamble], ['My plan', '---\ntitle: "My plan"\ntags: [a]\n---\n\nIntro']);
  assert.deepEqual(outline.ideas.map((entry) => entry.label), ['One', 'Two']);
});

test('text without Markdown gives an idea per line, nested by indentation', () => {
  assert.deepEqual(tree('Fruit\n\tApple\n\tPear\n\nBread'), [['Fruit', ['Apple', 'Pear']], 'Bread']);
  assert.deepEqual(tree('\r\n  \r\n'), []);
});

test('a title over the limit opens the notes in full', () => {
  const long = 'word '.repeat(200).trim();
  const { ideas: [long1], notices } = parseMarkdownOutline(`- ${long}\n\n  more`);
  assert.ok(long1.label.length <= 512);
  assert.equal(long1.description, `${long}\n\nmore`);
  assert.equal(notices.length, 1);
  assert.deepEqual(tree(`- ![A photo](data:image/png;base64,${'A'.repeat(9000)}) of us`), ['A photo of us']);
});

test('hostile text is read in linear time', () => {
  const started = performance.now();
  for (const text of ['['.repeat(200_000), '# '.repeat(100_000), `- ${'*a'.repeat(50_000)}`, `- ${'_ _'.repeat(50_000)}`, '`'.repeat(200_000), `# ${'!['.repeat(50_000)}`, `${'- '.repeat(20_000)}x`, `# a ${' '.repeat(100_000)}b`]) parseMarkdownOutline(text);
  assert.ok(performance.now() - started < 5000, `took ${performance.now() - started} ms`);
});

test('a document becomes one project, named by its only heading, front matter or file', async () => {
  const convert = async (name, text) => {
    const built = await (await openDocument(new File([text], name))).build('all', { maxBytes: 1e6, maxPerMap: 9, maxPerNode: 9, allowedTypes: ['image/png'], storageBytes: 1e6, projectTextBytes: 1e6 });
    return { title: built.title, ideas: built.ideas.map((entry) => entry.label), kinds: built.notices.map((notice) => notice.kind), xml: await built.opml.text() };
  };
  assert.deepEqual((await convert('trip.md', '# Trip\n- a')).ideas, ['Trip', 'a']);
  assert.deepEqual((await convert('week.md', 'Before\n\n- a\n- b')).ideas, ['week', 'a', 'b']);
  assert.deepEqual((await convert('x.md', '---\ntitle: Named\n---\n# One')).title, 'Named');
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const pictures = await convert('p.md', `# P\n![dot](data:image/png;base64,${pixel})\n![far](img/far.png)`);
  assert.deepEqual(pictures.kinds, ['picture-link']);
  assert.match(pictures.xml, /!\[dot\]\(turbo-asset:\/\/asset_[0-9a-f]{32}\)/);
});
