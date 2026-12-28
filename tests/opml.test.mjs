import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { brand } from '../shared/branding.mjs';
const require = createRequire(import.meta.url);
const server = require('../server/opml');
// Whole documents instead of the pieces that transfers stream.
const opml = { ...server, encode: (...input) => [...server.encode(...input)].join(''), decode: (bytes, ...rest) => server.decode([bytes], ...rest) };
const limits = { maxBytes: 1024, maxPerMap: 2 };
const document = (body, head = '<title>Imported</title>', version = '2.0') =>
  Buffer.from(`<opml version="${version}" xmlns:t="${opml.NAMESPACE}"><head>${head}</head><body>${body}</body></opml>`);

test('standard OPML handles entities, CDATA, Unicode, notes, links and ordered forests', () => {
  const fallback = opml.decode(document(`<outline text="${'x'.repeat(199)}🗺"/>`, ''), limits);
  assert.equal(fallback.title, 'x'.repeat(199), 'a truncated title never splits a Unicode character');
  for (const version of ['1.0', '1.1', '2.0']) {
    const parsed = opml.decode(document('<outline text="R&amp;D 🗺" _note="one&#10;two"><outline text="Child" url="https://example.com/"/></outline><outline text="Second"/>', '<title><![CDATA[Plan & <review>]]></title>', version), limits);
    assert.equal(parsed.title, 'Plan & <review>');
    assert.deepEqual(parsed.nodes.map((node) => node.label), ['R&D 🗺', 'Child', 'Second']);
    assert.equal(parsed.nodes[0].description, 'one\ntwo');
    assert.equal(parsed.nodes[1].description, 'https://example.com/');
    assert.equal(parsed.nodes[1].parent, parsed.nodes[0].id);
    assert.equal(parsed.nodes[2].parent, null);
  }
});

test('malformed XML, external entities, invalid shape and bounded resource use fail closed', () => {
  for (const source of [
    '<html/>', '<opml version="3.0"><head/><body><outline text="x"/></body></opml>',
    '<opml version="2.0"><body><outline text="x"/></body></opml>',
    '<opml version="2.0"><head/><body/></opml>',
    '<!DOCTYPE opml [<!ENTITY x SYSTEM "file:///etc/passwd">]><opml version="2.0"><head/><body><outline text="&x;"/></body></opml>',
    document('<outline text="x" text="y"/>'), document('<outline text="&unknown;"/>'),
    document('<outline text="x"></body>'),
    document('<outline text="x"/><head/>'), document('<outline text="x"/>', '<title>A</title><title>B</title>'),
    document('<outline text="x" t:id="same"/><outline text="y" t:id="same"/>'),
    document('<outline text="x" t:data="[]"/>'), document('<outline text="x" t:data="{bad}"/>'),
    document('<outline text="x"/>', '<t:project version="99">{}</t:project>'),
    Buffer.from([0xff, 0xfe])
  ]) assert.throws(() => opml.decode(Buffer.from(source), limits), { status: 400 });
  assert.throws(() => opml.decode(document('<outline text="x">'.repeat(5000) + '</outline>'.repeat(5000)), limits), { status: 413 });
  assert.throws(() => opml.decode(document('<outline text="x"/>'.repeat(opml.MAX_NODES + 1)), limits), { status: 413, message: /more than 131,072 ideas/ });
});

test('a document of any size is written and read in pieces', () => {
  const note = 'Zażółć 🗺 '.repeat(5000);
  const graph = { map: { title: 'Large', description: '', root_node_id: 'root', last_edited_node_id: 'root', tour_stops: '[]' },
    nodes: Array.from({ length: 300 }, (_, i) => ({ id: i ? `n${i}` : 'root', label: `${i}`, description: note, asset_ids: i ? [] : ['large'], images: [], task: null })), edges: [] };
  const file = Buffer.alloc(1_000_001, 7);
  const pieces = [...server.encode(graph, [{ id: 'large', name: 'large.bin' }], () => file)];
  assert.ok(Math.max(...pieces.map((piece) => piece.length)) <= 1024 * 1024, 'no piece holds the whole document');
  const bytes = Buffer.from(pieces.join(''));
  assert.ok(bytes.length > 10 * 1024 * 1024, 'larger than 1.1.26 could export');
  // Odd sizes split characters, tags and base64 groups between chunks.
  const chunks = [];
  for (let start = 0; start < bytes.length; start += 99_991) chunks.push(bytes.subarray(start, start + 99_991));
  const decoded = server.decode(chunks, { maxBytes: 2_000_000, maxPerMap: 1 });
  assert.equal(decoded.nodes.length, 300);
  assert.ok(decoded.nodes.every((node) => node.description === note));
  assert.ok(decoded.files[0].read().equals(file));
});

test('namespaced attachment decoding rejects ambiguity, corrupt base64 and quotas', () => {
  const file = (id, data = 'aGVsbG8=') => `<t:asset id="${id}" name="notes.txt" encoding="base64">${data}</t:asset>`;
  const parse = (files, config = limits) => opml.decode(document('<outline text="x"/>', `<t:assets>${files}</t:assets>`), config);
  assert.equal(parse(file('a')).files[0].read().toString(), 'hello');
  for (const data of ['aGVsbG8', 'aGVsbG8?', 'aGVsbG9=', '', '====', 'a===']) {
    assert.throws(() => parse(file('a', data)), { status: 400 });
  }
  assert.throws(() => parse(file('a') + file('a')), { status: 400 });
  assert.throws(() => parse(file('a') + file('b') + file('c')), { status: 413 });
  assert.throws(() => parse(file('a'), { ...limits, maxBytes: 1 }), { status: 413 });
});

test('export uses tree order, ignores cross-links for nesting and escapes every XML field', () => {
  const label = 'Quotes " \' < & > 🗺\n\t';
  const graph = {
    map: { title: label, description: 'Description', root_node_id: 'root', last_edited_node_id: 'b', tour_stops: '[]' },
    nodes: ['root', 'a', 'b', 'outside'].map((id) => ({ id, label: id === 'root' ? label : id, description: 'line\r\nline\t<xml>', asset_ids: [], images: [], task: null })),
    edges: [
      { source_node_id: 'root', target_node_id: 'a', kind: 'hierarchy', sort_order: 1 },
      { source_node_id: 'root', target_node_id: 'b', kind: 'hierarchy', sort_order: 0 },
      { source_node_id: 'outside', target_node_id: 'b', kind: 'cross_link', label: 'See & review' }
    ]
  };
  const encoded = opml.encode(graph, [{ id: 'file', name: 'résumé & notes.txt', size: 4 }], () => Buffer.from([0, 255, 1, 128]));
  const parsed = opml.decode(Buffer.from(encoded), limits);
  assert.deepEqual(parsed.nodes.map((node) => node.id), ['root', 'b', 'a', 'outside']);
  assert.equal(parsed.nodes[0].label, label);
  assert.equal(parsed.nodes[0].description, 'line\r\nline\t<xml>');
  assert.equal(parsed.metadata.cross_links[0].label, 'See & review');
  assert.deepEqual(parsed.files[0].read(), Buffer.from([0, 255, 1, 128]));
});

test('characters XML cannot hold never block an export and return on import', () => {
  const hostile = 'bell\u0007 nul\0 half\ud83d end\ufffe\uffff esc\u001b tab\t del\u007f 🗺';
  const readable = 'bell� nul� half� end�� esc� tab\t del\u007f 🗺';
  const graph = {
    map: { title: `T${hostile}`, description: hostile, root_node_id: 'root', last_edited_node_id: 'root', tour_stops: JSON.stringify([{ id: 's', node_id: 'root', kind: 'node', title: '', notes: hostile }]) },
    nodes: [{ id: 'root', label: hostile, description: `# ${hostile}`, asset_ids: [], images: [], task: null }, { id: 'plain', label: 'Plain', description: '', asset_ids: [], images: [], task: null }], edges: []
  };
  const altered = [];
  const encoded = opml.encode(graph, [{ id: 'file', name: `a${'\ufffe'}.txt`, size: 1 }], () => Buffer.from('x'), altered);
  assert.deepEqual(altered, [{ label: graph.nodes[0].label }]);
  assert.ok(encoded.includes(`text="${readable.replace('\t', '&#9;')}"`), 'other apps can read the rest of the text');
  const decoded = opml.decode(Buffer.from(encoded), limits);
  assert.equal(decoded.title, `T${hostile}`);
  assert.equal(decoded.metadata.description, hostile);
  assert.equal(decoded.metadata.tour_stops[0].notes, hostile);
  assert.equal(decoded.nodes[0].label, hostile);
  assert.equal(decoded.nodes[0].description, `# ${hostile}`);
  const edited = opml.decode(Buffer.from(encoded.replace('text="bell', 'text="Edited elsewhere, bell')), limits);
  assert.equal(edited.nodes[0].label, `Edited elsewhere, ${readable}`, 'an edit made in another app wins over the kept original');
});

test('outlines from other apps import with every word kept and each adjustment recorded', () => {
  const long = `${'word '.repeat(150)}🗺 end`;
  const title = `Plan ${'t'.repeat(300)}`;
  const parsed = opml.decode(document(`<outline text="${long}" _note="Own note" _complete="true" type="rss"><outline/><outline title="From title"/><outline text="Same" title="Same" _note="Same"/><outline text="Site" title="Site name" description="About" xmlUrl="https://example.com/feed"/></outline>
    <outline text="Huge" _note="${'n'.repeat(2_000_000)}🗺tail"><outline text="Child"/></outline>`, `<title>${title}</title>`), limits);
  const [first, empty, titled, same, site, huge, rest, child] = parsed.nodes;
  assert.ok(first.label.length <= 512 && first.label.endsWith('…'));
  assert.equal(first.description, `${long}\n\nOwn note`);
  assert.equal(empty.label, 'Untitled idea');
  assert.equal(titled.label, 'From title');
  assert.equal(same.description, 'Same');
  assert.equal(site.description, 'Site name\n\nAbout\n\nhttps://example.com/feed');
  assert.equal(huge.description + rest.description, `${'n'.repeat(2_000_000)}🗺tail`);
  assert.deepEqual([rest.label, rest.parent, child.parent], ['Huge (continued)', huge.id, huge.id]);
  assert.ok(parsed.title.length <= 200);
  assert.equal(parsed.longTitle, title);
  assert.deepEqual({ ...parsed.adjusted, ignored: [...parsed.adjusted.ignored] },
    { shortened: [first.label], unnamed: ['Untitled idea'], continued: ['Huge'], ignored: ['_complete'] });
});

test('a file of another kind is named, with what to do instead', () => {
  const zip = (name) => Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(22), Buffer.from([name.length, 0, 0, 0]), Buffer.from(name)]);
  for (const [source, kind] of [
    [zip('content.json'), 'an Xmind file'], [zip('word/document.xml'), 'an Office document'], [zip('a.txt'), 'a zip archive'],
    ['# Notes\n\n- one', 'plain text or Markdown'], ['[[Link]] first', 'plain text or Markdown'], ['{"nodes": []}', 'a JSON file'],
    ['\ufeff<map version="1.0"><node/></map>', 'a FreeMind or Freeplane map'], ['<!-- x --><html><body/></html>', 'a web page'],
    ['%PDF-1.7', 'a PDF'], [Buffer.from('<opml/>', 'utf16le'), 'not a text file'], ['  \n', 'empty']
  ]) {
    assert.throws(() => opml.decode(Buffer.from(source), limits), (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.message, `This file is ${kind}. This server imports OPML. Import project in ${brand.name} also opens Xmind, Markdown, FreeMind, Freeplane and MindManager files by their usual names.`);
      return true;
    });
  }
  assert.throws(() => opml.decode(document('<outline text="a & b"/>'), limits), /line 1/);
});
