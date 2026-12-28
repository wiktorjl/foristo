const { SaxesParser } = require('saxes');
const { compareSiblings, forestRoots } = require('../shared/hierarchy.mjs');
const { IDEA_OPML_DATA_FIELDS, MAX_IDEA_LABEL_LENGTH, MAX_IDEA_DESCRIPTION_LENGTH } = require('../shared/ideaFields.mjs');
const { httpError } = require('../shared/errors.mjs');
const { OPML_NAMESPACE: NAMESPACE, OPML_MAX_IDEAS: MAX_NODES, OPML_MAX_CROSS_LINKS: MAX_CROSS_LINKS, OPML_MAX_DEPTH: MAX_DEPTH,
  OPML_TOO_MANY_IDEAS: TOO_MANY_IDEAS, xml, xmlText, xmlJson } = require('../shared/opml.mjs');
const { describeFile, describeRoot } = require('./fileKinds');
const { brand } = require('../shared/branding.mjs');

// The limits bound what an import may hold in memory.
const MAX_ELEMENTS = 1_000_000;
// Files are encoded in pieces, a multiple of 3 bytes so that only the last piece
// has base64 padding.
const BASE64_PIECE_BYTES = 3 * 256 * 1024;
const MAX_TITLE_LENGTH = 200;
// Outline attributes that the app reads, or that say nothing beyond them.
const KNOWN_ATTRIBUTES = new Set(['text', 'title', '_note', 'note', 'description', 'url', 'xmlUrl', 'htmlUrl', 'type', 'version', 'xmlns']);
function invalid(message, status = 400) { throw httpError(status, message); }
// The original of a text that was exported with replacements, unless another
// app has changed the text since.
const original = (exact, readable) => (typeof exact === 'string' && xmlText(exact) === readable ? exact : readable);
function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${name} must be an object.`);
  return value;
}
function refuseKind(kind) {
  invalid(`This file is ${kind}. This server imports OPML. Import project in ${brand.name} also opens Xmind, Markdown, FreeMind, Freeplane and MindManager files by their usual names.`);
}
function json(value, name) {
  try { return object(JSON.parse(value), name); } catch (error) {
    if (error.status) throw error;
    invalid(`Invalid ${name} JSON in OPML.`);
  }
}
function text(value, max, name) {
  if (typeof value !== 'string' || value.length > max) invalid(`${name} must be text of at most ${max} characters.`);
  return value;
}

// The longest start of a text that fits, without splitting a character.
const clip = (value, max) => value.slice(0, max).replace(/[\ud800-\udbff]$/, '');
// Outlines from other apps may hold more text in a title than an idea can. The
// title is shortened and its full text opens the idea's notes.
const shorten = (value, max) => `${clip(value, max - 1).trimEnd()}…`;
const withFullTitle = (title, notes) => (notes.startsWith(title) ? notes : `${title}${notes ? '\n\n' : ''}${notes}`);

// Outlines remain readable by ordinary OPML tools. The app's namespaced extension
// carries non-tree content and file bytes; no private URLs or account ids travel.
// A file that readFile cannot provide (null) is left out with its references.
// Ideas with replaced characters are added to `altered`. Yields the document in
// pieces and applies no limits: whatever the app stores must be exportable. With
// read(id), `nodes` need only the fields that forestRoots uses.
function* encode({ map, nodes, edges, read }, files, readFile, altered = []) {
  yield `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0" xmlns:turbo="${NAMESPACE}">\n<head>\n<title>${xml(map.title)}</title>\n`;
  const metadata = {
    ...(xmlText(map.title) === map.title ? {} : { title: map.title }),
    description: map.description, root_node_id: map.root_node_id, last_edited_node_id: map.last_edited_node_id,
    cross_links: edges.filter((edge) => edge.kind === 'cross_link').map(({ source_node_id, target_node_id, label }) => ({ source_node_id, target_node_id, label })),
    tour_stops: JSON.parse(map.tour_stops || '[]')
  };
  yield `<turbo:project version="1">${xmlJson(metadata)}</turbo:project>\n<turbo:assets>\n`;
  const embedded = new Set();
  for (const file of files) {
    const bytes = readFile(file);
    if (!bytes) continue;
    embedded.add(file.id);
    yield `<turbo:asset id="${xml(file.id)}" name="${xml(file.name)}" encoding="base64">`;
    for (let start = 0; start < bytes.length; start += BASE64_PIECE_BYTES) yield bytes.toString('base64', start, start + BASE64_PIECE_BYTES);
    yield '</turbo:asset>\n';
  }
  yield '</turbo:assets>\n</head>\n<body>\n';
  const byId = read ? null : new Map(nodes.map((node) => [node.id, node]));
  const children = new Map();
  for (const edge of edges.filter((edge) => edge.kind === 'hierarchy').sort(compareSiblings)) {
    if (!children.has(edge.source_node_id)) children.set(edge.source_node_id, []);
    children.get(edge.source_node_id).push(edge.target_node_id);
  }
  const stack = forestRoots(nodes, edges, map.root_node_id).reverse().map((node) => ({ id: node.id }));
  const visited = new Set();
  while (stack.length) {
    const item = stack.pop();
    if (item.close) { yield '</outline>\n'; continue; }
    if (visited.has(item.id)) invalid('The project hierarchy cannot be exported.');
    visited.add(item.id);
    const node = read ? read(item.id) : byId.get(item.id);
    const data = Object.fromEntries(IDEA_OPML_DATA_FIELDS.map((key) => [key, node[key]]));
    data.asset_ids = node.asset_ids.filter((id) => embedded.has(id));
    data.images = node.images.filter((image) => embedded.has(image.asset_id));
    data.attachment_labels = Object.fromEntries(Object.entries(node.attachment_labels ?? {}).filter(([id]) => embedded.has(id)));
    const texts = { label: node.label, description: node.description };
    const exact = Object.fromEntries(Object.entries(texts).filter(([, value]) => xmlText(value) !== value));
    if (Object.keys(exact).length) { altered.push({ label: node.label }); Object.assign(data, exact); }
    yield `<outline text="${xml(texts.label)}" _note="${xml(texts.description)}" turbo:id="${xml(node.id)}" turbo:data="${xmlJson(data)}">\n`;
    stack.push({ close: true });
    for (const id of (children.get(item.id) || []).slice().reverse()) stack.push({ id });
  }
  if (visited.size !== nodes.length) invalid('The project hierarchy cannot be exported.');
  yield '</body>\n</opml>\n';
}

// chunks: the document's bytes, in one or more buffers. Embedded files go to
// keep(bytes), which returns a function that reads them back.
function decode(chunks, limits, { keep = (bytes) => () => bytes, progress = () => {} } = {}) {
  // adjusted: the ideas whose text had to change to fit, by reason.
  const result = { title: '', longTitle: '', metadata: null, nodes: [], files: [],
    adjusted: { shortened: [], unnamed: [], continued: [], ignored: new Set() } };
  const stack = [];
  const nodeIds = new Set();
  const fileIds = new Set();
  const seen = new Set();
  let tags = 0;
  const parser = new SaxesParser({ xmlns: true });
  const attribute = (tag, name, uri = '') => Object.values(tag.attributes).find((attr) => attr.local === name && attr.uri === uri)?.value;
  parser.on('doctype', () => invalid('OPML must not contain a DOCTYPE or entity declarations.'));
  parser.on('xmldecl', (declaration) => {
    if (declaration.version !== '1.0' || (declaration.encoding && !/^utf-?8$/i.test(declaration.encoding))) invalid('OPML must use XML 1.0 and UTF-8 encoding.');
  });
  parser.on('error', () => invalid(`The file is damaged or not valid OPML: its XML has an error on line ${parser.line}. Export it again from the app that made it.`));
  parser.on('opentag', (tag) => {
    if (++tags > MAX_ELEMENTS || stack.length >= MAX_DEPTH) invalid(`This file has too many elements, or more than ${(MAX_DEPTH - 2).toLocaleString('en-US')} levels.`, 413);
    const parent = stack.at(-1);
    const core = !tag.uri;
    let kind = 'ignored';
    if (!parent) {
      if (tag.local !== 'opml') refuseKind(describeRoot(tag.local));
      if (!core || !['1.0', '1.1', '2.0'].includes(attribute(tag, 'version'))) invalid('Choose an OPML 1.0, 1.1 or 2.0 file.');
      kind = 'opml';
    } else if (parent.kind === 'opml' && core && ['head', 'body'].includes(tag.local)) {
      kind = tag.local;
    } else if (parent.kind === 'head' && core && tag.local === 'title') {
      kind = 'title';
    } else if (core && tag.local === 'outline' && ['body', 'outline'].includes(parent.kind)) {
      kind = 'outline';
    } else if (tag.uri === NAMESPACE) {
      if (parent.kind === 'head' && ['project', 'assets'].includes(tag.local)) kind = tag.local;
      else if (parent.kind === 'assets' && tag.local === 'asset') kind = 'asset';
      else invalid(`Invalid ${brand.name} extension structure in OPML.`);
    } else if (core && ['opml', 'head', 'body', 'outline'].includes(tag.local)) {
      invalid('Invalid OPML outline structure.');
    }
    if (['head', 'body', 'title', 'project', 'assets'].includes(kind)) {
      if (seen.has(kind)) invalid(`Duplicate ${kind} element in OPML.`);
      seen.add(kind);
    }
    const frame = { kind, text: '' };
    if (kind === 'project' && attribute(tag, 'version') !== '1') invalid(`This ${brand.name} OPML extension version is not supported.`);
    if (kind === 'outline') {
      if (result.nodes.length >= MAX_NODES) invalid(TOO_MANY_IDEAS, 413);
      const id = attribute(tag, 'id', NAMESPACE) ?? `outline:${result.nodes.length}`;
      if (!id || id.length > 256 || nodeIds.has(id)) invalid('Outline identifiers must be unique and at most 256 characters.');
      nodeIds.add(id);
      const written = attribute(tag, 'text') || attribute(tag, 'title') || '';
      const title = attribute(tag, 'title');
      const notes = ['_note', 'note', 'description'].map((key) => attribute(tag, key));
      let description = [...new Set([title === written ? '' : title, ...notes])].filter(Boolean).join('\n\n');
      const urls = [...new Set(['url', 'xmlUrl', 'htmlUrl'].map((key) => attribute(tag, key)).filter(Boolean))];
      for (const url of urls) if (!description.includes(url)) description += `${description ? '\n\n' : ''}${url}`;
      const encoded = attribute(tag, 'data', NAMESPACE);
      const data = encoded === undefined ? {} : json(encoded, 'idea metadata');
      let label = original(data.label, written);
      description = original(data.description, description);
      // The app itself stores blank ideas, so only another app's are named.
      if (!label.trim() && encoded === undefined) { label = 'Untitled idea'; result.adjusted.unnamed.push(label); }
      if (label.length > MAX_IDEA_LABEL_LENGTH) {
        description = withFullTitle(label, description);
        label = shorten(label.replace(/\s+/g, ' ').trim(), MAX_IDEA_LABEL_LENGTH);
        result.adjusted.shortened.push(label);
      }
      for (const attr of Object.values(tag.attributes)) if (!attr.uri && !KNOWN_ATTRIBUTES.has(attr.local) && attr.value) result.adjusted.ignored.add(attr.local);
      frame.node = { id, label, description: clip(description, MAX_IDEA_DESCRIPTION_LENGTH), parent: parent.node?.id ?? null, depth: stack.length - 2, data };
      result.nodes.push(frame.node);
      // Notes beyond the limit continue in ideas of their own.
      for (let rest = description.slice(frame.node.description.length); rest; ) {
        const part = clip(rest, MAX_IDEA_DESCRIPTION_LENGTH);
        rest = rest.slice(part.length);
        if (result.nodes.length >= MAX_NODES) invalid(TOO_MANY_IDEAS, 413);
        result.nodes.push({ id: `${id}:continued:${result.nodes.length}`, label: `${clip(label, MAX_IDEA_LABEL_LENGTH - 12)} (continued)`, description: part, parent: id, depth: stack.length - 1, data: {} });
        if (result.adjusted.continued.at(-1) !== label) result.adjusted.continued.push(label);
      }
    }
    if (kind === 'asset') {
      const id = attribute(tag, 'id');
      if (!id || id.length > 256 || fileIds.has(id)) invalid('Attachment identifiers must be unique and at most 256 characters.');
      if (fileIds.size >= limits.maxPerMap) invalid(`This file exceeds the ${limits.maxPerMap}-attachment project limit.`, 413);
      if (attribute(tag, 'encoding') !== 'base64') invalid('Embedded attachments must use base64 encoding.');
      fileIds.add(id);
      frame.file = { id, name: attribute(tag, 'name') };
    }
    if (['asset', 'title', 'project'].includes(parent?.kind)) invalid('Unexpected nested element in OPML content.');
    stack.push(frame);
  });
  const content = (value) => {
    const frame = stack.at(-1);
    if (frame && ['title', 'project', 'asset'].includes(frame.kind)) {
      frame.text += value;
      if (frame.kind === 'asset' && frame.text.length > Math.ceil(limits.maxBytes / 3) * 4 + 65536) invalid('An embedded attachment exceeds the file size limit.', 413);
    } else if (frame && frame.kind !== 'ignored' && value.trim()) invalid('Unexpected text outside an OPML outline.');
  };
  parser.on('text', content);
  parser.on('cdata', content);
  parser.on('closetag', () => {
    const frame = stack.pop();
    if (frame.kind === 'title') {
      result.title = frame.text.trim();
      if (result.title.length > MAX_TITLE_LENGTH) {
        result.longTitle = result.title;
        result.title = shorten(result.title, MAX_TITLE_LENGTH);
      }
    }
    if (frame.kind === 'project') result.metadata = json(frame.text, 'project metadata');
    if (frame.kind === 'asset') {
      const encoded = frame.text.replace(/[\t\r\n ]/g, '');
      if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) invalid('An embedded attachment has invalid base64 data.');
      if (encoded.length > Math.ceil(limits.maxBytes / 3) * 4) invalid('An embedded attachment exceeds the file size limit.', 413);
      const data = Buffer.from(encoded, 'base64');
      // Only the last group can hold stray bits that decoding would drop.
      if (data.subarray(-(data.length % 3 || 3)).toString('base64') !== encoded.slice(-4)) invalid('An embedded attachment has invalid base64 data.');
      result.files.push({ ...frame.file, read: keep(data) });
    }
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const write = (chunk) => {
    let source;
    try { source = decoder.decode(chunk, { stream: chunk !== undefined }); }
    catch { invalid('This file is not in UTF-8. Save or export it as UTF-8, then import it again.'); }
    parser.write(source);
  };
  let first = true;
  for (const chunk of chunks) {
    const kind = first && describeFile(chunk);
    if (kind) refuseKind(kind);
    first = false;
    write(chunk);
    progress();
  }
  if (first) refuseKind('empty');
  write();
  parser.close();
  if (!seen.has('head') || !seen.has('body') || !result.nodes.length) invalid('OPML needs a head, a body and at least one outline.');
  result.title = original(result.metadata?.title, result.title);
  result.title ||= clip(result.nodes[0].label, MAX_TITLE_LENGTH).trim() || 'Imported project';
  return result;
}

module.exports = { NAMESPACE, MAX_NODES, MAX_CROSS_LINKS, TOO_MANY_IDEAS, encode, decode, invalid, object, text, withFullTitle };
