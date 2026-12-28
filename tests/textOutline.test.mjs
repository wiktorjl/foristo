import assert from 'node:assert/strict';
import test from 'node:test';
import { outlineRows, parseTextOutline } from '../shared/textOutline.mjs';
import { MAX_IDEA_LABEL_LENGTH } from '../shared/ideaFields.mjs';

// The outline as text: labels by depth, with the task status and notes.
const outline = (text) => outlineRows(parseTextOutline(text).ideas).map(({ idea, depth }) =>
  `${'  '.repeat(depth)}${idea.label}${idea.task ? ` [${idea.task.status}]` : ''}${idea.description ? ` | ${idea.description.replaceAll('\n', '\\n')}` : ''}`);

test('indented lines become a tree, whatever the indentation', () => {
  assert.deepEqual(outline('A\n\tB\n\t\tC\n\tD\nE'), ['A', '  B', '    C', '  D', 'E']);
  assert.deepEqual(outline('A\n  B\n    C\nD'), ['A', '  B', '    C', 'D']);
  assert.deepEqual(outline('A\n\tB\n        C\n   D\n  E'), ['A', '  B', '    C', '  D', '  E'], 'tabs, spaces and uneven steps mix');
  assert.deepEqual(outline('    A\n      B\n  C'), ['A', '  B', 'C'], 'the first line may be the deepest');
  assert.deepEqual(outline('A\n\u00a0\u00a0B'), ['A', '  B'], 'web pages indent with non-breaking spaces');
});

test('line endings, a byte order mark and blank lines do not matter', () => {
  assert.deepEqual(outline('\ufeffA\r\n\r\n  B\r\rC\n\n\n'), ['A', '  B', 'C']);
  for (const blank of ['', '\ufeff', ' \n\t\r\n']) assert.deepEqual(parseTextOutline(blank), { ideas: [], notices: [] });
});

test('headings nest by level, with their text as notes', () => {
  assert.deepEqual(outline('# Plan ##\nFirst **line**\nsecond\n\nThird\n### Deep\n## Next\n# C#\n#tag\n#\n'), [
    'Plan | First **line**\\nsecond\\n\\nThird', '  Deep', '  Next', 'C# | #tag']);
  assert.deepEqual(outline('Title\n=====\ntext\nPart\n---\n- a'), ['Title | text', '  Part', '    a']);
  assert.deepEqual(outline('Preface\n# One'), ['Preface', 'One']);
});

test('bulleted, numbered and task lists, also right below a line', () => {
  assert.deepEqual(outline('Food\n- Milk\n* Eggs\n  + free range\nWork\n• Report'), ['Food', '  Milk', '  Eggs', '    free range', 'Work', '  Report']);
  assert.deepEqual(outline('1. one\n   1) sub\n2. two\n10. ten'), ['one', '  sub', 'two', 'ten'], 'a list may skip numbers');
  assert.deepEqual(outline('1. one\n1.1 first\n1.2 second\n1.2.1 deep\n2. two'), ['one', '  first', '  second', '    deep', 'two']);
  assert.deepEqual(outline('- [ ] a\n- [x] b\n- [X] c\n- [/] d\n- [-] e\n- [link] f\n☐ g\n☑ h\n[ ] i'),
    ['a [todo]', 'b [done]', 'c [done]', 'd [in_progress]', 'e [canceled]', '[link] f', 'g [todo]', 'h [done]', 'i [todo]']);
  assert.deepEqual(parseTextOutline('- [x] b').ideas[0].task, { status: 'done', priority: null, due_date: null, assignee: null });
  assert.deepEqual(outline('- a\n-\n  - b'), ['a', 'b'], 'an empty bullet adds nothing');
});

test('numbers that are not a list stay in the text', () => {
  assert.deepEqual(outline('3. May 2026\n1.5 litres\n2026 plans\n3 apples'), ['3. May 2026', '1.5 litres', '2026 plans', '3 apples']);
});

test('text under a list item is its notes, and text after the list is the section\'s', () => {
  assert.deepEqual(outline('- a\n  more\n\n  new paragraph\n  - b\n  back to a\nwrapped\n- c'),
    ['a | more\\n\\nnew paragraph\\n\\nback to a\\nwrapped', '  b', 'c']);
  assert.deepEqual(outline('# T\nintro\n- a\n\nclosing'), ['T | intro\\n\\nclosing', '  a']);
  assert.deepEqual(outline('- a\n\nplain'), ['a', 'plain']);
});

test('code, quotes, tables and properties are kept as written', () => {
  const code = '```js\nif (a) {\n  - b\n# c\n\n}\n```';
  assert.equal(parseTextOutline(`# T\n${code}\n- d`).ideas[0].description, code);
  assert.equal(parseTextOutline(`- a\n${code.replace(/^(?=.)/gm, '  ')}`).ideas[0].description, code, 'without the indentation of its item');
  assert.equal(parseTextOutline('# T\n~~~\nopen').ideas[0].description, '~~~\nopen\n~~~', 'an open block is closed');
  assert.deepEqual(outline('A\n> quoted\n| x | y |\nB'), ['A | > quoted\\n| x | y |', 'B']);
  assert.deepEqual(outline('| x |\n|---|'), ['Pasted text | | x |\\n|---|']);
  assert.deepEqual(outline('---\ntags:\n  - x\n---\n# T\ntext'), ['T | ```yaml\\ntags:\\n  - x\\n```\\n\\ntext']);
});

test('labels lose Markdown marks but no information', () => {
  assert.deepEqual(outline('**Bold** _it_ ~~old~~ `a*b*c` \\*x\\* snake_case_name __init__ 2 * 3 * 4'),
    ['Bold it old a*b*c *x* snake_case_name __init__ 2 * 3 * 4']);
  assert.deepEqual(outline('- See [docs](https://e.com/a_b_(c))'), ['See docs | See [docs](https://e.com/a_b_(c))']);
  assert.deepEqual(outline('- [[Note|shown]] https://e.com/_a_'), ['shown https://e.com/_a_ | [[Note|shown]] https://e.com/_a_']);
});

test('a line too long for a title continues in the notes', () => {
  const long = Array.from({ length: 300 }, (_, index) => `word${index}`).join(' ');
  const { ideas: [idea, next], notices } = parseTextOutline(`- ${long}\n  note\n- next`);
  assert.ok(idea.label.length <= MAX_IDEA_LABEL_LENGTH && /word\d+…$/.test(idea.label));
  assert.equal(idea.description, `${long}\n\nnote`);
  assert.equal(next.label, 'next');
  assert.match(notices[0], /One line is too long/);
  const emoji = parseTextOutline('😀'.repeat(400)).ideas[0];
  assert.ok(emoji.label.isWellFormed());
});

test('large and deep text is read quickly, without running out of stack', () => {
  const started = performance.now();
  assert.equal(outlineRows(parseTextOutline(Array.from({ length: 1500 }, (_, index) => `${' '.repeat(index)}x`).join('\n')).ideas).at(-1).depth, 1499);
  parseTextOutline('** a '.repeat(300_000));
  parseTextOutline(`# a${' '.repeat(500_000)}b`);
  parseTextOutline('- x\n'.repeat(100_000));
  assert.ok(performance.now() - started < 10_000);
});
