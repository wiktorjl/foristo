const zlib = require('node:zlib');
const { compareSiblings, forestRoots } = require('../shared/hierarchy.mjs');
const { assetLinks, replaceAssetLinks } = require('../shared/assetLinks.mjs');
const { httpError } = require('../shared/errors.mjs');
const { groupLines, inline, noteText, taskDetails } = require('./markdownExport');

// A project as a zip of Markdown files: a file for each idea, named like it, and
// a folder of the same name for the ideas below it. The app opens such a zip
// again (src/utils/importers/notesFolder.mjs), and so do Obsidian and others.

const MAX_FILES = 60_000; // A plain zip holds 65,535.
const MAX_ZIP_BYTES = 0xf0000000; // And 4 GB.
const MAX_NAME_LENGTH = 80;
const ATTACHMENTS = 'attachments';
// 1 January 2000: the same project always gives the same file.
const DATE = (20 << 9) | (1 << 5) | 1;
const UTF8_NAMES = 1 << 11;

/** A title as a file name that Windows, macOS, Linux and [[links]] all accept. */
function noteFileName(title) {
  const name = Array.from(String(title ?? '').replace(/[\u0000-\u001f\u007f/\\<>:"|?*#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, MAX_NAME_LENGTH).join('')
    .toWellFormed().replace(/^\.+|[. ]+$/g, '').trim() || 'Untitled idea';
  return /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}_` : name;
}

// Names already used in one folder, whatever their letter case.
function uniqueNames(...reserved) {
  const used = new Set(reserved);
  return (name, extension = '') => {
    let unique = name;
    for (let count = 2; used.has(unique.toLowerCase()); count++) unique = `${name} ${count}`;
    used.add(unique.toLowerCase());
    return `${unique}${extension}`;
  };
}

// Yields a zip archive of { path, bytes }, in pieces.
function* zip(entries) {
  const directory = [];
  let offset = 0;
  for (const { path, bytes } of entries) {
    const name = Buffer.from(path);
    const deflated = zlib.deflateRawSync(bytes);
    const packed = deflated.length < bytes.length ? deflated : bytes;
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(UTF8_NAMES, 2);
    fields.writeUInt16LE(packed === deflated ? 8 : 0, 4);
    fields.writeUInt16LE(DATE, 8);
    fields.writeUInt32LE(zlib.crc32(bytes), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(bytes.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('504b01021400', 'hex'), fields, place, name);
    offset += 30 + name.length + packed.length;
    if (directory.length / 4 > MAX_FILES || offset > MAX_ZIP_BYTES) throw httpError(413, 'This project is too large for a folder of notes. Export it as OPML.');
    yield Buffer.concat([Buffer.from('504b0304', 'hex'), fields, name]);
    yield packed;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 4, 8);
  end.writeUInt16LE(directory.length / 4, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  yield list;
  yield end;
}

const linkKey = (text) => text.trim().toLowerCase();
const address = (path) => path.split('/').map((part) => encodeURIComponent(part).replace(/[()]/g, (char) => (char === '(' ? '%28' : '%29'))).join('/');

// Every idea with the path of its file: { id, path, name, folder, depth }.
function places(graph) {
  const children = new Map();
  for (const edge of graph.edges.filter((edge) => edge.kind === 'hierarchy').sort(compareSiblings)) {
    if (!children.has(edge.source_node_id)) children.set(edge.source_node_id, []);
    children.get(edge.source_node_id).push(edge.target_node_id);
  }
  const top = noteFileName(graph.map.title);
  const names = uniqueNames(ATTACHMENTS);
  const placed = new Map();
  // The ideas below the main one are at the top, not in a folder with its name.
  const stack = forestRoots(graph.nodes, graph.edges, graph.map.root_node_id).reverse()
    .map(({ id }) => ({ id, folder: top, names, inside: id === graph.map.root_node_id ? { folder: top, names } : null }));
  while (stack.length) {
    const { id, folder, names: unique, inside } = stack.pop();
    const node = graph.read(id);
    if (placed.has(id) || !node) throw httpError(400, 'The project hierarchy cannot be exported.');
    const name = unique(noteFileName(node.label));
    const below = children.get(id) || [];
    placed.set(id, { id, label: node.label, name, folder, path: `${folder}/${name}.md`, isFolder: below.length > 0 });
    const next = inside ?? { folder: `${folder}/${name}`, names: uniqueNames() };
    for (const child of below.slice().reverse()) stack.push({ id: child, ...next });
  }
  if (placed.size !== graph.nodes.length) throw httpError(400, 'The project hierarchy cannot be exported.');
  return { top, placed };
}

/**
 * Yields the zip in pieces. graph: { map, nodes, edges, read }, where read(id)
 * gives a whole idea. readFile gives a file's bytes, or null when it is missing.
 */
function* encode(graph, files, readFile) {
  const { top, placed } = places(graph);
  const attachmentNames = uniqueNames();
  const attachments = new Map(files.map((file) => {
    const [, name, extension] = /^(.*?)(\.[^.]{1,10})?$/s.exec(file.name);
    return [file.id, { file, path: `${top}/${ATTACHMENTS}/${attachmentNames(noteFileName(name), extension ?? '')}` }];
  }));
  // Links name notes by their title; where the file is called something else, by that.
  const renamed = new Map();
  for (const { label, name } of placed.values()) if (!renamed.has(linkKey(label))) renamed.set(linkKey(label), name);
  const link = (id) => { const { name, label } = placed.get(id); return `[[${name}${name === label ? '' : `|${inline(label)}`}]]`; };
  const withLinks = (text) => text.replace(/(!?)\[\[([^[\]|#^]+)([#^][^[\]|]*)?(\|[^[\]]*)?\]\]/g, (whole, bang, target, heading = '', label = '') => {
    const name = renamed.get(linkKey(target));
    return !name || linkKey(name) === linkKey(target) ? whole : `${bang}[[${name}${heading}${label || `|${target.trim()}`}]]`;
  });
  const connections = new Map();
  for (const edge of graph.edges) {
    if (edge.kind !== 'cross_link' || !placed.has(edge.source_node_id) || !placed.has(edge.target_node_id)) continue;
    if (!connections.has(edge.source_node_id)) connections.set(edge.source_node_id, []);
    connections.get(edge.source_node_id).push(`- ${link(edge.target_node_id)}${edge.label ? ` (${inline(edge.label)})` : ''}`);
  }

  yield* zip((function* entries() {
    for (const place of placed.values()) {
      const node = graph.read(place.id);
      const up = '../'.repeat(place.folder.split('/').length - 1);
      const relative = (id) => attachments.has(id) ? `${up}${address(attachments.get(id).path.slice(top.length + 1))}` : undefined;
      const note = node.description || '';
      const inText = assetLinks(note);
      const details = [node.is_starred ? 'Starred' : '', ...taskDetails(node.task)].filter(Boolean);
      const listed = (node.asset_ids || []).filter((id) => attachments.has(id) && !inText.has(id))
        .map((id) => `[${inline(node.attachment_labels?.[id] || attachments.get(id).file.name)}](${relative(id)})`);
      const after = [
        details.length ? `*${details.join(' · ')}*` : '',
        ...[...groupLines(node, graph.read)].map((line) => line.trim()),
        listed.length ? `**Files:** ${listed.join(', ')}` : '',
        connections.has(place.id) ? `**Connected to:**\n\n${connections.get(place.id).join('\n')}` : ''
      ].filter(Boolean).join('\n\n');
      // The folder already stands for an idea that holds nothing else.
      if (!note.trim() && !after && place.isFolder && place.id !== graph.map.root_node_id) continue;
      const text = withLinks(replaceAssetLinks(note, relative));
      yield { path: place.path, bytes: Buffer.from(after ? `${text.trim() ? `${noteText(text)}\n\n` : ''}${after}\n` : text) };
    }
    for (const { file, path } of attachments.values()) {
      const bytes = readFile(file);
      if (!bytes) continue;
      yield { path, bytes };
    }
  })());
}

module.exports = { encode, noteFileName };
