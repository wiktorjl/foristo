import { childIndex, isHierarchy } from '../../shared/hierarchy.mjs';
import { groupMembers } from '../../shared/ideaGroups.mjs';

// Where boundaries and summary brackets are drawn. The canvas and visual export
// share this, so an exported map matches the screen.
const PADDING = 18;
const NESTED_PADDING = 10;
const LABEL_SPACE = 20;
const BRACKET_GAP = 14;
const BRACKET_WIDTH = 16;
export const SUMMARY_LABEL_WIDTH = 200;
const SUMMARY_LINE_HEIGHT = 17;

const union = (a, b) => a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b;
const grow = (box, by) => ({ minX: box.minX - by, minY: box.minY - by, maxX: box.maxX + by, maxY: box.maxY + by });
const NO_GROUPS = Object.freeze([]);

// Which groups have something to draw: all but the positions, so that a drag
// need not work it out again on every frame. Groups are kept on any idea, drawn
// or not; drawnIds is a Set of the ideas on screen, and a group whose members
// are all hidden or gone is left out. A group comes after those inside it.
export function drawnGroups(nodes, edges, drawnIds) {
  if (!nodes.some((node) => node.groups?.length)) return NO_GROUPS;
  const children = childIndex(edges);
  const present = new Set(nodes.map((node) => node.id));
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const items = [];
  for (const owner of nodes) {
    for (const group of owner.groups || []) {
      const covered = [...groupMembers(edges, group, children)].filter((id) => present.has(id));
      const memberIds = covered.filter((id) => drawnIds.has(id));
      if (!memberIds.length) continue;
      items.push({ ownerId: owner.id, group, memberIds, count: covered.length,
        // A summary faces away from the idea above its members.
        aboveId: group.node_ids.includes(owner.id) ? parents.get(owner.id) : owner.id });
    }
  }
  items.sort((a, b) => a.memberIds.length - b.memberIds.length || Number(a.group.kind === 'summary') - Number(b.group.kind === 'summary'));
  items.forEach((item, index) => {
    const covered = new Set(item.memberIds);
    item.inside = items.slice(0, index).filter((other) => other.memberIds.every((id) => covered.has(id)));
  });
  return items;
}

// The shapes of drawnGroups' items, outermost first, so that nested ones are
// painted over the ones around them. byId holds the ideas with their current
// positions; dimensions maps an idea to its { width, height }.
//
// Each result has ownerId, group, memberIds (drawn ones), count (of all ideas it
// covers), bounds (the outline of a boundary, or the area a summary's bracket
// and text take up), and:
// - boundary: labelAt, the label's top left corner;
// - summary: side ('E' or 'W', facing away from the idea above), path (the
//   bracket), labelAt, the point beside the bracket's tip where the text starts
//   (E) or ends (W), vertically centered, and its labelWidth.
export function placeGroups(items, byId, dimensions) {
  const placed = new Map();
  for (const item of items) {
    let cards = null;
    for (const id of item.memberIds) {
      const node = byId.get(id);
      const { width, height } = dimensions(node);
      cards = union(cards, { minX: node.x - width / 2, maxX: node.x + width / 2, minY: node.y - height / 2, maxY: node.y + height / 2 });
    }
    const nested = item.inside.map((other) => placed.get(other).bounds);
    const { ownerId, group, memberIds, count } = item;
    placed.set(item, { ownerId, group, memberIds, count,
      ...(group.kind === 'summary' ? summary(group, nested.reduce(union, cards), cards, byId.get(item.aboveId)) : boundary(group, cards, nested)) });
  }
  const area = ({ bounds }) => (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY);
  return [...placed.values()].sort((a, b) => area(b) - area(a));
}

// Both steps at once, for a map that is drawn once. `nodes` are the drawn ideas
// and `allNodes` every idea of the project.
export function groupGeometry(nodes, edges, dimensions, allNodes = nodes) {
  const drawn = new Map(nodes.map((node) => [node.id, node]));
  return placeGroups(drawnGroups(allNodes, edges, drawn), new Map([...allNodes, ...nodes].map((node) => [node.id, node])), dimensions);
}

function boundary(group, cards, nested) {
  const bounds = nested.reduce((box, other) => union(box, grow(other, NESTED_PADDING)), grow(cards, PADDING));
  if (group.label) bounds.minY -= LABEL_SPACE;
  return { bounds, labelAt: { x: bounds.minX + 12, y: bounds.minY + 6 } };
}

function summary(group, inner, cards, above) {
  const side = above && (cards.minX + cards.maxX) / 2 < above.x ? 'W' : 'E';
  const sign = side === 'E' ? 1 : -1;
  const start = (side === 'E' ? inner.maxX : inner.minX) + sign * BRACKET_GAP;
  const middle = start + sign * BRACKET_WIDTH / 2;
  const tip = start + sign * BRACKET_WIDTH;
  const y = (inner.minY + inner.maxY) / 2;
  const bend = Math.min(8, (inner.maxY - inner.minY) / 4);
  const path = `M ${start} ${inner.minY} Q ${middle} ${inner.minY} ${middle} ${inner.minY + bend} L ${middle} ${y - bend} Q ${middle} ${y} ${tip} ${y}`
    + ` Q ${middle} ${y} ${middle} ${y + bend} L ${middle} ${inner.maxY - bend} Q ${middle} ${inner.maxY} ${start} ${inner.maxY}`;
  // About how much room the text takes; the canvas wraps it at this width.
  const textWidth = group.label.length * 7.5;
  const labelWidth = group.label ? Math.min(SUMMARY_LABEL_WIDTH, textWidth + 20) : 0;
  const labelHeight = group.label ? Math.ceil(textWidth * 1.1 / (SUMMARY_LABEL_WIDTH - 20)) * SUMMARY_LINE_HEIGHT + 8 : 0;
  const labelAt = { x: tip + sign * 6, y };
  const end = labelAt.x + sign * labelWidth;
  return { side, path, labelAt, labelWidth, bounds: { minX: Math.min(start, end), maxX: Math.max(start, end),
    minY: Math.min(inner.minY, y - labelHeight / 2), maxY: Math.max(inner.maxY, y + labelHeight / 2) } };
}
