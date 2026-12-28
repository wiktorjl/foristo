import { IDEA_CHANGE_FIELDS, ideaDefaults } from '../../shared/ideaFields.mjs';
import { compareSiblings, isHierarchy } from '../../shared/hierarchy.mjs';
import { clientId } from './randomId.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NAMES = { label: 'name', description: 'note', task: 'task', images: 'images', asset_ids: 'files', attachment_labels: 'files' };

/**
 * What restoring a version does to the project as it is now. then is what the
 * server says about that version (compare in server/history.js). The ideas it
 * brings back are listed by branch: { id, label, ids, under }.
 */
export function versionChanges({ nodes }, then) {
  const present = new Map(nodes.map((node) => [node.id, node]));
  const missing = new Map(then.nodes.filter((node) => !present.has(node.id)).map((node) => [node.id, node]));
  const parentOf = new Map(then.edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const inside = new Map();
  for (const edge of then.edges.filter(isHierarchy).sort(compareSiblings)) {
    if (!missing.has(edge.target_node_id)) continue;
    if (!inside.has(edge.source_node_id)) inside.set(edge.source_node_id, []);
    inside.get(edge.source_node_id).push(edge.target_node_id);
  }
  const returning = [...missing.values()].filter((node) => !missing.has(parentOf.get(node.id))).map((node) => {
    const ids = [node.id];
    for (const id of ids) ids.push(...(inside.get(id) || []));
    return { id: node.id, label: node.label, ids, under: present.get(parentOf.get(node.id))?.label ?? null };
  });
  const changed = then.nodes.filter((node) => present.has(node.id)).flatMap((node) => {
    const fields = Object.keys(contentPatch(present.get(node.id), node));
    return fields.length ? [{ id: node.id, label: present.get(node.id).label, was: node.label,
      what: [...new Set(fields.map((field) => NAMES[field] || 'look'))] }] : [];
  });
  return { returning, changed, removed: then.newNodeIds.map((id) => present.get(id)).filter(Boolean).map(({ id, label }) => ({ id, label })) };
}

// The fields to change to make an idea what it was.
function contentPatch(now, was) {
  const defaults = ideaDefaults();
  return Object.fromEntries(IDEA_CHANGE_FIELDS.filter((field) => was[field] !== undefined && !same(now[field] ?? defaults[field], was[field]))
    .map((field) => [field, was[field]]));
}

/**
 * The changes (see saveChanges in useGraphActions) that bring back only the
 * chosen ideas and leave the rest as it is. A branch whose old place is gone
 * goes below the main idea.
 */
export function restoreChosen(graph, then, chosen, rootId) {
  const { returning, changed } = versionChanges(graph, then);
  const branches = returning.filter(({ id }) => chosen.has(id));
  const back = new Set(branches.flatMap(({ ids }) => ids));
  const now = new Map(graph.nodes.map((node) => [node.id, node]));
  const was = new Map(then.nodes.map((node) => [node.id, node]));
  const present = new Set([...now.keys(), ...back]);
  const known = new Set(graph.edges.map((edge) => edge.id));
  const putEdges = then.edges.filter((edge) => !known.has(edge.id) && present.has(edge.source_node_id) && present.has(edge.target_node_id)
    && (isHierarchy(edge) ? back.has(edge.target_node_id) : back.has(edge.source_node_id) || back.has(edge.target_node_id)))
    .map(({ id, source_node_id, target_node_id, kind, label, sort_order, created_at }) => ({ id, source_node_id, target_node_id, kind, label: label || '', created_at,
      ...(kind === 'hierarchy' && Number.isSafeInteger(sort_order) && { sort_order }) }));
  const attached = new Set(putEdges.filter(isHierarchy).map((edge) => edge.target_node_id));
  for (const { id } of branches) {
    if (!attached.has(id)) putEdges.push({ id: clientId('edge'), source_node_id: rootId, target_node_id: id, kind: 'hierarchy', label: '' });
  }
  // A boundary can only hold ideas that are there.
  const withGroups = (fields) => fields.groups ? { ...fields, groups: fields.groups.filter((group) => group.node_ids.every((id) => present.has(id))) } : fields;
  const updateNodes = changed.filter(({ id }) => chosen.has(id)).map(({ id }) => ({ id, patch: withGroups(contentPatch(now.get(id), was.get(id))) }));
  return { createNodes: [...back].map((id) => withGroups(was.get(id))), updateNodes, deleteNodeIds: [], putEdges, deleteEdgeIds: [] };
}
