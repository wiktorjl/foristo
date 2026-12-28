import { branchIds, childIndex, compareSiblings, forestRoots, isHierarchy } from '../../shared/hierarchy.mjs';
import { intersectsViewport, nodeBounds } from './viewport.mjs';

// What selecting several ideas means, apart from React. A selection is a list
// of ids with one primary idea, which details and single-idea commands use.

/** Adds an idea to the selection as its primary one, or takes it out. */
export function toggleIdea(ids, primaryId, id) {
  if (!ids.includes(id)) return { ids: [...ids, id], primaryId: id };
  const rest = ids.filter((item) => item !== id);
  return { ids: rest, primaryId: primaryId === id ? rest.at(-1) ?? null : primaryId };
}

/** Extends the selection from its primary idea to the next one, or steps back when that is where it came from. */
export function extendSelection(ids, primaryId, nextId) {
  if (primaryId === ids.at(-1) && nextId === ids.at(-2)) return { ids: ids.slice(0, -1), primaryId: nextId };
  return { ids: [...ids.filter((id) => id !== nextId), nextId], primaryId: nextId };
}

/** The ideas with everything below them, each once. */
export const branchesOf = (edges, ids) => branchIds(childIndex(edges), ids);

/** The ideas related to the selected ones: 'branch', 'children' or 'siblings'. */
export function relatedIdeas(edges, ids, relation) {
  if (relation === 'branch') return branchesOf(edges, ids);
  const chosen = new Set(ids);
  const parents = relation === 'children' ? chosen
    : new Set(edges.filter((edge) => isHierarchy(edge) && chosen.has(edge.target_node_id)).map((edge) => edge.source_node_id));
  return edges.filter((edge) => isHierarchy(edge) && parents.has(edge.source_node_id)).sort(compareSiblings).map((edge) => edge.target_node_id);
}

/** The ids in the order an outline of the project lists them. */
export function outlineOrder(nodes, edges, rootId, ids) {
  const chosen = new Set(ids);
  const children = new Map();
  for (const edge of edges.filter(isHierarchy).sort(compareSiblings)) {
    if (children.has(edge.source_node_id)) children.get(edge.source_node_id).push(edge.target_node_id);
    else children.set(edge.source_node_id, [edge.target_node_id]);
  }
  const ordered = [];
  const stack = forestRoots(nodes, edges, rootId).map((node) => node.id).reverse();
  while (stack.length) {
    const id = stack.pop();
    if (chosen.has(id)) ordered.push(id);
    for (const child of (children.get(id) || []).reverse()) stack.push(child);
  }
  return ordered;
}

/** The ideas whose cards touch a rectangle in map coordinates, drawn or not. */
export const ideasInRect = (nodes, rect, sizeOf) =>
  nodes.filter((node) => intersectsViewport(nodeBounds(node, sizeOf(node)), rect)).map((node) => node.id);
