import assert from 'node:assert/strict';
import test from 'node:test';
import { noteParser, readInlineMath } from '../src/utils/noteMarkdown.mjs';
import { eachTextLine, findHeading, headingSlug, openFence, parseImageText, stripComments } from '../src/utils/markdownSyntax.mjs';
import { activePresetId, normalizeUiSettings, presetSettings } from '../src/utils/uiSettings.mjs';

const names = (text) => { const found = []; noteParser.parse(text).iterate({ enter: (node) => { found.push([node.name, text.slice(node.from, node.to)]); } }); return found; };
const all = (text, name) => names(text).filter((entry) => entry[0] === name).map((entry) => entry[1]);

test('math needs its dollar signs on the text, so prices stay text', () => {
  assert.deepEqual(all('Area $\\pi r^2$ and $$x$$ here', 'InlineMath'), ['$\\pi r^2$', '$$x$$']);
  for (const text of ['$5 and $10', 'from $5/$10', '$ x $', 'a \\$x\\$ b', '`$x$`']) assert.deepEqual(all(text, 'InlineMath'), [], text);
  assert.equal(readInlineMath('$a\\$b$').tex, 'a\\$b');
  assert.deepEqual(all('$$\na\n\nb\n$$\nafter', 'MathBlock'), ['$$\na\n\nb\n$$']);
  assert.deepEqual(all('$$\nnever closed', 'MathBlock'), ['$$\nnever closed']);
  assert.deepEqual(all('- item\n  $$\n  q\n  $$\n- next', 'ListItem').length, 2);
});

test('footnotes parse as references, inline notes and definitions', () => {
  const text = 'One[^1], two[^long-name] and ^[an *inline* note].\n\n[^1]: First\n[^long-name]: Second **bold**';
  assert.deepEqual(all(text, 'FootnoteReference'), ['[^1]', '[^long-name]']);
  assert.deepEqual(all(text, 'InlineFootnote'), ['^[an *inline* note]']);
  assert.deepEqual(all(text, 'FootnoteDefinition'), ['[^1]: First', '[^long-name]: Second **bold**']);
  assert.deepEqual(all('[label]: https://example.test', 'LinkReference').length, 1, 'link addresses are not footnotes');
});

test('fences of either kind close only with their own mark', () => {
  assert.deepEqual(openFence('```js title'), { char: '`', length: 3, info: 'js title' });
  assert.equal(openFence('```inline``` code'), null);
  const outside = [];
  eachTextLine(['a', '~~~', '```', 'code', '~~~', 'b', '````', '```', '````', '> ```', '> x', '> ```', 'c'], (line) => outside.push(line));
  assert.deepEqual(outside, ['a', 'b', 'c']);
  assert.deepEqual(stripComments(['~~~', '%%kept%%', '~~~', 'x%%gone%%']), ['~~~', '%%kept%%', '~~~', 'x']);
});

test('image sizes need a bar, so names ending in digits stay names', () => {
  assert.deepEqual(parseImageText('Photo|300'), { alt: 'Photo', width: 300, height: null });
  assert.deepEqual(parseImageText('Photo|300x200'), { alt: 'Photo', width: 300, height: 200 });
  for (const alt of ['Photo 2024', '100', 'a|b']) assert.equal(parseImageText(alt).width, null, alt);
});

test('links find headings by their text or anchor', () => {
  const headings = [{ text: 'Next Steps' }, { text: 'What’s new? (2026)' }];
  assert.equal(headingSlug('What’s new? (2026)'), 'whats-new-2026');
  assert.equal(findHeading(headings, 'next-steps'), headings[0]);
  assert.equal(findHeading(headings, 'next steps'), headings[0]);
  assert.equal(findHeading(headings, 'What%E2%80%99s%20new%3F%20(2026)'), headings[1]);
  assert.equal(findHeading(headings, 'gone'), null);
});

test('look presets keep how notes open', () => {
  const chosen = normalizeUiSettings({ newNoteView: 'source', noteView: 'last' });
  const compact = presetSettings('compact', chosen);
  assert.deepEqual([compact.newNoteView, compact.noteView, activePresetId(compact)], ['source', 'last', 'compact']);
  assert.equal(presetSettings('unknown', chosen), null);
  assert.deepEqual([normalizeUiSettings({ newNoteView: 'reading', noteView: 'x' })].map((s) => [s.newNoteView, s.noteView]), [['live', 'reading']]);
});
