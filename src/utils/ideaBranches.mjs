import { childrenEdges, compareSiblings, descendants, isHierarchy } from '../../shared/hierarchy.mjs';
import { ideaDefaults } from '../../shared/ideaFields.mjs';
import { remapGroups, topmostIdeas } from '../../shared/ideaGroups.mjs';
import { getNodeDimensions } from './edgeRouter.js';
import { clientId } from './randomId.mjs';

// Building blocks for anything that adds whole branches at once: pasting,
// duplicating, structured text, and templates. They produce complete ideas and
// connections, which useBulkActions' insertIdeas adds in one saved, undoable step.

/**
 * The branches below (and including) some ideas, as they are: roots are the
 * topmost of the ids, in sibling order, edges every connection within the copy.
 */
export function readBranches(nodes, edges, ids) {
  const rootIds = topmostIdeas(edges, ids);
  const included = new Set(rootIds.flatMap((id) => descendants(edges, id)));
  const place = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge]));
  rootIds.sort((a, b) => {
    const first = place.get(a), second = place.get(b);
    return first && second && first.source_node_id === second.source_node_id ? compareSiblings(first, second) : 0;
  });
  return { rootIds, nodes: nodes.filter((node) => included.has(node.id)),
    edges: edges.filter((edge) => included.has(edge.source_node_id) && included.has(edge.target_node_id)) };
}

/**
 * New ideas and connections with the content of `source` ({ rootIds, nodes,
 * edges }, as readBranches returns), for the project mapId. The roots go below
 * parentId from sibling position `order`, or stay separate when it is null.
 * Positions are copied; use placeBranches to find room for them. Files must
 * already belong to the project (see `node` for changing each copied idea).
 */
export function copyBranches(source, { mapId, parentId = null, order = 0, now = new Date(), node: adjust = (node) => node }) {
  const ids = new Map(source.nodes.map((node) => [node.id, clientId('node')]));
  // Creation times order separate trees and break ties, so keep them distinct.
  const time = (index) => new Date(now.getTime() + index).toISOString();
  const nodes = source.nodes.map((node, index) => {
    const { map_title: _title, content_revision: _revision, ...content } = structuredClone(node);
    return adjust({ ...ideaDefaults(), ...content, id: ids.get(node.id), map_id: mapId, is_root: 0,
      groups: remapGroups(node.groups, (id) => ids.get(id), () => clientId('group')),
      created_at: time(index), updated_at: now.toISOString() }, node);
  });
  const edges = source.edges.map((edge) => ({ id: clientId('edge'), map_id: mapId, source_node_id: ids.get(edge.source_node_id),
    target_node_id: ids.get(edge.target_node_id), kind: edge.kind, sort_order: isHierarchy(edge) ? edge.sort_order : null,
    label: edge.label || '', created_at: now.toISOString() }));
  const rootIds = source.rootIds.map((id) => ids.get(id));
  if (parentId) edges.unshift(...attach(rootIds, { mapId, parentId, order, now }));
  return { nodes, edges, rootIds, ids };
}

const attach = (rootIds, { mapId, parentId, order, now }) => rootIds.map((id, index) => ({ id: clientId('edge'), map_id: mapId,
  source_node_id: parentId, target_node_id: id, kind: 'hierarchy', sort_order: order + index, label: '', created_at: now.toISOString() }));

/**
 * New ideas for an outline: a list of { label, description?, children?, ...idea
 * fields }. Without a color of their own, ideas take `color`.
 */
export function outlineBranches(outline, { mapId, parentId = null, order = 0, color = 'default', now = new Date() }) {
  const nodes = [];
  const edges = [];
  const add = (item, parent, position) => {
    const { children = [], ...fields } = item;
    const id = clientId('node');
    nodes.push({ ...ideaDefaults(), color, ...fields, id, map_id: mapId, is_root: 0, x: 0, y: 0,
      created_at: new Date(now.getTime() + nodes.length).toISOString(), updated_at: now.toISOString() });
    if (parent) edges.push({ id: clientId('edge'), map_id: mapId, source_node_id: parent, target_node_id: id,
      kind: 'hierarchy', sort_order: position, label: '', created_at: now.toISOString() });
    children.forEach((child, index) => add(child, id, index));
    return id;
  };
  const rootIds = outline.map((item, index) => add(item, parentId, order + index));
  return { nodes, edges, rootIds };
}

const COLUMN_GAP = 90;
const ROW_GAP = 28;

/**
 * Gives new branches positions that overlap no existing idea. Below a parent
 * they are arranged as a tree growing away from the project's root, beside the
 * parent's children; without one they keep their shape and move, as a block, to
 * the nearest free place at `at` ({ x, y }). Returns the ideas with positions.
 */
export function placeBranches(existing, { nodes, edges, rootIds }, { parentId = null, at = null, keepShape = false, edges: existingEdges = [], showThumbnails = true } = {}) {
  const size = (node) => getNodeDimensions(node, showThumbnails);
  const parent = existing.find((node) => node.id === parentId);
  const boxes = existing.map((node) => box(node, size(node)));
  if (!parent || keepShape) {
    const anchor = at || (parent ? { x: parent.x + 320, y: parent.y } : { x: 0, y: 0 });
    const first = nodes.find((node) => node.id === rootIds[0]) || nodes[0];
    const moved = nodes.map((node) => ({ ...node, x: Math.round(node.x - first.x + anchor.x), y: Math.round(node.y - first.y + anchor.y) }));
    return clear(moved, boxes, size);
  }
  const root = existing.find((node) => node.is_root);
  const children = childrenEdges(existingEdges, parent.id).map((edge) => existing.find((node) => node.id === edge.target_node_id)).filter(Boolean);
  const west = children.filter((node) => node.x < parent.x);
  let direction = root && parent.id !== root.id && parent.x < root.x ? -1 : 1;
  if (parent.is_root && children.length) direction = children.length - west.length <= west.length + 2 ? 1 : -1;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const below = new Map();
  for (const edge of edges.filter(isHierarchy).sort(compareSiblings)) {
    if (!byId.has(edge.source_node_id) || !byId.has(edge.target_node_id)) continue;
    if (!below.has(edge.source_node_id)) below.set(edge.source_node_id, []);
    below.get(edge.source_node_id).push(edge.target_node_id);
  }
  // Columns by depth, each as wide as its widest card; rows by leaf.
  const levels = [];
  const queue = rootIds.map((id) => [id, 0]);
  for (let index = 0; index < queue.length; index++) {
    const [id, depth] = queue[index];
    levels[depth] = Math.max(levels[depth] || 0, size(byId.get(id)).width);
    for (const child of below.get(id) || []) queue.push([child, depth + 1]);
  }
  const columns = [];
  let edgeX = parent.x + direction * size(parent).width / 2;
  for (const width of levels) {
    columns.push(edgeX + direction * (COLUMN_GAP + width / 2));
    edgeX += direction * (COLUMN_GAP + width);
  }
  const positions = new Map();
  let cursor = 0;
  // Children first, so that a parent can be centered beside them. Iterative:
  // imported outlines can be nested deeper than the call stack.
  const spans = new Map();
  for (const rootId of rootIds) {
    const stack = [{ id: rootId, depth: 0, next: 0, start: cursor }];
    while (stack.length) {
      const frame = stack.at(-1);
      const kids = below.get(frame.id) || [];
      if (frame.next < kids.length) { stack.push({ id: kids[frame.next++], depth: frame.depth + 1, next: 0, start: cursor }); continue; }
      stack.pop();
      const { height } = size(byId.get(frame.id));
      let y;
      if (kids.length) {
        y = (spans.get(kids[0]) + spans.get(kids.at(-1))) / 2;
        // A card taller than its branch would reach into the one above it.
        const shift = frame.start - (y - height / 2);
        if (shift > 0) {
          const inside = [...kids];
          for (let index = 0; index < inside.length; index++) {
            const id = inside[index];
            spans.set(id, spans.get(id) + shift);
            positions.get(id).y += shift;
            inside.push(...(below.get(id) || []));
          }
          y += shift;
          cursor += shift;
        }
        cursor = Math.max(cursor, y + height / 2 + ROW_GAP);
      } else {
        y = cursor + height / 2;
        cursor += height + ROW_GAP;
      }
      spans.set(frame.id, y);
      positions.set(frame.id, { x: columns[frame.depth], y });
    }
  }
  const siblings = direction > 0 ? children.filter((node) => node.x >= parent.x) : west;
  const total = cursor - ROW_GAP;
  const top = siblings.length ? Math.max(...siblings.map((node) => node.y + size(node).height / 2)) + ROW_GAP : parent.y - total / 2;
  const placed = nodes.map((node) => {
    const position = positions.get(node.id) || { x: columns[0], y: 0 };
    return { ...node, x: Math.round(position.x), y: Math.round(top + position.y) };
  });
  return clear(placed, boxes, size);
}

const box = (node, { width, height }) => ({ left: node.x - width / 2, right: node.x + width / 2, top: node.y - height / 2, bottom: node.y + height / 2 });

// Moves the block down until none of its cards touches an existing one.
function clear(nodes, obstacles, size) {
  const cards = nodes.map((node) => box(node, size(node)));
  if (!cards.length) return nodes;
  const left = Math.min(...cards.map((card) => card.left)), right = Math.max(...cards.map((card) => card.right));
  const near = obstacles.filter((item) => item.right + 12 > left && item.left - 12 < right);
  let shift = 0;
  for (let attempt = 0; attempt < 200; attempt++) {
    let push = 0;
    for (const item of near) {
      for (const card of cards) {
        if (card.left < item.right + 12 && card.right > item.left - 12 && card.top + shift < item.bottom + 14 && card.bottom + shift > item.top - 14) {
          push = Math.max(push, item.bottom + 14 - (card.top + shift));
        }
      }
    }
    if (!push) break;
    shift += Math.ceil(push);
  }
  return shift ? nodes.map((node) => ({ ...node, y: node.y + shift })) : nodes;
}
