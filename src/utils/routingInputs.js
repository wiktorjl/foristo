import { getNodeDimensions, routeStyle } from './edgeRouter.js';

// Keep route inputs stable across content-only edits. Use the actual dimension
// calculation so new card decoration cannot silently escape invalidation.
export function createRoutingSelector() {
  let previousKey;
  let previous;
  return (nodes, edges, fontRevision = 0, showThumbnails = true) => {
    const key = JSON.stringify([
      fontRevision,
      nodes.map((node) => [node.id, node.x, node.y, getNodeDimensions(node, showThumbnails), node.color, routeStyle(node.style)]),
      edges.map((edge) => [edge.id, edge.source_node_id, edge.target_node_id, edge.kind, edge.label, edge.sort_order])
    ]);
    if (key !== previousKey) {
      previousKey = key;
      previous = { nodes, edges };
    }
    return previous;
  };
}
