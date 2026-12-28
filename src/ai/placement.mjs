import { childrenEdges } from '../../shared/hierarchy.mjs';
import { findSmartChildPosition, getNodeDimensions } from '../utils/edgeRouter.js';

const COLUMN = 320;

// Positions for ideas added to a map, as { id: { x, y } }. Existing ideas stay
// put: each new branch forms a block beside its parent, in the first free space
// below the ideas already there.
export function placeIdeas(nodes, edges, createdIds, showThumbnails = true) {
  const created = new Set(createdIds);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map();
  for (const edge of edges) {
    if (created.has(edge.target_node_id) && edge.kind === 'hierarchy') children.set(edge.source_node_id, null);
  }
  for (const id of children.keys()) children.set(id, childrenEdges(edges, id).map((edge) => edge.target_node_id).filter((child) => created.has(child)));
  const placed = nodes.filter((node) => !created.has(node.id));
  const size = (node) => getNodeDimensions(node, showThumbnails);
  const positions = {};

  for (const [parentId, starts] of children) {
    if (created.has(parentId)) continue;
    const parent = byId.get(parentId);
    const first = findSmartChildPosition(parent, placed, edges.filter((edge) => !created.has(edge.target_node_id)), showThumbnails);
    const side = first.x < parent.x ? -1 : 1;
    // Rows count leaves; a branch sits in the middle of its own.
    const block = [];
    let rows = 0;
    const lay = (id, column) => {
      const kids = children.get(id) || [];
      const ys = kids.map((kid) => lay(kid, column + 1));
      const row = kids.length ? (ys[0] + ys.at(-1)) / 2 : rows++;
      block.push({ id, column, row });
      return row;
    };
    for (const id of starts) lay(id, 1);
    const height = Math.max(...block.map(({ id }) => size(byId.get(id)).height));
    const wide = Math.max(142, ...block.map(({ id }) => size(byId.get(id)).width));
    const gap = Math.max(92, height + 40);
    const column = Math.max(COLUMN, wide + 90);
    const depth = Math.max(...block.map((item) => item.column));
    const span = (rows - 1) * gap;
    // Beside a parent with no ideas on this side, center on it; else go below.
    let top = first.y === Math.round(parent.y) ? parent.y - span / 2 : first.y;
    const near = parent.x + side * COLUMN;
    const far = near + side * (depth - 1) * column;
    const [left, right] = [Math.min(near, far) - wide / 2 - 12, Math.max(near, far) + wide / 2 + 12];
    const inWay = placed.filter((node) => node.id !== parentId && node.x + size(node).width / 2 > left && node.x - size(node).width / 2 < right)
      .map((node) => ({ from: node.y - size(node).height / 2 - 20, to: node.y + size(node).height / 2 + 20 })).sort((a, b) => a.from - b.from);
    for (const { from, to } of inWay) if (from < top + span + height / 2 && to > top - height / 2) top = to + height / 2;
    for (const item of block) {
      const position = { x: Math.round(near + side * (item.column - 1) * column), y: Math.round(top + item.row * gap) };
      positions[item.id] = position;
      placed.push({ ...byId.get(item.id), ...position });
    }
  }
  return positions;
}
