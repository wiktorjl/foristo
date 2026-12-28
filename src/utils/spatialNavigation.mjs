import { isHierarchy } from '../../shared/hierarchy.mjs';
import { connectionShapes } from './connectionShapes.mjs';
import { getNodeDimensions } from './edgeRouter.js';

// Siblings in these arrangements lie side by side instead of above each other.
const SIDE_BY_SIDE = new Set(['down', 'axis', 'rib-up', 'rib-down']);

// The idea an arrow key goes to: a relative in that direction, then the nearest
// idea that lies more or less that way. With nothing there the selection stays:
// jumping to the far side of the map would only lose the place.
export function findArrowNavigationTarget(nodes, edges, current, direction) {
  if (!nodes || nodes.length === 0 || !current) return null;
  if (nodes.length === 1) return current;

  const parentEdge = edges.find((e) => isHierarchy(e) && e.target_node_id === current.id);
  const parentId = parentEdge?.source_node_id || null;
  const connectedIds = new Set();
  const siblingIds = new Set();

  for (const e of edges.filter(isHierarchy)) {
    if (e.source_node_id === current.id) connectedIds.add(e.target_node_id);
    if (e.target_node_id === current.id) connectedIds.add(e.source_node_id);
    if (parentId && e.source_node_id === parentId && e.target_node_id !== current.id) {
      siblingIds.add(e.target_node_id);
    }
  }

  const parentNode = parentId ? nodes.find((n) => n.id === parentId) : null;
  const shapes = connectionShapes(new Map(nodes.map((node) => [node.id, node])), new Map(nodes.map((node) => [node.id, getNodeDimensions(node)])), edges);
  const shape = shapes.get(parentEdge?.id);
  if (SIDE_BY_SIDE.has(shape)) {
    const besideIds = new Set(edges.filter((e) => e.source_node_id === parentId && shapes.get(e.id) === shape).map((e) => e.target_node_id));
    const sign = direction === 'ArrowRight' ? 1 : direction === 'ArrowLeft' ? -1 : 0;
    const beside = nodes.filter((n) => besideIds.has(n.id) && (n.x - current.x) * sign > 0)
      .sort((a, b) => Math.abs(a.x - current.x) - Math.abs(b.x - current.x));
    if (beside.length > 0) return beside[0];
    if (shape === 'down' && direction === 'ArrowUp') return parentNode;
    siblingIds.clear();
  }
  const currentSide = parentNode ? Math.sign(current.x - parentNode.x) : 0;

  if (direction === 'ArrowUp' || direction === 'ArrowDown') {
    const isUp = direction === 'ArrowUp';

    if (siblingIds.size > 0) {
      const sameSideSiblings = nodes.filter((n) => {
        if (!siblingIds.has(n.id)) return false;
        const side = parentNode ? Math.sign(n.x - parentNode.x) : 0;
        return currentSide === 0 || side === 0 || side === currentSide;
      });

      const dirSiblings = sameSideSiblings
        .filter((n) => (isUp ? n.y - current.y < -2 : n.y - current.y > 2))
        .sort((a, b) => Math.abs(a.y - current.y) - Math.abs(b.y - current.y));

      if (dirSiblings.length > 0) return dirSiblings[0];
    }

    let bestVertNode = null;
    let bestVertScore = Infinity;

    for (const cand of nodes) {
      if (cand.id === current.id) continue;
      const dx = cand.x - current.x;
      const dy = cand.y - current.y;
      const inDir = isUp ? dy < -2 : dy > 2;
      if (!inDir || Math.abs(dx) > Math.abs(dy) * 2 + 200) continue;

      const isConnected = connectedIds.has(cand.id);
      const isSibling = siblingIds.has(cand.id);
      const relationMultiplier = isConnected ? 0.45 : isSibling ? 0.55 : 1.0;
      const score = (Math.abs(dy) + Math.abs(dx) * 1.35) * relationMultiplier;

      if (score < bestVertScore) {
        bestVertScore = score;
        bestVertNode = cand;
      }
    }

    if (bestVertNode) return bestVertNode;

    return null;
  }

  if (direction === 'ArrowLeft' || direction === 'ArrowRight') {
    const isRight = direction === 'ArrowRight';

    const connectedInDir = nodes
      .filter((n) => {
        if (!connectedIds.has(n.id)) return false;
        const dx = n.x - current.x;
        return isRight ? dx > 2 : dx < -2;
      })
      .sort((a, b) => {
        const scoreA = Math.abs(a.y - current.y) * 1.7 + Math.abs(a.x - current.x) * 0.4;
        const scoreB = Math.abs(b.y - current.y) * 1.7 + Math.abs(b.x - current.x) * 0.4;
        return scoreA - scoreB;
      });

    if (connectedInDir.length > 0) return connectedInDir[0];

    let bestHorizNode = null;
    let bestHorizScore = Infinity;

    for (const cand of nodes) {
      if (cand.id === current.id) continue;
      const dx = cand.x - current.x;
      const dy = cand.y - current.y;
      const inDir = isRight ? dx > 2 : dx < -2;
      if (!inDir || Math.abs(dy) > Math.abs(dx) * 2) continue;

      const isConnected = connectedIds.has(cand.id);
      const isSibling = siblingIds.has(cand.id);
      const relationMultiplier = isConnected ? 0.42 : isSibling ? 0.65 : 1.0;
      const score = (Math.abs(dx) + Math.abs(dy) * 1.45) * relationMultiplier;

      if (score < bestHorizScore) {
        bestHorizScore = score;
        bestHorizNode = cand;
      }
    }

    if (bestHorizNode) return bestHorizNode;

    return null;
  }

  return null;
}
