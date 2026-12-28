const { compareSiblings, forestRoots } = require('../shared/hierarchy.mjs');
const { assetLinks, replaceAssetLinks } = require('../shared/assetLinks.mjs');
const { httpError } = require('../shared/errors.mjs');
const { TASK_STATUS_LABELS } = require('../shared/tasks.mjs');

// How many ideas a deep heading names at most.
const MAX_TRAIL = 8;
// How many of its ideas a boundary or summary names at most.
const MAX_GROUP_NAMES = 20;

function invalid(message, status = 400) { throw httpError(status, message); }

// Labels become heading text, so keep them on one line and escape inline
// Markdown punctuation. Notes are Markdown already and are copied verbatim.
function inline(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/([\\`*_[\]<>|~#])/g, '\\$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// Blocks that run on until their end marker: written unclosed in one note, they
// would swallow every idea after it. Each is [start, end, text that closes it].
const OPEN_ENDED = [
  [/^ {0,3}<!--/, /-->/, '-->'],
  [/^ {0,3}<(?:pre|script|style|textarea)(?=[\s>]|$)/i, /<\/(?:pre|script|style|textarea)>/i, '</pre>'],
  [/^ {0,3}<\?/, /\?>/, '?>'],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/, ']]>'],
  [/^ {0,3}<![a-z]/i, />/, '>']
];
// Other HTML ends at a blank line, so it needs no closing, but what looks like
// code inside it is not. A lone tag starts such a block except after text.
const HTML_BLOCK = /^ {0,3}<\/?(?:address|article|aside|blockquote|body|center|col|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|nav|ol|optgroup|option|p|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=\s|\/?>|$)/i;
const LONE_TAG = /^ {0,3}<(?:\/[a-z][a-z0-9-]*\s*|[a-z][a-z0-9-]*(?:\s[^<>]*)?)>\s*$/i;
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?= |$)/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const HEADING_QUOTE_OR_RULE = /^ {0,3}(?:#{1,6}(?:\s|$)|>|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;
// Keeps a line of nothing but list markers from taking quadratic time.
const MAX_NESTED_ITEMS = 50;
// Only these list items can follow text without a blank line.
const INTERRUPTING_ITEM = /^ {0,3}(?:[-*+]|1[.)]) +\S/;
const startsBlock = (content) => [LIST_MARKER, FENCE, HEADING_QUOTE_OR_RULE, HTML_BLOCK, ...OPEN_ENDED.map(([start]) => start)].some((pattern) => pattern.test(content));

// The line that closes the block a note leaves open, or ''. Code and HTML inside
// a quote or list item end with it, at the next heading at the latest.
function unclosedBlock(note) {
  let open = null; // { end, close, depth } of the code or HTML block we are in.
  let paragraph = false; // The line before is text that this one may continue.
  let empty = false; // The line before started a list item without text.
  const items = []; // Where the text of each list item we are in starts.
  for (const line of note.split(/\r\n|\r|\n/)) {
    const blank = !line.trim();
    const indent = /^ */.exec(line)[0].length;
    if (blank && empty) items.pop();
    empty = false;
    if (!blank && !(paragraph && !startsBlock(line.slice(Math.min(indent, items.at(-1) ?? 0))))) {
      while (indent < items.at(-1)) { items.pop(); paragraph = false; }
      if (open?.depth > items.length) open = null;
    }
    let content = line.slice(Math.min(items.at(-1) ?? 0, indent));
    if (open) {
      if (open.end.test(content)) open = null;
      paragraph = false;
      continue;
    }
    if (paragraph && LIST_MARKER.test(content) && !INTERRUPTING_ITEM.test(content)) continue;
    for (let marker; items.length < MAX_NESTED_ITEMS && !HEADING_QUOTE_OR_RULE.test(content) && (marker = LIST_MARKER.exec(content)); content = line.slice(items.at(-1))) {
      const spaces = /^ */.exec(content.slice(marker[0].length))[0].length;
      empty = spaces === content.length - marker[0].length;
      items.push(line.length - content.length + marker[0].length + (spaces > 4 || empty ? 1 : spaces));
      paragraph = false;
    }
    const marks = FENCE.exec(content)?.[1];
    const html = OPEN_ENDED.find(([start]) => start.test(content));
    const depth = items.length;
    if (marks) open = { end: new RegExp(`^ {0,3}${marks[0]}{${marks.length},}[ \\t]*$`), close: marks, depth };
    else if (html) open = html[1].test(content) ? null : { end: html[1], close: html[2], depth };
    else if (HTML_BLOCK.test(content) || (!paragraph && LONE_TAG.test(content))) open = { end: /^\s*$/, close: '', depth };
    const quoted = /^ {0,3}(?:> ?)+(.*)$/.exec(content)?.[1];
    const text = quoted ?? content;
    paragraph = !open && !html && Boolean(text.trim()) && !HEADING_QUOTE_OR_RULE.test(text) && !(quoted && startsBlock(quoted))
      && (paragraph || !/^ {4}/.test(text));
  }
  return open && !open.depth ? open.close : '';
}

const fileAddress = (name) => encodeURIComponent(name.toWellFormed()).replace(/[()]/g, (char) => (char === '(' ? '%28' : '%29'));

function noteText(note) {
  // Keep the indentation of the first line: it can make it code.
  const text = note.replace(/^(?:[ \t]*(?:\r\n|\r|\n))+/, '').trimEnd();
  const close = unclosedBlock(text);
  return close ? `${text}\n${close}` : text;
}

function taskDetails(task) {
  if (!task) return [];
  const details = [];
  if (task.status) details.push(TASK_STATUS_LABELS[task.status] || inline(task.status));
  if (task.priority) details.push(`${inline(task.priority).replace(/^./, (char) => char.toUpperCase())} priority`);
  if (task.due_date) details.push(`Due ${task.due_date}`);
  if (task.assignee) details.push(`Assigned to ${inline(task.assignee)}`);
  return details;
}

// The labels of boundaries and summaries are the person's own words, so they are
// written where the group is kept: at the idea above its members.
function groupLines(node, idea) {
  return (node.groups || []).filter((group) => group.label).flatMap((group) => {
    const names = group.node_ids.map(idea).filter(Boolean).map((member) => inline(member.label) || 'Untitled idea');
    if (!names.length) return [];
    const more = names.length - MAX_GROUP_NAMES;
    return [`**${group.kind === 'summary' ? 'Summary' : 'Boundary'}: ${inline(group.label)}** (${names.slice(0, MAX_GROUP_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''})\n\n`];
  });
}

// Yields the document in pieces, without a size limit. read: see opml.encode.
function* encode({ map, nodes, edges, read }, files) {
  const filesById = new Map(files.map((file) => [file.id, file]));
  const byId = read ? null : new Map(nodes.map((node) => [node.id, node]));
  const idea = read ?? ((id) => byId.get(id));
  const children = new Map();
  for (const edge of edges.filter((edge) => edge.kind === 'hierarchy').sort(compareSiblings)) {
    if (!children.has(edge.source_node_id)) children.set(edge.source_node_id, []);
    children.get(edge.source_node_id).push(edge.target_node_id);
  }
  yield `# ${inline(map.title) || 'Untitled project'}\n\n`;
  const projectDescription = map.description?.trim() || '';
  if (projectDescription) yield `${noteText(projectDescription)}\n\n`;

  const stack = forestRoots(nodes, edges, map.root_node_id).reverse().map((node) => ({ id: node.id, depth: 0 }));
  const visited = new Set();
  while (stack.length) {
    const { id, depth, above = [] } = stack.pop();
    if (visited.has(id)) invalid('The project hierarchy cannot be exported.');
    const node = idea(id);
    if (!node) invalid('The project hierarchy cannot be exported.');
    visited.add(id);
    // Markdown has six heading levels. Deeper ideas name the ideas above them,
    // from the last level that has a heading of its own.
    const title = inline(node.label) || 'Untitled idea';
    const trail = depth > 4 ? [...above, title] : [title];
    const heading = trail.length > MAX_TRAIL ? ['…', ...trail.slice(1 - MAX_TRAIL)] : trail;
    yield `${'#'.repeat(Math.min(depth + 2, 6))} ${node.is_starred ? '⭐ ' : ''}${heading.join(' › ')}\n\n`;

    const attributes = [];
    if (node.is_starred) attributes.push('Starred');
    const task = taskDetails(node.task);
    if (task.length) attributes.push(`Task: ${task.join(' · ')}`);
    if (attributes.length) yield `*${attributes.join(' · ')}*\n\n`;

    // Images are not in this file: name each one instead of a link that only
    // works inside this project.
    const note = node.description || '';
    const inlineImages = assetLinks(note);
    if (note.trim() && !(node.is_root && note.trim() === projectDescription)) {
      yield `${noteText(replaceAssetLinks(note, (id) => filesById.has(id) ? fileAddress(filesById.get(id).name) : undefined))}\n\n`;
    }

    yield* groupLines(node, idea);

    const imageAlts = new Map((node.images || []).filter((image) => image.alt).map((image) => [image.asset_id, image.alt]));
    const attachments = [...new Set([...(node.asset_ids || []), ...inlineImages.keys()])].map((assetId) => {
      const file = filesById.get(assetId);
      const label = node.attachment_labels?.[assetId] || imageAlts.get(assetId) || inlineImages.get(assetId);
      const name = inline(file?.name || 'missing file');
      return label && label !== file?.name.replace(/\.[^.]+$/, '') ? `${inline(label)} (${name})` : name;
    });
    if (attachments.length) yield `**Files:** ${attachments.join(', ')}\n\n`;

    for (const childId of (children.get(id) || []).slice().reverse()) stack.push({ id: childId, depth: depth + 1, above: depth >= 4 ? trail.slice(-MAX_TRAIL) : [] });
  }
  if (visited.size !== nodes.length) invalid('The project hierarchy cannot be exported.');

  const crossLinks = edges.filter((edge) => edge.kind === 'cross_link').map((edge) => {
    const source = inline(idea(edge.source_node_id)?.label) || 'Missing idea';
    const target = inline(idea(edge.target_node_id)?.label) || 'Missing idea';
    const label = edge.label ? ` (${inline(edge.label)})` : '';
    return `- ${source} → ${target}${label}`;
  });
  if (crossLinks.length) yield `---\n\n## Cross-links\n\n${crossLinks.join('\n')}\n`;
}

module.exports = { encode, groupLines, inline, noteText, taskDetails };
