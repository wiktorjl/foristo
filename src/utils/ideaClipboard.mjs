import { childrenEdges, isHierarchy, validateHierarchy } from '../../shared/hierarchy.mjs';
import { IDEA_CONTENT_FIELDS, IDEA_FIELDS, ideaDefaults, normalizeIdeaFields } from '../../shared/ideaFields.mjs';
import { relationshipLabel } from '../../shared/formatting.mjs';
import { assetLinks } from '../../shared/assetLinks.mjs';
import { readBranches } from './ideaBranches.mjs';
import { brand } from '../../shared/branding.mjs';

// What copied ideas look like on the clipboard. Other apps get a Markdown list
// (text/plain) or a nested list (text/html). The app reads the complete ideas from
// an attribute in that HTML: browsers may drop types of their own making, but
// they all carry HTML between tabs. Anything on a clipboard may have been made
// by another program, so readClip accepts only what a saved project could hold.
const ATTRIBUTE = 'data-turbo-branches';
const FORMAT = 1;
const MAX_CLIP_LENGTH = 6_000_000;

// Where an idea stands and when it was made belong to the project it is in.
const LEFT_BEHIND = new Set(['id', 'map_id', 'is_root', 'created_at', 'updated_at', 'content_revision']);
const COPIED = IDEA_FIELDS.map(({ name }) => name).filter((name) => !LEFT_BEHIND.has(name));
const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const ASSET_ID = /^asset_[a-f0-9]{32}$/;
const refuse = () => { throw new Error('These copied ideas cannot be read. Copy them again.'); };

/**
 * @typedef {{id: string, cut: boolean, source: {mapId: string, title: string}, rootIds: string[], nodes: any[], edges: any[]}} Clip
 */

/** The selected ideas with everything inside them. @returns {Clip} */
export function createClip({ nodes, edges }, ids, { id, cut = false, source }) {
  const branches = readBranches(nodes, edges, ids);
  return { id, cut, source, rootIds: branches.rootIds, nodes: branches.nodes.map(copiedIdea),
    edges: branches.edges.map(({ source_node_id, target_node_id, kind, sort_order, label }) => ({ source_node_id, target_node_id, kind,
      ...(kind === 'hierarchy' ? { sort_order } : { label: label || '' }) })) };
}

// Fields at their default are left out.
function copiedIdea(node) {
  const defaults = ideaDefaults();
  return { id: node.id, ...Object.fromEntries(COPIED.filter((name) => node[name] !== undefined && node[name] !== null
    && JSON.stringify(node[name]) !== JSON.stringify(defaults[name])).map((name) => [name, structuredClone(node[name])])) };
}

/** The ideas of a clip as text, its text/plain. @param {Clip} clip */
export function clipText(clip) {
  const rows = clipRows(clip);
  if (rows.length === 1) return `${line(rows[0].node.label)}${rows[0].node.description ? `\n\n${rows[0].node.description}` : ''}`;
  return rows.map(({ node, depth }) => {
    const indent = '  '.repeat(depth);
    const task = node.task?.status ? `[${{ done: 'x', in_progress: '/', canceled: '-' }[node.task.status] || ' '}] ` : '';
    const notes = node.description?.trim();
    return `${indent}- ${task}${line(node.label)}${notes ? `\n\n${notes.replace(/^(?=.)/gm, `${indent}  `)}\n` : ''}`;
  }).join('\n');
}

/** The clip's text/html: a list to read, and the clip itself. @param {Clip} clip */
export function clipHtml(clip) {
  let list = '', previous = -1;
  for (const { node, depth } of clipRows(clip)) {
    if (depth > previous) list += '<ul>';
    else list += `</li>${'</ul></li>'.repeat(previous - depth)}`;
    list += `<li>${escapeHtml(line(node.label))}`;
    previous = depth;
  }
  list += '</li></ul>'.repeat(previous + 1);
  return `<meta charset="utf-8"><div ${ATTRIBUTE}="${escapeHtml(JSON.stringify({ format: FORMAT, ...clip }))}">${list}</div>`;
}

const line = (label) => String(label || '').replace(/\s+/g, ' ').trim() || 'Untitled idea';
const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

function clipRows({ rootIds, nodes, edges }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map();
  for (const edge of edges.filter(isHierarchy)) children.set(edge.source_node_id, []);
  for (const id of children.keys()) children.set(id, childrenEdges(edges, id).map((edge) => edge.target_node_id));
  const rows = [];
  const stack = rootIds.map((id) => ({ id, depth: 0 })).reverse();
  while (stack.length) {
    const { id, depth } = stack.pop();
    rows.push({ node: byId.get(id), depth });
    for (const child of (children.get(id) || []).slice().reverse()) stack.push({ id: child, depth: depth + 1 });
  }
  return rows;
}

/** The clip in a clipboard's HTML, still as untrusted text, or null. @param {string} html */
export function clipInHtml(html) {
  if (!html?.includes(ATTRIBUTE)) return null;
  // A parsed document runs no scripts and loads nothing.
  return new DOMParser().parseFromString(html, 'text/html').querySelector(`[${ATTRIBUTE}]`)?.getAttribute(ATTRIBUTE) || null;
}

/**
 * Reads a clip from the clipboard: every field is checked as the server checks
 * it, and unknown ones are ignored. Throws when it is damaged or not a clip.
 * @param {string} json @returns {Clip}
 */
export function readClip(json) {
  if (typeof json !== 'string' || json.length > MAX_CLIP_LENGTH) refuse();
  let input;
  try { input = JSON.parse(json); } catch { refuse(); }
  if (input?.format > FORMAT) throw new Error(`These ideas were copied in a newer version of ${brand.name}. Reload this page, then paste again.`);
  const { id, cut, source, rootIds, nodes, edges } = input?.format === FORMAT ? input : {};
  if (!validId(id) || !validId(source?.mapId) || ![rootIds, nodes, edges].every(Array.isArray) || !nodes.length) refuse();
  try {
    const ideas = nodes.map(readIdea);
    const ids = new Set(ideas.map((node) => node.id));
    if (ids.size !== ideas.length) refuse();
    const connections = edges.map((edge, index) => ({ id: `edge_${index}`, source_node_id: edge.source_node_id, target_node_id: edge.target_node_id,
      kind: edge.kind, sort_order: isHierarchy(edge) ? edge.sort_order : null,
      label: relationshipLabel(isHierarchy(edge) ? '' : edge.label ?? '', edge.kind), created_at: '' }));
    if (connections.some((edge) => edge.source_node_id === edge.target_node_id)) refuse();
    validateHierarchy(ideas, connections, null);
    const placed = new Set(connections.filter(isHierarchy).map((edge) => edge.target_node_id));
    const roots = [...new Set(rootIds)];
    if (roots.length !== ideas.length - placed.size || roots.some((root) => !ids.has(root) || placed.has(root))) refuse();
    return { id, cut: cut === true, source: { mapId: source.mapId, title: typeof source.title === 'string' ? source.title.slice(0, 200) : '' },
      rootIds: roots, nodes: ideas, edges: connections };
  } catch { return refuse(); }
}

function readIdea(input) {
  if (!validId(input?.id)) refuse();
  const known = Object.fromEntries(COPIED.filter((name) => Object.hasOwn(input, name)).map((name) => [name, input[name]]));
  const idea = { ...ideaDefaults(), ...normalizeIdeaFields(known, {}, { legacyColors: true }), id: input.id };
  const { asset_ids: files, images, attachment_labels: labels } = idea;
  const attached = new Set(files);
  if (attached.size !== files.length || files.some((file) => typeof file !== 'string' || !ASSET_ID.test(file))) refuse();
  if (images.some((image) => !attached.has(image?.asset_id) || typeof image.alt !== 'string' || image.alt.length > 2000)
    || new Set(images.map((image) => image.asset_id)).size !== images.length) refuse();
  if (Object.entries(labels).some(([file, label]) => !attached.has(file) || typeof label !== 'string' || !label.trim() || label.length > 180)) refuse();
  idea.images = images.map(({ asset_id, alt }) => ({ asset_id, alt }));
  idea.label = idea.label.trim() || 'Untitled idea';
  return idea;
}

/** What a missing file was called, as far as the copied ideas can tell. */
export function fileName(clip, id) {
  for (const node of clip.nodes) {
    const name = node.attachment_labels?.[id] || node.images?.find((image) => image.asset_id === id)?.alt || assetLinks(node.description || '').get(id);
    if (name) return name;
  }
  const owner = clip.nodes.find((node) => node.asset_ids?.includes(id) || node.description?.includes(id));
  return owner ? `a file of “${owner.label}”` : 'a file';
}

/**
 * Whether a project still holds the ideas exactly as they were cut, so deleting
 * them there loses nothing that was not pasted. Positions do not count.
 * @param {Clip} clip @param {{nodes: any[], edges: any[]}} graph
 */
export function unchangedSince(clip, graph) {
  const present = new Set(graph.nodes.map((node) => node.id));
  if (!clip.rootIds.every((id) => present.has(id))) return false;
  const content = (branches) => {
    const fields = IDEA_CONTENT_FIELDS.filter((name) => !LEFT_BEHIND.has(name));
    const defaults = ideaDefaults();
    return JSON.stringify([
      branches.nodes.map((node) => [node.id, ...fields.map((name) => node[name] ?? defaults[name])]).sort(([a], [b]) => (a < b ? -1 : 1)),
      branches.edges.map((edge) => JSON.stringify([edge.source_node_id, edge.target_node_id, edge.kind, edge.label || ''])).sort()
    ], sortedKeys);
  };
  return content(clip) === content(readBranches(graph.nodes, graph.edges, clip.rootIds));
}

// The server may return an object's fields in another order.
const sortedKeys = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
