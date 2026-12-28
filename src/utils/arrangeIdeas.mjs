import { isHierarchy } from '../../shared/hierarchy.mjs';
import { nodeBounds } from './viewport.mjs';

const middle = (from, to) => (from + to) / 2;
const ALIGN = {
  left: (box, all) => ({ x: all.minX - box.minX }),
  center: (box, all) => ({ x: middle(all.minX, all.maxX) - middle(box.minX, box.maxX) }),
  right: (box, all) => ({ x: all.maxX - box.maxX }),
  top: (box, all) => ({ y: all.minY - box.minY }),
  middle: (box, all) => ({ y: middle(all.minY, all.maxY) - middle(box.minY, box.maxY) }),
  bottom: (box, all) => ({ y: all.maxY - box.maxY })
};

// Equal gaps between the cards along one axis; the outermost two stay in place.
function distribute(boxes, [axis, min, max]) {
  const ordered = boxes.slice().sort((a, b) => middle(a[min], a[max]) - middle(b[min], b[max]));
  const span = ordered.at(-1)[max] - ordered[0][min];
  const gap = (span - ordered.reduce((sum, box) => sum + box[max] - box[min], 0)) / (ordered.length - 1);
  let at = ordered[0][min];
  return new Map(ordered.map((box) => {
    const shift = at - box[min];
    at += box[max] - box[min] + gap;
    return [box.id, { [axis]: shift }];
  }));
}

/**
 * New positions, as a Map of id to { x, y }, that align or evenly space the
 * cards of the chosen ideas. Ideas below them that were not chosen themselves
 * keep their place relative to the closest chosen idea above. how is a key of
 * ALIGN, 'horizontal' or 'vertical'; spacing needs three ideas.
 */
export function arrangeIdeas(nodes, edges, ids, how, sizeOf) {
  const chosen = new Set(ids);
  const boxes = nodes.filter((node) => chosen.has(node.id)).map((node) => ({ id: node.id, ...nodeBounds(node, sizeOf(node)) }));
  const spacing = { horizontal: ['x', 'minX', 'maxX'], vertical: ['y', 'minY', 'maxY'] }[how];
  if (boxes.length < (spacing ? 3 : 2)) return new Map();
  const bounds = boxes.reduce((all, box) => ({ minX: Math.min(all.minX, box.minX), maxX: Math.max(all.maxX, box.maxX),
    minY: Math.min(all.minY, box.minY), maxY: Math.max(all.maxY, box.maxY) }));
  const shifts = spacing ? distribute(boxes, spacing) : new Map(boxes.map((box) => [box.id, ALIGN[how](box, bounds)]));
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const shiftOf = (id) => {
    const path = [];
    while (id && !shifts.has(id)) { shifts.set(id, null); path.push(id); id = parents.get(id); }
    const shift = shifts.get(id) || null;
    for (const item of path) shifts.set(item, shift);
    return shift;
  };
  const moved = new Map();
  for (const node of nodes) {
    const shift = shiftOf(node.id);
    const x = Math.round(node.x + (shift?.x || 0)), y = Math.round(node.y + (shift?.y || 0));
    if (shift && (x !== node.x || y !== node.y)) moved.set(node.id, { x, y });
  }
  return moved;
}
