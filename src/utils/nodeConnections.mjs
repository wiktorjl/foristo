import { childrenEdges, isHierarchy } from '../../shared/hierarchy.mjs';

// The ideas connected to one idea: its parents and its children in order, and
// each cross-link with the idea at its other end and whether it points there. Edges to ideas that are not
// in nodes are left out.
export function nodeConnections(nodeId, nodes, edges) {
  const nodeById = (id) => nodes.find((node) => node.id === id);
  const parents = edges.filter((edge) => isHierarchy(edge) && edge.target_node_id === nodeId)
    .map((edge) => nodeById(edge.source_node_id)).filter(Boolean);
  const children = childrenEdges(edges, nodeId).map((edge) => nodeById(edge.target_node_id)).filter(Boolean);
  const crossLinks = edges.filter((edge) => !isHierarchy(edge) && (edge.source_node_id === nodeId || edge.target_node_id === nodeId))
    .map((edge) => ({ edge, outgoing: edge.source_node_id === nodeId, node: nodeById(edge.source_node_id === nodeId ? edge.target_node_id : edge.source_node_id) }))
    .filter((link) => link.node);
  return { parents, children, crossLinks, count: parents.length + children.length + crossLinks.length };
}
