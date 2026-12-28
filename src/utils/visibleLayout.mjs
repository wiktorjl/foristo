import { isHierarchy } from '../../shared/hierarchy.mjs';
import { computeAutoLayout } from './edgeRouter.js';

// Lay out the rendered graph, then carry hidden descendants along with the
// nearest rendered ancestor. Cross-links never move a different branch.
export function layoutCurrentView(nodes, edges, visibleIds, mode = 'bilateral', focusRootId = null, showThumbnails = true, spacing = {}) {
  let shown = nodes.filter((node) => visibleIds.has(node.id));
  if (!shown.length) return nodes;
  if (focusRootId) shown = [...shown.filter((node) => node.id === focusRootId), ...shown.filter((node) => node.id !== focusRootId)];
  const shownEdges = edges.filter((edge) => visibleIds.has(edge.source_node_id) && visibleIds.has(edge.target_node_id));
  const arranged = computeAutoLayout(shown, shownEdges, mode, showThumbnails, spacing);
  const anchor = focusRootId && shown.find((node) => node.id === focusRootId);
  const nextPositions = new Map(arranged.map((node) => [node.id, {
    x: node.x + (anchor ? anchor.x : 0), y: node.y + (anchor ? anchor.y : 0)
  }]));
  const deltas = new Map(shown.map((node) => {
    const next = nextPositions.get(node.id);
    return [node.id, { x: next.x - node.x, y: next.y - node.y }];
  }));
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const nearest = new Map([...visibleIds].map((id) => [id, id]));
  const nearestShownAncestor = (nodeId) => {
    const path = [];
    const seen = new Set();
    let id = nodeId;
    while (id && !nearest.has(id) && !seen.has(id)) {
      seen.add(id);
      path.push(id);
      id = parents.get(id);
    }
    const ancestor = nearest.get(id) || null;
    for (const item of path) nearest.set(item, ancestor);
    return ancestor;
  };
  return nodes.map((node) => {
    const position = nextPositions.get(node.id);
    if (position) return { ...node, ...position };
    const delta = deltas.get(nearestShownAncestor(node.id));
    return delta ? { ...node, x: node.x + delta.x, y: node.y + delta.y } : node;
  });
}
