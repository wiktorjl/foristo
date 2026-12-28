import { getNodeDimensions } from '../edgeRouter.js';

const COLUMN_GAP = 100;
const ROW_GAP = 30;
// Room for the outline and label of a boundary around ideas.
const GROUP_GAP = 34;

// The most the ideas shown at first may spread and still fit a laptop screen at
// an overview zoom of 32%, where cards can be told apart.
const OVERVIEW = Object.freeze({ width: 3600, height: 1500 });

/**
 * Positions for a whole new map: branches left and right of the main idea, a
 * column for each level and a row for each leaf. "Arrange map" does the same,
 * but gives every row the height of the tallest card, and recurses, which files
 * nested thousands of levels deep would not survive.
 *
 * folded lists the ideas whose branches open collapsed. Room is kept for what
 * they hide, unless that would push the ideas that do show too far apart to see
 * together. Then those are placed as if nothing were hidden, and what a folded
 * idea hides lies beside it, over its neighbors, until the map is arranged again.
 */
export function layoutProject(ideas, folded = []) {
  const children = ideas.map(() => []);
  ideas.forEach((idea, index) => { if (idea.parent >= 0) children[idea.parent].push(index); });
  const sizes = ideas.map((idea, index) => getNodeDimensions({ ...idea.data, label: idea.label, is_root: index === 0 ? 1 : 0 }));
  const roomy = place(ideas, children, sizes, new Set());
  const closed = new Set(folded);
  if (!closed.size) return roomy;
  const hidden = [];
  ideas.forEach(({ parent }, index) => { hidden[index] = parent >= 0 && (hidden[parent] || closed.has(parent)); });
  const shown = roomy.filter((_, index) => !hidden[index]);
  const spread = (axis) => shown.reduce((most, item) => Math.max(most, item[axis]), -Infinity) - shown.reduce((least, item) => Math.min(least, item[axis]), Infinity);
  return spread('x') <= OVERVIEW.width && spread('y') <= OVERVIEW.height ? roomy : place(ideas, children, sizes, closed);
}

function place(ideas, children, sizes, folded) {
  const above = ideas.map(() => 0), below = ideas.map(() => 0);
  for (const idea of ideas) for (const group of idea.data.groups ?? []) {
    above[group.node_ids[0]] += GROUP_GAP;
    below[group.node_ids.at(-1)] += GROUP_GAP;
  }
  const shownChildren = (id) => folded.has(id) ? [] : children[id];
  const leaves = ideas.map(() => 0);
  for (let index = ideas.length - 1; index >= 0; index--) {
    leaves[index] ||= 1;
    if (ideas[index].parent >= 0 && !folded.has(ideas[index].parent)) leaves[ideas[index].parent] += leaves[index];
  }
  // The first branches go right until half of the map is there.
  const wings = [[], []];
  let right = 0;
  const total = children[0].reduce((sum, child) => sum + leaves[child], 0);
  for (const child of children[0]) {
    const wing = wings[1].length || (right && right + leaves[child] / 2 > total / 2) ? 1 : 0;
    wings[wing].push(child);
    if (!wing) right += leaves[child];
  }
  const positions = ideas.map(() => ({ x: 0, y: 0 }));
  // Branches beside the idea they belong to, and later what each folded one hides.
  const pending = wings.map((branches, side) => ({ branches, direction: side ? -1 : 1, from: 0 }));
  for (const { branches, direction, from } of pending) {
    const widths = [];
    const queue = branches.map((id) => [id, 0]);
    for (const [id, depth] of queue) {
      widths[depth] = Math.max(widths[depth] ?? 0, sizes[id].width);
      for (const child of shownChildren(id)) queue.push([child, depth + 1]);
    }
    const columns = [];
    let edge = Math.abs(positions[from].x) + sizes[from].width / 2;
    for (const width of widths) { columns.push(edge + COLUMN_GAP + width / 2); edge += COLUMN_GAP + width; }
    let cursor = 0;
    const placed = [];
    // Children before their parent, which is centered beside them.
    const stack = branches.map((id) => ({ id, depth: 0, next: 0 })).reverse();
    while (stack.length) {
      const frame = stack.at(-1);
      const kids = shownChildren(frame.id);
      if (!frame.next) { cursor += above[frame.id]; frame.top = cursor; }
      if (frame.next < kids.length) { stack.push({ id: kids[frame.next++], depth: frame.depth + 1, next: 0 }); continue; }
      stack.pop();
      const height = sizes[frame.id].height;
      const y = kids.length ? Math.max(frame.top + height / 2, (positions[kids[0]].y + positions[kids.at(-1)].y) / 2) : cursor + height / 2;
      cursor = Math.max(cursor, y + height / 2 + ROW_GAP) + below[frame.id];
      positions[frame.id] = { x: direction * columns[frame.depth], y };
      placed.push(frame.id);
    }
    const middle = (cursor - ROW_GAP) / 2;
    for (const id of placed) {
      positions[id].y += positions[from].y - middle;
      if (folded.has(id) && children[id].length) pending.push({ branches: children[id], direction, from: id });
    }
  }
  return positions.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }));
}
