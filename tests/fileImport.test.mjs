import assert from 'node:assert/strict';
import test from 'node:test';
import { openDocument } from '../src/utils/importers/openDocument.mjs';
import { openZip } from '../src/utils/importers/zip.mjs';
import { layoutProject } from '../src/utils/importers/importLayout.mjs';
import { outlineTree, visibleRows } from '../src/utils/importers/previewTree.mjs';
import { FREEMIND, FREEPLANE, launchFiles, launchSheet, mindManagerFile, textFile, xmind8File, xmindFile } from './helpers/mapFiles.mjs';
import { zipFile } from './helpers/zipFile.mjs';

const LIMITS = { maxBytes: 1024 * 1024, maxPerMap: 20, maxPerNode: 5, storageBytes: 10 * 1024 * 1024, projectTextBytes: 64 * 1024 * 1024,
  allowedTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'] };
const convert = async (file, { choice = 'all', limits } = {}) => {
  const opened = await openDocument(file);
  const built = await opened.build(choice, { ...LIMITS, ...limits });
  return { ...built, format: opened.format, sheets: opened.sheets, outline: built.ideas.map(({ label, depth }) => `${'  '.repeat(depth)}${label}`),
    kinds: Object.fromEntries(built.notices.map((notice) => [notice.kind, notice])), xml: await built.opml.text() };
};
const refused = (file, message) => assert.rejects(async () => { const opened = await openDocument(file); await opened.build('all', LIMITS); }, (error) => { assert.match(error.message, message); return true; });

test('Xmind: topics, floating topics, callouts and folded branches keep their place', async () => {
  const map = await convert(xmindFile([launchSheet], launchFiles));
  assert.equal(map.format, 'Xmind');
  assert.equal(map.title, 'Product launch', 'what the map calls itself, not its file');
  assert.deepEqual(map.outline, ['Product launch', '  Research', '    Survey', '    Interviews', '    Start early', '  Design', '  Build and test', '  Budget']);
  assert.deepEqual(map.folded, [1]);
  assert.deepEqual(map.kinds.floating.items, ['“Budget”']);
  assert.deepEqual(map.kinds.callout.items, ['“Start early”']);
  assert.deepEqual(map.kinds.marker.items, ['“flag-red” in “Research”']);
  assert.equal(map.kinds['link-target'].count, 1);
  assert.deepEqual(map.kinds.details.items, ['“Research”']);
});

test('Xmind: several sheets become one project or one each', async () => {
  const sheets = [launchSheet, { title: 'Team', rootTopic: { id: 'root', title: 'People', children: { attached: [{ id: 'x', title: 'Ann' }] } } }];
  const both = await convert(xmindFile(sheets, launchFiles));
  assert.deepEqual(both.sheets, ['Launch', 'Team']);
  assert.equal(both.outline[0], 'Launch');
  assert.deepEqual(both.outline.slice(-2), ['  People', '    Ann']);
  const second = await convert(xmindFile(sheets, launchFiles), { choice: 1 });
  assert.deepEqual([second.title, ...second.outline], ['Launch – Team', 'People', '  Ann']);
});

test('Xmind 8: sheets, styles, comments and attachments are read from XML', async () => {
  const map = await convert(xmind8File());
  assert.equal(map.format, 'Xmind 8');
  assert.deepEqual(map.sheets, ['Plan', 'Shed']);
  assert.deepEqual(map.outline, ['Garden', '  Garden', '    Beds', '      North', '    plan.txt', '    Compost', '  Tools']);
  assert.match(map.xml, /Dig \*\*deep\*\*/);
  assert.match(map.xml, /Bo, 2024-03-0\d:\*\* Too wet\?/);
  assert.equal(map.xml.match(/<turbo:asset /g).length, 2);
});

test('password-protected Xmind files are named as such', async () => {
  await refused(xmindFile('\u0001\u0002garbled'), /protected with a password/);
  await refused(xmindFile([launchSheet], { 'manifest.json': '{"file-entries":{"content.json":{"encryption-data":{"checksum":"x"}}}}' }), /protected with a password/);
  await refused(zipFile([{ name: 'content.json', data: '[]', flags: 1 }], { name: 'a.xmind' }), /protected with a password/);
  await refused(xmindFile('[{"rootTopic": '), /damaged/);
  await refused(xmindFile('[{"title":"x"}]'), /no mind map/);
  await refused(zipFile({ 'content.xml': '<xmap-content><sheet>' }, { name: 'a.xmind' }), /./);
});

test('FreeMind: icons, notes, links, clouds and reminders', async () => {
  const map = await convert(textFile('Trip.mm', FREEMIND));
  assert.equal(map.format, 'FreeMind');
  assert.deepEqual(map.outline, ['Trip', '  Pack & go', '    Tent', '    Map', '  Camp site', '  Call Jo']);
  assert.deepEqual(map.folded, [1]);
  assert.deepEqual(map.kinds.marker.items, ['“ksmiletris” in “Pack & go”']);
  assert.deepEqual(map.kinds['file-link'].items, ['“Map”']);
  assert.match(map.xml, /Book \*early\*[^"]*- Lake/);
  assert.match(map.xml, /file:\/home\/me\/map\.pdf/);
  assert.match(map.xml, /\*\*phone:\*\* 555/);
});

test('Freeplane: styles, details, summaries, clones and encrypted nodes', async () => {
  const map = await convert(textFile('Course.mm', FREEPLANE));
  assert.equal(map.format, 'Freeplane');
  assert.deepEqual(map.outline, ['Course', '  Lectures', '    One', '    Two', '  \u{1F9EA} Lab', '  Two', '  x^2', '  Secret']);
  assert.deepEqual(Object.keys(map.kinds).sort(), ['clone', 'content', 'encrypted', 'floating', 'formula']);
  assert.match(map.xml, /Mondays[^"]*Bring \*\*slides\*\*/);
  assert.match(map.xml, /&quot;fill&quot;:&quot;#003366&quot;/);
  assert.match(map.xml, /&quot;kind&quot;:&quot;summary&quot;,&quot;color&quot;:&quot;default&quot;,&quot;label&quot;:&quot;Basics&quot;/);
});

test('MindManager: tasks, notes, images, attachments and relationships', async () => {
  const map = await convert(mindManagerFile());
  assert.equal(map.format, 'MindManager');
  assert.deepEqual(map.outline, ['Quarter', '  Hire', '    Post ad', '  Budget', '  Parking lot']);
  assert.deepEqual(map.folded, [1]);
  assert.match(map.xml, /&quot;due_date&quot;:&quot;2026-02-06&quot;,&quot;assignee&quot;:&quot;Ann, Raj&quot;/);
  assert.match(map.xml, /Two \*\*people\*\*/);
  assert.match(map.xml, /name="costs\.txt"/);
  assert.deepEqual(map.kinds.marker.items, ['“ArrowUp” in “Budget”']);
  assert.deepEqual(map.kinds.floating.items, ['“Parking lot”']);
});

test('attachments the server would refuse are left out by name, and the rest is imported', async () => {
  const image = (id, src) => ({ id, title: id, image: { src: `xap:resources/${src}` } });
  const sheet = { title: 'S', rootTopic: { id: 'r', title: 'Root', children: { attached: [image('ok', 'logo.png'), image('big', 'big.png'), image('odd', 'odd.svg'), image('none', 'none.png'), image('empty', 'empty.png')] } } };
  const map = await convert(xmindFile([sheet], { ...launchFiles, 'resources/big.png': Buffer.alloc(3000, 1), 'resources/odd.svg': '<svg/>', 'resources/empty.png': '' }), { limits: { maxBytes: 2000 } });
  assert.deepEqual(['file-large', 'file-type', 'file-missing', 'file-empty'].map((kind) => map.kinds[kind]?.items[0]), ['“big.png” in “big”', '“odd.svg” in “odd”', '“none.png” in “none”', '“empty.png” in “empty”']);
  assert.equal(map.xml.match(/<turbo:asset /g).length, 1);
  const full = await convert(xmindFile([sheet], launchFiles), { limits: { storageBytes: 5 } });
  assert.equal(full.kinds['file-storage'].count, 1);
});

test('files are recognized by their contents, and others refused by what they are', async () => {
  assert.equal((await openDocument(textFile('wrong.md', FREEMIND))).format, 'FreeMind');
  assert.equal((await openDocument(xmindFile([launchSheet], {}, { name: 'wrong.mm' }))).format, 'Xmind');
  const opml = '<?xml version="1.0"?>\n<!-- made by x -->\n<opml version="2.0"><head><title>T</title></head><body><outline text="A"><outline text="B"/></outline></body></opml>';
  assert.deepEqual((await openDocument(textFile('list.txt', opml))).preview, { title: 'T', ideas: [{ label: 'A', depth: 0 }, { label: 'B', depth: 1 }] });
  assert.equal((await openDocument(textFile('list.opml', '# not an outline'))).preview, null);
  await refused(zipFile({ '[Content_Types].xml': '<x/>', 'word/document.xml': '<x/>' }, { name: 'a.docx' }), /an Office document/);
  await refused(zipFile({ 'readme.txt': 'x' }), /a zip archive without a mind map/);
  await refused(textFile('a.pdf', '%PDF-1.7'), /a PDF/);
  await refused(textFile('a.json', '{"a":1}'), /a JSON file/);
  await refused(textFile('a.html', '<html><body/></html>'), /<html>/);
  await refused(textFile('a.md', '  \n'), /empty/);
  await refused(textFile('a.mm', '<map version="1.0"><node TEXT="A"></map>'), /./);
  await refused(textFile('a.mm', '<!DOCTYPE map [<!ENTITY a "aaaa">]><map version="1.0"><node TEXT="&a;"/></map>'), /./);
});

test('text in other encodings is read, with a warning when its encoding is a guess', async () => {
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('# Café\n\n- Thé', 'utf16le')]);
  const wide = await convert(textFile('a.md', utf16));
  assert.deepEqual([wide.outline, wide.kinds.characters], [['Café', '  Thé'], undefined]);
  const latin = await convert(textFile('a.txt', Buffer.from('# Caf\xe9', 'latin1')));
  assert.deepEqual([latin.outline, latin.kinds.characters.count], [['Café'], 1]);
});

test('zip archives that are damaged or hostile are refused', async () => {
  const entry = { name: 'content.json', data: JSON.stringify([launchSheet]) };
  const cases = [
    [zipFile([{ ...entry, size: 10 }]), /unpacks to more/],
    [zipFile([{ ...entry, size: 0x7fffffff }]), /too large/],
    [zipFile([{ ...entry, crc: 1 }]), /checksum/],
    [zipFile([{ ...entry, method: 14 }]), /kind of compression/],
    [zipFile([entry, entry]), /two files named/],
    [zipFile([entry, { name: 'x', data: 'x', offset: 0 }]), /overlap/],
    [zipFile([entry], { count: 0xffff }), /zip64/],
    [zipFile([entry], { count: 9 }), /broken/],
    [zipFile([entry], { directoryOffset: 9_000_000 }), /incomplete/]
  ];
  for (const [file, message] of cases) await refused(file, message);
  const whole = zipFile([entry]);
  await refused(new File([whole.slice(0, whole.size - 30)], 'cut.xmind'), /damaged/);
  // Paths out of the archive are never read; a comment after the end is allowed.
  const archive = await openZip(zipFile([{ name: '../content.json', data: 'x' }, { name: 'C:\\content.json', data: 'x' }, { name: 'a\\b.txt', data: 'x', stored: true }], { comment: 'made by hand' }));
  assert.deepEqual(archive.names, ['a/b.txt']);
  assert.equal(Buffer.from(await archive.read('a/b.txt', 10)).toString(), 'x');
});

test('a browser that cannot unpack zip files is told so', async (t) => {
  const { DecompressionStream } = globalThis;
  globalThis.DecompressionStream = class { constructor() { throw new TypeError('Unsupported'); } };
  t.after(() => { globalThis.DecompressionStream = DecompressionStream; });
  await refused(xmindFile([launchSheet]), /browser cannot open compressed map files/);
});

test('deep and large maps convert without overflowing the stack', async () => {
  const deep = await convert(textFile('deep.mm', `<map version="1.0">${'<node TEXT="n">'.repeat(4900)}${'</node>'.repeat(4900)}</map>`));
  assert.equal(deep.ideas.at(-1).depth, 4899);
  await refused(textFile('deeper.mm', `<map version="1.0">${'<node TEXT="n">'.repeat(6000)}${'</node>'.repeat(6000)}</map>`), /levels/);
  const wide = await convert(textFile('wide.md', Array.from({ length: 30_000 }, (_, index) => `${'  '.repeat(index % 4)}- Idea ${index}`).join('\n')));
  assert.equal(wide.ideas.length, 30_001);
  await refused(textFile('huge.md', '- a\n'.repeat(140_000)), /131,072 ideas/);
});

test('the layout keeps every idea clear of the others', () => {
  const data = {};
  const ideas = [{ parent: -1, depth: 0, label: 'Root', data }];
  for (let branch = 0; branch < 6; branch++) {
    const parent = ideas.push({ parent: 0, depth: 1, label: `Branch ${branch}`, data }) - 1;
    for (let leaf = 0; leaf < branch; leaf++) ideas.push({ parent, depth: 2, label: `Leaf ${leaf}`, data });
  }
  const places = layoutProject(ideas);
  assert.equal(places.length, ideas.length);
  for (const [index, a] of places.entries()) for (const b of places.slice(index + 1)) assert.ok(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 60, JSON.stringify([a, b]));
});

test('a large map with folded branches opens with what it shows close together', () => {
  const data = {};
  const build = (leaves) => {
    const ideas = [{ parent: -1, depth: 0, label: 'Root', data }], folded = [];
    for (let branch = 0; branch < 6; branch++) {
      const parent = ideas.push({ parent: 0, depth: 1, label: `Branch ${branch}`, data }) - 1;
      folded.push(parent);
      for (let leaf = 0; leaf < leaves; leaf++) ideas.push({ parent, depth: 2, label: `Leaf ${leaf}`, data });
    }
    return { ideas, folded };
  };
  const large = build(900);
  const places = layoutProject(large.ideas, large.folded);
  const main = large.folded.map((index) => places[index]);
  for (const place of main) assert.ok(Math.abs(place.x) < 1000 && Math.abs(place.y) < 1000, JSON.stringify(place));
  for (const [index, a] of main.entries()) for (const b of main.slice(index + 1)) assert.ok(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 60);
  // What a branch hides lies outside it, centered beside it, and in order.
  const [parent] = large.folded, kids = places.slice(parent + 1, parent + 901);
  assert.ok(kids.every((kid, index) => Math.abs(kid.x) > Math.abs(places[parent].x) + 200 && (!index || kid.y >= kids[index - 1].y + 60)));
  assert.ok(Math.abs((kids[0].y + kids.at(-1).y) / 2 - places[parent].y) <= 1);

  const small = build(3);
  assert.deepEqual(layoutProject(small.ideas, small.folded), layoutProject(small.ideas), 'a map that fits keeps room for what is folded');
});

test('the preview tree knows places and sizes and hides collapsed ideas', () => {
  const ideas = [0, 1, 2, 2, 1].map((depth, index) => ({ label: String(index), depth }));
  const tree = outlineTree(ideas);
  assert.deepEqual(tree, { parent: [-1, 0, 1, 1, 0], position: [1, 1, 1, 2, 2], setSize: [1, 2, 2, 2, 2], size: [4, 2, 0, 0, 0] });
  assert.deepEqual(visibleRows(ideas, tree, new Set([1])), [0, 1, 4]);
});
