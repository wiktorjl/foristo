import { isHierarchy } from '../../shared/hierarchy.mjs';
import { buildNoteTree, findOutgoingWikiLinks, noteHeadings, noteLinkResolver, notePath } from '../utils/noteTree.mjs';
import { sliceText } from '../utils/sliceText.mjs';

// Ideas are replaced when they change, so headings are kept with the idea they
// were read from: editing one note renews only its own.
const sections = new WeakMap();

// Lowercase text whose offsets still match the original. A few characters,
// such as İ, get longer in lowercase; those stay as they are.
export function foldText(text) {
  const folded = text.toLowerCase();
  if (folded.length === text.length) return folded;
  return Array.from(text, (char) => char.toLowerCase().length === char.length ? char.toLowerCase() : char).join('');
}

export const noteText = (node) => node.description || '';

// A note's headings, each with the offset of its line in the note.
export function noteSections(node) {
  if (!sections.has(node)) {
    const text = noteText(node);
    const headings = noteHeadings(text);
    const starts = [0];
    if (headings.length) for (const match of text.matchAll(/\r\n?|\n/g)) starts.push(match.index + match[0].length);
    sections.set(node, headings.map(({ level, text: title, line }) => ({ level, title, offset: starts[line] })));
  }
  return sections.get(node);
}

export const noteExcerpt = (node, length = 300) => sliceText(noteText(node), 0, length).replace(/\s+/g, ' ').trim();

// A read-only view of the open project for AI tools: who is above, under and
// linked to each idea, in the order the map and the Notes sidebar show them.
export function createWorkspaceModel({ map, nodes, edges }) {
  const tree = buildNoteTree(nodes, edges, map.root_node_id);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childIds = (id) => (tree.childrenById.get(id) || []).map((note) => note.id);

  // Every idea once, each branch before the next, with its depth.
  const depths = new Map();
  function visit(rootIds, rootDepth = 0) {
    const order = [];
    const stack = rootIds.map((id) => [id, rootDepth]).reverse();
    const seen = new Set();
    while (stack.length) {
      const [id, depth] = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(id);
      depths.set(id, depth);
      for (const child of childIds(id).reverse()) stack.push([child, depth + 1]);
    }
    return order;
  }
  const order = visit(tree.roots.map((root) => root.id));

  const linksById = new Map();
  for (const edge of edges) {
    if (isHierarchy(edge) || !byId.has(edge.source_node_id) || !byId.has(edge.target_node_id)) continue;
    for (const id of new Set([edge.source_node_id, edge.target_node_id])) {
      if (!linksById.has(id)) linksById.set(id, []);
      linksById.get(id).push(edge);
    }
  }

  // Resolving [[links]] reads every note, so it waits until a tool asks.
  let wiki;
  function wikiLinks() {
    if (wiki) return wiki;
    const resolve = noteLinkResolver(nodes.map((node) => [node.id, node.label]));
    const incoming = new Map();
    const outgoing = new Map();
    for (const node of nodes) {
      if (!noteText(node).includes('[[')) continue;
      const links = findOutgoingWikiLinks(noteText(node), resolve, byId);
      outgoing.set(node.id, links.map(({ id, title }) => ({ id, title })));
      for (const { id } of links) {
        if (!id || id === node.id) continue;
        if (!incoming.has(id)) incoming.set(id, []);
        incoming.get(id).push(node.id);
      }
    }
    wiki = { incoming, outgoing };
    return wiki;
  }

  return {
    map, nodes, byId, order, childIds,
    rootIds: tree.roots.map((root) => root.id),
    depth: (id) => depths.get(id) ?? 0,
    parentId: (id) => tree.parentById.get(id) ?? null,
    childCount: (id) => tree.childrenById.get(id)?.length ?? 0,
    // The ideas above one, outermost first.
    ancestors: (id) => notePath(tree, id).map((note) => byId.get(note.id)),
    // An idea and everything under it, in map order.
    subtree: (id) => visit([id], depths.get(id) ?? 0),
    crossLinks: (id) => linksById.get(id) || [],
    crossLinkCount: edges.filter((edge) => !isHierarchy(edge)).length,
    linksTo: (id) => wikiLinks().outgoing.get(id) || [],
    backlinks: (id) => wikiLinks().incoming.get(id) || [],
  };
}
