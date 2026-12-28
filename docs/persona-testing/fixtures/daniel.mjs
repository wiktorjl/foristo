/* global process, console */
// Daniel's files: last year's Coggle map, exported as FreeMind (.mm).
// Usage: node docs/persona-testing/fixtures/daniel.mjs <output-folder>
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node daniel.mjs <output-folder>');
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

const escapeAttr = (value) => String(value)
  .replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapeText = (value) => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

let nextId = 1;
const node = (title, children = [], extra = '') => {
  const id = `ID_${nextId++}`;
  const kids = children.map((child) => node(...child)).join('\n');
  return `<node ID="${id}" TEXT="${escapeAttr(title)}">${extra}${kids}</node>`;
};

const tree = [
  'Causes of the First World War',
  [
    ['1871-1888: A new balance of power', [
      ['1871: German Empire proclaimed at Versailles'],
      ['1879: Dual Alliance: Germany and Austria-Hungary'],
    ]],
    ['1890-1904: Alliances harden', [
      ['1890: Bismarck dismissed; Russia treaty not renewed'],
      ['1894: Franco-Russian Alliance'],
      ['1904: Entente Cordiale: Britain and France'],
    ]],
    ['1905-1913: Crises and rivalry', [
      ['1905-06: First Moroccan Crisis'],
      ['1907: Anglo-Russian Entente completes Triple Entente'],
      ['1911: Second Moroccan Crisis at Agadir'],
    ]],
    ['1914: The July Crisis', [
      ['28 Jun: Franz Ferdinand assassinated at Sarajevo'],
      ['23 Jul: Austria-Hungary sends ultimatum to Serbia'],
      ['28 Jul: Austria-Hungary declares war on Serbia'],
      ['30 Jul: Russia orders general mobilisation'],
      ['1 Aug: Germany declares war on Russia'],
      ['3 Aug: Germany declares war on France'],
      ['4 Aug: Germany invades Belgium; Britain declares war on Germany'],
    ]],
  ],
  `<richcontent TYPE="NOTE"><html><head/><body><p>${escapeText("Chase Riley's absence slip with the office before Tuesday.")}</p></body></html></richcontent>`,
];

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<map version="1.0.1">
<!-- Last year's Coggle map, exported as FreeMind. -->
${node(...tree)}
</map>
`;

const file = path.join(out, 'Causes-of-the-First-World-War.mm');
fs.writeFileSync(file, xml, 'utf8');
console.log(`Wrote ${file}`);
console.log('20 ideas: 1 central idea, 4 main branches, 15 events; 1 private note on the central idea.');
