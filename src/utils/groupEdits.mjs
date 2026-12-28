import { childIndex, isHierarchy } from '../../shared/hierarchy.mjs';
import { GROUP_KINDS, groupMembers, groupOwner, MAX_GROUP_MEMBERS, MAX_GROUPS_PER_IDEA, topmostIdeas } from '../../shared/ideaGroups.mjs';

// What an edit to a boundary or summary changes, as a Map from idea id to that
// idea's new groups, for useBulkActions' updateIdeas. The rules:
// - A group lasts as long as one of its ideas does, wherever they are moved.
//   Members that were deleted stay listed until the members are edited, so
//   undoing the deletion puts them back; nothing is drawn for them.
// - Where a member is deleted but the ideas inside it are kept, they take its
//   place. If the idea holding the group is deleted, another one holds it.

export const kindLabel = (kind) => GROUP_KINDS.find(({ id }) => id === kind).label;
export const groupName = ({ kind, label }) => label ? `${kindLabel(kind)} “${label}”` : `${kindLabel(kind)} without a label`;

const idsOf = (nodes) => new Set(nodes.map((node) => node.id));
const lives = (group, present) => group.node_ids.some((id) => present.has(id));

/** The idea holding a group and the group, or null. */
export function findGroup(nodes, groupId) {
  for (const owner of nodes) {
    const group = owner.groups?.find((item) => item.id === groupId);
    if (group) return { owner, group };
  }
  return null;
}

/** The groups an idea is in, directly or with its branch, smallest first. */
export function groupsAround(nodes, edges, nodeId) {
  if (!nodes.some((node) => node.groups?.length)) return [];
  const children = childIndex(edges);
  return nodes.flatMap((node) => node.groups || [])
    .map((group) => ({ group, covered: groupMembers(edges, group, children) }))
    .filter(({ covered }) => covered.has(nodeId))
    .sort((a, b) => a.covered.size - b.covered.size).map(({ group }) => group);
}

const separateTrees = (kind) => ({ problem: `These ideas are in separate trees, so one ${kind} can't hold them. Connect the trees first, or add a ${kind} to each.` });

/** Puts a new group ({ id, kind, label, color }) around ideas. Returns { changes } or { problem }. */
export function newGroup(nodes, edges, ids, group) {
  const present = idsOf(nodes);
  const members = topmostIdeas(edges, ids.filter((id) => present.has(id)));
  const ownerId = groupOwner(edges, members);
  if (!ownerId) return separateTrees(group.kind);
  return withMembers(nodes, present, ownerId, null, { ...group, node_ids: members });
}

/** Changes a group's label, color or kind. */
export function changeGroup(nodes, groupId, patch) {
  const found = findGroup(nodes, groupId);
  if (!found) return { changes: new Map() };
  return { changes: new Map([[found.owner.id, found.owner.groups.map((item) => item.id === groupId ? { ...item, ...patch } : item)]]) };
}

/** Adds ideas to a group, or takes members out of it. */
export function changeMembers(nodes, edges, groupId, { add = [], remove = [] }) {
  const found = findGroup(nodes, groupId);
  if (!found) return { changes: new Map() };
  const present = idsOf(nodes);
  const members = topmostIdeas(edges, [...found.group.node_ids, ...add].filter((id) => present.has(id) && !remove.includes(id)));
  if (!members.length) return { problem: `A ${found.group.kind} needs at least one idea. Delete it instead.` };
  // Members can have come to be in separate trees. Taking one out must still work.
  const ownerId = groupOwner(edges, members) || (add.length ? null : found.owner.id);
  if (!ownerId) return separateTrees(found.group.kind);
  return withMembers(nodes, present, ownerId, found.owner, { ...found.group, node_ids: members });
}

function withMembers(nodes, present, ownerId, previousOwner, group) {
  if (group.node_ids.length > MAX_GROUP_MEMBERS) return { problem: `A ${group.kind} can hold at most ${MAX_GROUP_MEMBERS} branches. Choose an idea above them instead.` };
  const owner = nodes.find((node) => node.id === ownerId);
  const others = (owner.groups || []).filter((item) => lives(item, present));
  const next = owner === previousOwner ? others.map((item) => item.id === group.id ? group : item) : [...others, group];
  if (next.length > MAX_GROUPS_PER_IDEA) return { problem: `“${owner.label}” already has ${MAX_GROUPS_PER_IDEA} boundaries and summaries. Delete one first.` };
  const changes = new Map([[ownerId, next]]);
  if (previousOwner && owner !== previousOwner) changes.set(previousOwner.id, previousOwner.groups.filter((item) => item.id !== group.id));
  return { changes };
}

export function removeGroup(nodes, groupId) {
  const owner = findGroup(nodes, groupId)?.owner;
  return { changes: new Map(owner ? [[owner.id, owner.groups.filter((item) => item.id !== groupId)]] : []) };
}

/**
 * The changes that keep groups when the ideas in the Set `removed` are deleted,
 * as UPDATE_NODES undo changes on ideas that stay.
 */
export function groupsAfterDeletion(nodes, edges, removed) {
  if (!nodes.some((node) => node.groups?.length)) return [];
  const children = childIndex(edges);
  const present = idsOf(nodes);
  // The kept ideas closest below a deleted one.
  const heirs = (id, seen = new Set()) => {
    const found = [];
    const queue = [id];
    for (const next of queue) {
      for (const child of children.get(next) || []) {
        if (seen.has(child)) continue;
        seen.add(child);
        if (removed.has(child)) queue.push(child);
        else if (present.has(child)) found.push(child);
      }
    }
    return found;
  };
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const remaining = edges.filter((edge) => isHierarchy(edge) && !removed.has(edge.source_node_id) && !removed.has(edge.target_node_id));
  const next = new Map();
  const groupsOf = (id) => next.get(id) || byId.get(id).groups || [];
  for (const owner of nodes) {
    for (const group of owner.groups || []) {
      const inherited = new Map(group.node_ids.filter((id) => removed.has(id)).map((id) => [id, heirs(id)]));
      const ownerStays = !removed.has(owner.id);
      if (ownerStays && ![...inherited.values()].some((ids) => ids.length)) continue;
      const members = topmostIdeas(remaining, group.node_ids.flatMap((id) => inherited.get(id) ?? (present.has(id) ? [id] : [])));
      if (!members.length) continue;
      const kept = { ...group, node_ids: members.slice(0, MAX_GROUP_MEMBERS) };
      if (ownerStays) {
        next.set(owner.id, groupsOf(owner.id).map((item) => item.id === group.id ? kept : item));
        continue;
      }
      const holder = [groupOwner(remaining, members), ...members].find((id) => id && groupsOf(id).length < MAX_GROUPS_PER_IDEA);
      if (holder) next.set(holder, [...groupsOf(holder), kept]);
    }
  }
  return [...next].map(([nodeId, groups]) => ({ nodeId, beforePatch: { groups: byId.get(nodeId).groups || [] }, afterPatch: { groups } }));
}

/** One undo entry for a deletion and the group changes that came with it. */
export const withGroupChanges = (entry, changes, message) => changes.length
  ? { type: 'COMPOUND', mapId: entry.mapId, message, entries: [{ type: 'UPDATE_NODES', mapId: entry.mapId, changes }, entry] } : entry;

export function applyGroupChanges(nodes, changes) {
  if (!changes.length) return nodes;
  const patches = new Map(changes.map((change) => [change.nodeId, change.afterPatch]));
  return nodes.map((node) => patches.has(node.id) ? { ...node, ...patches.get(node.id) } : node);
}
