import { compactSiblingOrders, descendants, insertHierarchyEdge, isHierarchy, MAX_BRANCH_MOVES, placeHierarchyEdges, validateHierarchy } from '../../shared/hierarchy.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { branchesOf, outlineOrder } from './ideaSelection.mjs';

// A branch move changes only its incoming hierarchy edge. Descendants, node
// content and every cross-link retain their identities and values.
export function moveBranch(nodes, edges, rootId, nodeId, parentId, order, newEdgeId) {
  if (order !== undefined && (!Number.isSafeInteger(order) || order < 0)) throw new Error('Choose a valid sibling order.');
  if (nodeId === rootId) throw new Error('The map root cannot be moved.');
  if (!nodes.some((node) => node.id === nodeId)) throw new Error('This idea no longer exists.');
  if (parentId !== null && (!nodes.some((node) => node.id === parentId) || descendants(edges, nodeId).includes(parentId))) {
    throw new Error('Choose a parent outside this branch.');
  }
  const beforeEdge = edges.find((edge) => isHierarchy(edge) && edge.target_node_id === nodeId) || null;
  let next = edges.filter((edge) => edge.id !== beforeEdge?.id);
  let afterEdge = null;
  if (parentId !== null) {
    afterEdge = { ...(beforeEdge || { id: newEdgeId, map_id: nodes.find((node) => node.id === nodeId).map_id,
      target_node_id: nodeId, kind: 'hierarchy', created_at: new Date().toISOString() }), source_node_id: parentId };
    next = insertHierarchyEdge(next, afterEdge, order);
  }
  next = compactSiblingOrders(next);
  validateHierarchy(nodes, next, rootId);
  return { edges: next, beforeEdge, afterEdge: afterEdge ? next.find((edge) => edge.id === afterEdge.id) : null };
}

/**
 * Moves several ideas, each with its branch, below one parent: after its other
 * children, in the order the project lists them. An idea chosen together with
 * one above it moves with that one. Returns the new edges and, for undo and
 * saving, moves of { nodeId, beforeEdge, afterEdge }; none when all are there.
 */
export function moveBranches(nodes, edges, rootId, ids, parentId, newEdgeId) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const moving = outlineOrder(nodes, edges, rootId, topmostIdeas(edges, ids.filter((id) => id !== rootId && byId.has(id))));
  if (!moving.length) throw new Error('The map root cannot be moved.');
  if (moving.length > MAX_BRANCH_MOVES) throw new Error(`Move at most ${MAX_BRANCH_MOVES} ideas at a time.`);
  if (!byId.has(parentId) || branchesOf(edges, moving).includes(parentId)) throw new Error('Choose a parent outside these branches.');
  const incoming = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge]));
  if (moving.every((id) => incoming.get(id)?.source_node_id === parentId)) return { edges, moves: [] };
  const moved = new Set(moving);
  const first = edges.filter((edge) => isHierarchy(edge) && edge.source_node_id === parentId && !moved.has(edge.target_node_id)).length;
  const placed = moving.map((id, index) => ({ ...(incoming.get(id) || { id: newEdgeId(), map_id: byId.get(id).map_id, target_node_id: id,
    kind: 'hierarchy', created_at: new Date().toISOString() }), source_node_id: parentId, sort_order: first + index }));
  const next = placeHierarchyEdges(edges, placed);
  validateHierarchy(nodes, next, rootId);
  return { edges: next, moves: moving.map((nodeId, index) => ({ nodeId, beforeEdge: incoming.get(nodeId) || null, afterEdge: placed[index] })) };
}

/** Puts moved branches where they were before the move ('before') or after it. */
export function replayMoves(edges, moves, direction) {
  return placeHierarchyEdges(edges, moves.map((move) => move[`${direction}Edge`]).filter(Boolean),
    moves.map((move) => (move.afterEdge || move.beforeEdge).id));
}
