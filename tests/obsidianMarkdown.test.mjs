import assert from 'node:assert/strict';
import test from 'node:test';
import { noteParser } from '../src/utils/noteMarkdown.mjs';
import {
  embedKind, frontMatterEnd, isBlockIdLine, LEADING_TAG, parseCallout, parseProperties, parseWikiLink, stripBlockId,
  stripComments, taskMarkOffset, toggleTaskLine
} from '../src/utils/markdownSyntax.mjs';

test('callouts are read with their type, fold and title, as Obsidian reads them', () => {
  assert.deepEqual(parseCallout('[!warning] Be careful'),
    { type: 'warning', kind: 'warning', fold: '', title: 'Be careful', defaultTitle: 'Warning' });
  // GitHub's alerts are written in capitals; aliases share a look.
  assert.deepEqual(parseCallout('[!NOTE]'), { type: 'note', kind: 'note', fold: '', title: '', defaultTitle: 'Note' });
  assert.deepEqual(parseCallout('[!FAQ]- Folded  '), { type: 'faq', kind: 'question', fold: '-', title: 'Folded', defaultTitle: 'Faq' });
  assert.equal(parseCallout('[!caution]').kind, 'warning');
  assert.equal(parseCallout('[!tldr]').kind, 'abstract');
  assert.equal(parseCallout('[!error]').kind, 'danger');
  assert.equal(parseCallout('[!cite]').kind, 'quote');
  // Metadata after | is for themes; the title may hold Markdown.
  assert.deepEqual(parseCallout('[!tip|wide]+ A **bold** tip'),
    { type: 'tip', kind: 'tip', fold: '+', title: 'A **bold** tip', defaultTitle: 'Tip' });
  // An unknown type looks like a note, keeping its own name as the title.
  assert.deepEqual(parseCallout('[!my-type]'), { type: 'my-type', kind: 'note', fold: '', title: '', defaultTitle: 'My-type' });
  assert.equal(parseCallout('[!constructor]').kind, 'note');
  for (const text of ['A plain quote', '[!] empty', '[! ]', '[link](url)', ' [!note] indented']) assert.equal(parseCallout(text), null, text);
});

test('wikilinks name a note, a heading or block in it, and the text to show', () => {
  assert.deepEqual(parseWikiLink('Note'), { target: 'Note', heading: '', alias: '', label: 'Note' });
  assert.deepEqual(parseWikiLink('Note#Heading'), { target: 'Note', heading: 'Heading', alias: '', label: 'Note > Heading' });
  assert.deepEqual(parseWikiLink(' Note # Heading | shown '), { target: 'Note', heading: 'Heading', alias: 'shown', label: 'shown' });
  assert.deepEqual(parseWikiLink('#Local heading'), { target: '', heading: 'Local heading', alias: '', label: 'Local heading' });
  assert.deepEqual(parseWikiLink('Note#^abc-1'), { target: 'Note', heading: '', alias: '', label: 'Note > ^abc-1' });
  assert.deepEqual(parseWikiLink('Note#Part#Sub'), { target: 'Note', heading: 'Sub', alias: '', label: 'Note > Part > Sub' });
  assert.deepEqual(parseWikiLink('Note\\|alias'), { target: 'Note', heading: '', alias: 'alias', label: 'alias' }, 'A pipe escaped in a table');
  assert.equal(embedKind('diagram.png'), 'image');
  assert.equal(embedKind('Photo.JPEG'), 'image');
  assert.equal(embedKind('paper.pdf'), 'file');
  assert.equal(embedKind('Other note'), 'note');
  assert.equal(embedKind('Other note.md'), 'note');
});

test('tags need a letter and end at punctuation; block ids end a line', () => {
  const tag = (text) => LEADING_TAG.exec(text)?.[0] ?? null;
  assert.equal(tag('#tag rest'), '#tag');
  assert.equal(tag('#nested/tag-1_x.'), '#nested/tag-1_x');
  assert.equal(tag('#zażółć,'), '#zażółć');
  assert.equal(tag('#2024a'), '#2024a');
  assert.equal(tag('#1984'), null);
  assert.equal(tag('# heading'), null);
  assert.equal(stripBlockId('A paragraph ^abc-1'), 'A paragraph');
  assert.equal(stripBlockId('^abc'), '');
  assert.equal(stripBlockId('x^2'), 'x^2');
  assert.equal(stripBlockId('a ^b c'), 'a ^b c');
  assert.equal(isBlockIdLine('  ^abc-1 '), true);
  assert.equal(isBlockIdLine('text ^abc'), false);
});

test('comments are removed without moving lines, except in code', () => {
  assert.deepEqual(stripComments(['a %%x%% b %%y%%', 'c']), ['a  b ', 'c']);
  assert.deepEqual(stripComments(['before %%start', 'middle', 'end%% after']), ['before ', '', ' after']);
  assert.deepEqual(stripComments(['`%%x%%` text %%y%%']), ['`%%x%%` text ']);
  assert.deepEqual(stripComments(['```', '%%x%%', '```', '%%y%%']), ['```', '%%x%%', '```', '']);
  assert.deepEqual(stripComments(['> ```', '> %%x%%', '> ```']), ['> ```', '> %%x%%', '> ```'], 'Also code in quotes');
  assert.deepEqual(stripComments(['50%% off']), ['50%% off'], 'A %% never closed stays');
  assert.deepEqual(stripComments(['a %%b%% c %%d']), ['a  c %%d']);
});

test('front matter is found and read as properties', () => {
  assert.equal(frontMatterEnd(['---', 'a: 1', '---', 'text']), 2);
  assert.equal(frontMatterEnd(['--- ', 'a: 1', '...']), 2);
  assert.equal(frontMatterEnd(['---', 'a: 1']), -1, 'Unclosed front matter is not front matter');
  assert.equal(frontMatterEnd(['text', '---', 'a: 1', '---']), -1);
  assert.equal(frontMatterEnd([]), -1);

  assert.deepEqual(parseProperties([
    'tags: [project, "two words", \'it\'\'s\', "a, b"]',
    'aliases:',
    '  - Vault copy',
    "  - 'Quoted'",
    '# a comment',
    'status: "in progress"',
    'empty:',
    'url: https://example.com/a',
    'summary: |',
    '  first line',
    '  second line',
    'parent:',
    '  child: 1'
  ]), [
    { key: 'tags', values: ['project', 'two words', "it's", 'a, b'] },
    { key: 'aliases', values: ['Vault copy', 'Quoted'] },
    { key: 'status', values: ['in progress'] },
    { key: 'empty', values: [] },
    { key: 'url', values: ['https://example.com/a'] },
    { key: 'summary', values: ['first line second line'] },
    { key: 'parent', values: ['child: 1'] }
  ]);
  assert.deepEqual(parseProperties([]), []);
  assert.equal(parseProperties(['just text']), null, 'YAML not written as properties is shown as written');
  assert.equal(parseProperties(['- an item without a key']), null);
});

test('tasks toggle on their line, also inside quotes and callouts', () => {
  assert.equal(taskMarkOffset('- [ ] one'), 3);
  assert.equal(taskMarkOffset('> - [x] quoted'), 5);
  assert.equal(taskMarkOffset('> > 1. [ ] deep'), 8);
  assert.equal(taskMarkOffset('>- [ ] tight'), 4);
  assert.equal(taskMarkOffset('not [ ] a task'), -1);
  assert.equal(taskMarkOffset('-[ ] no space'), -1);
  const text = '- [ ] one\n  * [x] two\n1. [ ] three\nnot [ ] a task\n> [!todo]\n> - [ ] in a callout';
  assert.equal(toggleTaskLine(text, 0, true), text.replace('- [ ] one', '- [x] one'));
  assert.equal(toggleTaskLine(text, 1, false), text.replace('* [x] two', '* [ ] two'));
  assert.equal(toggleTaskLine(text, 2, true), text.replace('1. [ ] three', '1. [x] three'));
  assert.equal(toggleTaskLine(text, 5, true), text.replace('> - [ ] in', '> - [x] in'));
  assert.equal(toggleTaskLine(text, 3, true), text);
  assert.equal(toggleTaskLine(text, 4, true), text);
  assert.equal(toggleTaskLine(text, 9, true), text);
});

// The notes editor and Reading parse Markdown with the same extensions and draw
// from the nodes they add.
const NAMES = new Set(['Highlight', 'WikiLink', 'Embed', 'Hashtag', 'TextComment', 'BlockId']);
const nodes = (text) => {
  const found = [];
  noteParser.parse(text).iterate({ enter: (node) => { if (NAMES.has(node.name)) found.push([node.name, text.slice(node.from, node.to)]); } });
  return found;
};

test('the editor finds Obsidian syntax where Obsidian does', () => {
  assert.deepEqual(nodes('Some ==marked== text, ==two words==.'), [['Highlight', '==marked=='], ['Highlight', '==two words==']]);
  assert.deepEqual(nodes('a == b == c'), [], 'Comparisons are not highlights');
  assert.deepEqual(nodes('See [[Note#Head|alias]] and ![[pic.png]]'), [['WikiLink', '[[Note#Head|alias]]'], ['Embed', '![[pic.png]]']]);
  assert.deepEqual(nodes('[[ ]] and [[a\nb]]'), []);
  assert.deepEqual(nodes('#tag and x#not and #1984 and (#nested/tag)'), [['Hashtag', '#tag']]);
  assert.deepEqual(nodes('#first, then #second/level.'), [['Hashtag', '#first'], ['Hashtag', '#second/level']]);
  assert.deepEqual(nodes('50% off, %%hidden%% shown'), [['TextComment', '%%hidden%%']]);
  assert.deepEqual(nodes('A paragraph ^block-1'), [['BlockId', '^block-1']]);
  assert.deepEqual(nodes('x^2 and ^not at the end'), []);
  assert.deepEqual(nodes('`==code==` and `[[code]]`'), []);
  assert.deepEqual(nodes('> [!tip] Title\n> ==a== [[b]] #c\n> - [ ] task [[d]]'),
    [['Highlight', '==a=='], ['WikiLink', '[[b]]'], ['Hashtag', '#c'], ['WikiLink', '[[d]]']]);
  assert.deepEqual(nodes('| a | b |\n| - | - |\n| [[x\\|y]] | ==z== |'), [['WikiLink', '[[x\\|y]]'], ['Highlight', '==z==']]);
});
