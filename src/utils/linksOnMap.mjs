import { findOutgoingWikiLinks, noteLinkResolver } from './noteTree.mjs';

/**
 * The [[links]] written in notes that the map does not show yet, as pairs of
 * ideas { from, to } in the order of the notes. Two ideas that are connected in
 * any way, or that link to each other, need one line at most. from, when given,
 * is the only idea whose note counts.
 */
export function linksNotOnMap(nodes, edges, from = null) {
  const resolve = noteLinkResolver(nodes.map((node) => [node.id, node.label]));
  const pair = (a, b) => (a < b ? `${a} ${b}` : `${b} ${a}`);
  const connected = new Set(edges.map((edge) => pair(edge.source_node_id, edge.target_node_id)));
  const links = [];
  for (const node of nodes) {
    if ((from && node.id !== from) || !node.description?.includes('[[')) continue;
    for (const { id } of findOutgoingWikiLinks(node.description, resolve)) {
      if (!id || id === node.id || connected.has(pair(node.id, id))) continue;
      connected.add(pair(node.id, id));
      links.push({ from: node.id, to: id });
    }
  }
  return links;
}
