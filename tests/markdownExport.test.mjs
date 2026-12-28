import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { parser } from '@lezer/markdown';
const require = createRequire(import.meta.url);
const { encode } = require('../server/markdownExport');
const markdown = { encode: (...input) => [...encode(...input)].join('') };

const idea = (id, label, description = '', extra = {}) => ({ id, label, description, asset_ids: [], images: [], attachment_labels: {}, task: null, ...extra });
const graphOf = (nodes, parents = {}) => ({ map: { title: 'Project', description: '', root_node_id: nodes[0].id }, nodes,
  edges: nodes.slice(1).map((node, index) => ({ kind: 'hierarchy', source_node_id: parents[node.id] ?? nodes[0].id, target_node_id: node.id, sort_order: index })) });
// The headings that belong to the document itself, not to a quote or list in it.
const headings = (source) => {
  const found = [];
  for (let node = parser.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name.startsWith('ATXHeading')) found.push(source.slice(node.from, node.to));
  }
  return found;
};

test('a block a note leaves open does not swallow the ideas after it', () => {
  for (const note of ['Run:\n\n```bash\nnpm ci', '~~~~\ncode\n~~~', '  ````md\n```\ninner\n```', '<!-- todo', '<pre>\nx', '<script>\nlet a;', '<?php', '```\na\n```\n\n```',
    '- item\n  ```\n  code', '- item\n  ```\n  code\n\nText\n\n```js\nopen', '> ```\n> quoted', '1. one\n   - two\n     ```\n     deep\n\n```\nopen']) {
    const text = markdown.encode(graphOf([idea('root', 'Root'), idea('a', 'Setup', note), idea('b', 'Deploy')]), []);
    assert.equal(headings(text).at(-1), '### Deploy', JSON.stringify(note));
    assert.ok(text.includes(note), 'the note itself is unchanged');
  }
  const closed = '```\na\n```\n\n- x\n  ```\n  y\n  ```\n\n<!-- c -->\nend';
  assert.ok(markdown.encode(graphOf([idea('root', 'Root', closed)]), []).endsWith(`${closed}\n\n`), 'nothing is added to finished blocks');
  assert.ok(markdown.encode(graphOf([idea('root', 'Root', '\n    indented code')]), []).includes('\n\n    indented code'));
});

test('any mix of blocks leaves the next idea a heading', () => {
  const lines = ['```', '```js', '~~~', '~~~~', '  ```', '   ~~~', '    ```', '- item', '- ```', '  - nested', '    text', '1. one', '   ```', '> quote', '> ```', '', '', 'text', '<!-- c', '-->', '<pre>', '</pre>', '# own', '---', '-     x'];
  let seed = 7;
  const random = (limit) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * limit); };
  for (let round = 0; round < 20000; round++) {
    const note = Array.from({ length: 1 + random(9) }, () => lines[random(lines.length)]).join('\n');
    const text = markdown.encode(graphOf([idea('root', 'Root', note), idea('b', 'Next idea')]), []);
    assert.equal(headings(text).at(-1), '### Next idea', JSON.stringify(note));
  }
});

test('ideas below the last heading level name the ideas above them', () => {
  const nodes = Array.from({ length: 14 }, (_, level) => idea(`n${level}`, `L${level}`));
  const parents = Object.fromEntries(nodes.slice(1).map((node, index) => [node.id, `n${index}`]));
  const found = headings(markdown.encode(graphOf(nodes, parents), []));
  assert.deepEqual(found.slice(1, 8), ['## L0', '### L1', '#### L2', '##### L3', '###### L4', '###### L4 › L5', '###### L4 › L5 › L6']);
  assert.equal(found.at(-1), '###### … › L7 › L8 › L9 › L10 › L11 › L12 › L13');
});

test('images in notes are named instead of linked to a private address', () => {
  const id = `asset_${'a'.repeat(32)}`;
  const gone = `asset_${'b'.repeat(32)}`;
  const text = markdown.encode(graphOf([idea('root', 'Root', `![pasted](turbo-asset://${id})\n![lost](turbo-asset://${gone})`)]), [{ id, name: 'pasted (1).png' }]);
  assert.match(text, /!\[pasted\]\(pasted%20%281%29\.png\)/);
  assert.match(text, /\*\*Files:\*\* pasted \(pasted \(1\)\.png\), lost \(missing file\)/);
});
