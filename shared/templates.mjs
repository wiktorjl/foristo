import { withoutAssetLinks } from './assetLinks.mjs';
import { badRequest } from './errors.mjs';
import { relationshipLabel } from './formatting.mjs';
import { childrenEdges, isHierarchy, validateHierarchy } from './hierarchy.mjs';
import { IDEA_FIELDS, ideaDefaults, normalizeIdeaFields } from './ideaFields.mjs';
import { usedFiles, withFiles } from './ideaFiles.mjs';
import { remapGroups } from './ideaGroups.mjs';

// A template is a whole project or some of its branches, kept apart from any
// project: { rootIds, nodes, edges }, the shape ideaBranches.mjs copies from. A
// template of a whole project has an idea marked is_root.
export const MAX_TEMPLATES = 100;
export const MAX_TEMPLATE_IDEAS = 1000;
// Inserting a template sends its ideas in one request, which holds up to 5 MB.
export const MAX_TEMPLATE_BYTES = 2_000_000;
export const MAX_TEMPLATE_NAME_LENGTH = 100;
export const MAX_TEMPLATE_DESCRIPTION_LENGTH = 500;
const MAX_OUTLINE_ROWS = 40;

// New idea fields are included as soon as they are registered.
const TEMPLATE_FIELDS = IDEA_FIELDS.filter(({ name, mutable, history, validate }) =>
  name === 'is_root' || (mutable && validate && (history || name === 'x' || name === 'y'))).map(({ name }) => name);

/** How many files and images these ideas use. @param {any[]} nodes */
export const templateFileCount = (nodes) => usedFiles(nodes).size;

// How importers write down how far a task was, which has no field of its own.
const PROGRESS_LINE = /^- \*\*Progress:\*\* \d{1,3}%[ \t]*(?:\n|$)/gm;
const withoutProgress = (/** @type {string} */ text) => text.replace(PROGRESS_LINE, '');

/** Whether clearing task progress would change any of these ideas. @param {any[]} nodes */
export const hasTaskProgress = (nodes) => nodes.some(({ task, description }) => (task && ((task.status && task.status !== 'todo') || task.due_date))
  || (description && withoutProgress(description) !== description));

function clearedTask(task) {
  if (!task) return task;
  const cleared = { ...task, status: task.status ? 'todo' : null, due_date: null };
  return Object.values(cleared).some((value) => value !== null) ? cleared : null;
}

/**
 * What to store for a template of these ideas: only what differs from an empty
 * idea, under ids of its own. Files belong to one project and are deleted with
 * it, so a template has copies: `files` gives each copy's id by the original's.
 * A file without a copy is left out.
 * @param {{nodes: any[], edges: any[], rootIds: string[]}} source @param {{clearTasks?: boolean, files?: Record<string, string>}} [options]
 */
export function templateContent({ nodes, edges, rootIds }, { clearTasks = false, files = {} } = {}) {
  const defaults = ideaDefaults();
  const ids = new Map([...new Set([...rootIds, ...nodes.map((node) => node.id)])].map((id, index) => [id, `n${index + 1}`]));
  const origin = nodes.find((node) => node.id === rootIds[0]);
  const kept = new Set(Object.values(files));
  return {
    rootIds: rootIds.map((id) => ids.get(id)),
    nodes: nodes.map((node) => {
      let group = 0;
      const copy = withFiles({ asset_ids: [], images: [], attachment_labels: {}, ...node,
        description: clearTasks ? withoutProgress(node.description || '') : node.description || '' }, files);
      const content = { ...copy, x: node.x - origin.x, y: node.y - origin.y, description: withoutAssetLinks(copy.description, (id) => kept.has(id)),
        task: clearTasks ? clearedTask(node.task) : node.task, groups: remapGroups(node.groups, (id) => ids.get(id), () => `g${++group}`) };
      return { id: ids.get(node.id), ...Object.fromEntries(TEMPLATE_FIELDS
        .filter((name) => content[name] !== undefined && JSON.stringify(content[name]) !== JSON.stringify(defaults[name]))
        .map((name) => [name, content[name]])) };
    }),
    edges: edges.map((edge) => ({ source_node_id: ids.get(edge.source_node_id), target_node_id: ids.get(edge.target_node_id),
      kind: edge.kind, sort_order: isHierarchy(edge) ? edge.sort_order : null, ...(edge.label ? { label: edge.label } : {}) }))
  };
}

/**
 * A stored template's ideas with every field an idea has today, so templates
 * saved before a field existed keep working. Throws when they are not valid.
 * @param {any} content
 */
export function templateGraph(content) {
  const defaults = ideaDefaults();
  const nodes = content.nodes.map(({ id, ...fields }) => ({ ...defaults, ...normalizeIdeaFields(fields, defaults, { legacyColors: true }), id }));
  const edges = content.edges.map((edge, index) => ({ id: `e${index + 1}`, source_node_id: edge.source_node_id, target_node_id: edge.target_node_id,
    kind: edge.kind, sort_order: edge.sort_order, label: relationshipLabel(edge.label || '', edge.kind) }));
  const ids = new Set(nodes.map((node) => node.id));
  if (!nodes.length || ids.size !== nodes.length || !content.rootIds.length || !content.rootIds.every((id) => ids.has(id))) {
    throw badRequest('This template has no usable ideas.');
  }
  try { validateHierarchy(nodes, edges, nodes.find((node) => node.is_root)?.id); } catch (error) { throw badRequest(error.message); }
  return { rootIds: content.rootIds, nodes, edges };
}

/**
 * The top of a template as rows of { label, depth, color }, for its preview.
 * @param {{nodes: any[], edges: any[], rootIds: string[]}} graph
 */
export function templateOutline({ nodes, edges, rootIds }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const rows = [];
  const add = (id, depth) => {
    if (rows.length >= MAX_OUTLINE_ROWS) return;
    const { label, color } = byId.get(id);
    rows.push({ label: Array.from(label || 'Untitled').slice(0, 120).join(''), depth, color });
    if (depth < 2) for (const edge of childrenEdges(edges, id)) add(edge.target_node_id, depth + 1);
  };
  for (const id of rootIds) add(id, 0);
  return rows;
}

/** A template's name and description as stored. @param {any} name @param {any} description */
export function templateText(name, description) {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text || text.length > MAX_TEMPLATE_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(text)) {
    throw badRequest(`Name the template with 1 to ${MAX_TEMPLATE_NAME_LENGTH} characters on one line.`);
  }
  if (typeof description !== 'string' || description.trim().length > MAX_TEMPLATE_DESCRIPTION_LENGTH) {
    throw badRequest(`A template's description can have at most ${MAX_TEMPLATE_DESCRIPTION_LENGTH} characters.`);
  }
  return { name: text, description: description.trim() };
}
