import { badRequest } from './errors.mjs';
import { branchIds, childIndex, isHierarchy } from './hierarchy.mjs';
import { isNodeColor } from './formatting.mjs';

// A group is a boundary drawn around related ideas, or a summary bracket beside
// them. Groups are stored on one idea, their owner: the closest idea above all
// of their members (or the member itself, when there is one). They follow it
// through saving, undo, history, export and copying like its other content.
// Each member stands for its whole branch, so ideas added below it later belong
// to the group too. A member that no longer exists is skipped when drawing, and
// is back in the group if the deletion is undone.
export const GROUP_KINDS = [{ id: 'boundary', label: 'Boundary' }, { id: 'summary', label: 'Summary' }];
export const MAX_GROUPS_PER_IDEA = 50;
export const MAX_GROUP_MEMBERS = 500;
export const MAX_GROUP_LABEL_LENGTH = 200;

const validId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256;

/** @typedef {{id: string, kind: string, label: string, color: string, node_ids: string[]}} IdeaGroup */

/** @param {any} value @returns {IdeaGroup[]} */
export function ideaGroups(value) {
  if (!Array.isArray(value)) throw badRequest('Idea groups must be an array.');
  if (value.length > MAX_GROUPS_PER_IDEA) throw badRequest(`An idea can hold at most ${MAX_GROUPS_PER_IDEA} boundaries and summaries.`);
  const ids = new Set();
  return value.map((group) => {
    if (!group || typeof group !== 'object' || Array.isArray(group)) throw badRequest('Each group must be an object.');
    if (!validId(group.id) || ids.has(group.id)) throw badRequest('Each group needs an id of its own.');
    ids.add(group.id);
    if (!GROUP_KINDS.some(({ id }) => id === group.kind)) throw badRequest('A group must be a boundary or a summary.');
    const label = group.label ?? '';
    if (typeof label !== 'string' || label.length > MAX_GROUP_LABEL_LENGTH || /[\r\n]/.test(label)) {
      throw badRequest(`Group labels must be a single line of at most ${MAX_GROUP_LABEL_LENGTH} characters.`);
    }
    const color = group.color || 'default';
    if (!isNodeColor(color)) throw badRequest('Choose a group color from the palette.');
    if (!Array.isArray(group.node_ids) || !group.node_ids.length || group.node_ids.length > MAX_GROUP_MEMBERS || !group.node_ids.every(validId)) {
      throw badRequest(`A group must hold 1 to ${MAX_GROUP_MEMBERS} ideas.`);
    }
    return { id: group.id, kind: group.kind, label: label.trim(), color, node_ids: [...new Set(/** @type {string[]} */ (group.node_ids))] };
  });
}

/**
 * Groups for copied or imported ideas. Members without a new id were left out
 * of the copy; a group none of whose members came along is dropped.
 * @param {any} groups @param {(id: string) => string | undefined} newId
 * @param {(id: string) => string} [groupId]
 */
export function remapGroups(groups, newId, groupId = (id) => id) {
  return (groups || []).flatMap((group) => {
    const members = group.node_ids.map(newId).filter(Boolean);
    return members.length ? [{ ...group, id: groupId(group.id), node_ids: members }] : [];
  });
}

/**
 * The ideas among `ids` that have no other one of them above, in the given order.
 * @param {any[]} edges @param {Iterable<string>} ids
 */
export function topmostIdeas(edges, ids) {
  const chosen = new Set(ids);
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  return [...chosen].filter((id) => {
    const seen = new Set([id]);
    for (let parent = parents.get(id); parent && !seen.has(parent); parent = parents.get(parent)) {
      if (chosen.has(parent)) return false;
      seen.add(parent);
    }
    return true;
  });
}

/**
 * The idea that should own a group of these members: the closest one above all
 * of them, or the only member. Null when they share none (separate trees).
 * @param {any[]} edges @param {string[]} memberIds
 */
export function groupOwner(edges, memberIds) {
  if (memberIds.length === 1) return memberIds[0];
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const above = (id) => {
    const path = [];
    const seen = new Set([id]);
    for (let parent = parents.get(id); parent && !seen.has(parent); parent = parents.get(parent)) { path.push(parent); seen.add(parent); }
    return path;
  };
  const [first, ...rest] = topmostIdeas(edges, memberIds);
  if (!rest.length) return first ?? null;
  const others = rest.map((id) => new Set(above(id)));
  return above(first).find((id) => others.every((path) => path.has(id))) ?? null;
}

/**
 * Every idea a group covers: its members with all their descendants. Pass
 * `children` (childIndex) when asking for several groups.
 * @param {any[]} edges @param {IdeaGroup} group
 */
export const groupMembers = (edges, group, children = childIndex(edges)) => new Set(branchIds(children, group.node_ids));
