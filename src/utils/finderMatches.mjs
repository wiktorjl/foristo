import { nameRank } from '../../shared/searchRank.mjs';

// Server matches may come from notes beyond the returned excerpt. Only local
// pending edits can override those results; a cached graph may be older. The
// closest name comes first, otherwise in the order given.
export function finderMatches({ query, currentMapId, localNodes, remoteNodes, pendingNodeIds }) {
  const matches = (node) => query
    ? node.label.toLowerCase().includes(query) || (node.description || '').toLowerCase().includes(query)
    : node.is_starred || node.map_id === currentMapId;
  const best = (nodes) => (query
    ? nodes.map((node) => ({ node, rank: nameRank(node.label, query) })).sort((a, b) => a.rank - b.rank).slice(0, 30).map(({ node }) => node)
    : nodes.slice(0, 8));
  if (!remoteNodes) return best(localNodes.filter(matches));
  const combined = new Map(remoteNodes.map((node) => [node.id, node]));
  const local = new Map(localNodes.map((node) => [node.id, node]));
  for (const id of pendingNodeIds) {
    const node = local.get(id);
    // Only the server says where an idea sits.
    if (node && matches(node)) combined.set(id, combined.get(id)?.path ? { ...node, path: combined.get(id).path } : node);
    else combined.delete(id);
  }
  return best([...combined.values()]);
}
