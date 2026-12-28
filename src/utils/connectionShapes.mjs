import { isHierarchy } from '../../shared/hierarchy.mjs';
import { LAYOUT_SPACING, RIB_SLOPE } from './treeLayouts.mjs';

// How the connections from an idea to its children should run, read from where
// the cards are. No layout is stored: a family that is arranged as a row, a
// column, a list, a timeline or a fishbone is recognized by its geometry, so its
// connections stay right after moving one card, and new children can join it.
//
// Shapes of a connection:
//   down          to a row of children below
//   right, left   to a column of children beside the parent
//   list-down/-up to a list below or above, indented from the parent's middle
//   axis          along a timeline, from the previous idea on it
//   rib-up/-down  along a fishbone's spine, then up or down a slanted rib
//   twig          from a fishbone's rib to an idea along it
// Any other connection has none, and picks its sides by direction alone.

// Room between cards that still counts as beside or below each other.
const APART = 8;
// Where a listed card may start, from its parent's middle, and how close the first
// one is. Renaming a card widens it around its center, so it may even start left of it.
const LIST_INDENT = [-50, 64];
const LIST_GAP = 64;
// A list with the exact indent of the layouts can hang lower, clear of a tall card or a boundary.
const FAR_LIST_GAP = 600;
const RIB_STEP = 30;
// How far from its rib a card still tells that a single main idea has one.
const TWIG = 130;
// Most of a family has to agree, so that one moved card does not change the rest.
const mostly = (count, all) => count >= 2 && count >= all * 0.6;

const left = (box) => box.x - box.width / 2;
const right = (box) => box.x + box.width / 2;
const top = (box) => box.y - box.height / 2;
const bottom = (box) => box.y + box.height / 2;

// Where the rib of a fishbone's main idea is, at height y.
export const ribAt = (main, y) => main.x - RIB_SLOPE * Math.max(0, Math.abs(main.y - y) - main.height / 2);

/**
 * Returns edge id -> shape for the hierarchy connections that have one. nodes
 * and dimensions map an id to its idea and its { width, height }.
 */
export function connectionShapes(nodes, dimensions, edges) {
  // This runs on every frame of a drag: one plain object for each connection.
  const card = (node, edge) => {
    const { width, height } = dimensions.get(node.id);
    return { edge, id: node.id, x: node.x, y: node.y, width, height };
  };
  const families = new Map();
  for (const edge of edges) {
    if (!isHierarchy(edge)) continue;
    const source = nodes.get(edge.source_node_id), target = nodes.get(edge.target_node_id);
    if (!source || !target) continue;
    let family = families.get(edge.source_node_id);
    if (!family) families.set(edge.source_node_id, family = { parent: card(source, null), kids: [] });
    family.kids.push(card(target, edge.id));
  }
  const shapes = new Map();
  const mains = new Map();
  for (const [id, { parent, kids }] of families) {
    const ribs = kids.length > 1 ? fishbone(parent, kids) : loneRib(parent, kids[0], families.get(kids[0].id)?.kids) ? kids : null;
    if (!ribs) continue;
    families.delete(id);
    for (const kid of ribs) {
      shapes.set(kid.edge, kid.y < parent.y ? 'rib-up' : 'rib-down');
      mains.set(kid.id, { ...kid, spine: parent.y });
    }
  }
  for (const [id, { parent, kids }] of families) {
    const main = mains.get(id);
    const twigs = main ? kids.filter((kid) => (kid.y - main.y) * (main.spine - kid.y) > 0 && right(kid) > ribAt(main, kid.y)) : [];
    if (twigs.length) for (const kid of twigs) shapes.set(kid.edge, 'twig');
    else {
      const [shape, members] = familyShape(parent, kids);
      if (shape) for (const kid of members) shapes.set(kid.edge, shape);
    }
  }
  return shapes;
}

// Main ideas equally far above and below their parent, one further along than the other.
function fishbone(parent, kids) {
  const distance = median(kids.map((kid) => Math.abs(kid.y - parent.y)));
  const ribs = kids.filter((kid) => Math.abs(Math.abs(kid.y - parent.y) - distance) <= 1.5
    && Math.abs(kid.y - parent.y) > kid.height / 2 + APART && ribAt(kid, parent.y) >= right(parent));
  if (!mostly(ribs.length, kids.length)) return null;
  if (ribs.every((kid) => kid.y < parent.y) || ribs.every((kid) => kid.y > parent.y)) return null;
  ribs.sort((a, b) => a.x - b.x);
  return ribs.every((kid, index) => !index || (kid.x - ribs[index - 1].x >= RIB_STEP && left(kid) - left(ribs[index - 1]) >= RIB_STEP)) ? ribs : null;
}

// A single main idea has a rib when its own children lie along one.
function loneRib(parent, main, kids = []) {
  if (kids.length < 2 || ribAt(main, parent.y) < right(parent)) return false;
  const along = kids.every((kid) => (kid.y - main.y) * (parent.y - kid.y) > 0 && Math.abs(left(kid) - ribAt(main, kid.y)) <= TWIG);
  const near = kids.reduce((a, b) => Math.abs(a.y - main.y) < Math.abs(b.y - main.y) ? a : b);
  const far = kids.reduce((a, b) => Math.abs(a.y - main.y) > Math.abs(b.y - main.y) ? a : b);
  return along && left(near) - left(far) >= APART;
}

function familyShape(parent, kids) {
  const count = kids.length;
  const axis = kids.filter((kid) => Math.abs(kid.y - parent.y) <= 1.5 && left(kid) >= right(parent));
  if (mostly(axis.length, count)) return ['axis', axis];

  const below = kids.filter((kid) => top(kid) >= bottom(parent) + APART);
  const above = kids.filter((kid) => bottom(kid) <= top(parent) - APART);
  const listed = (group, gap) => {
    const members = group.filter((kid) => left(kid) - parent.x >= LIST_INDENT[0] && left(kid) - parent.x <= LIST_INDENT[1]);
    const exact = members.filter((kid) => Math.abs(left(kid) - parent.x - LAYOUT_SPACING.indent) <= 1.5).length;
    const reach = exact >= count * 0.6 ? FAR_LIST_GAP : LIST_GAP;
    if (!members.length || members.length < count * 0.6 || Math.min(...members.map(gap)) > reach) return null;
    // A card further right still hangs from the list's line, such as a new idea without room at the end of it.
    return group.filter((kid) => left(kid) - parent.x >= LIST_INDENT[0]);
  };
  const down = listed(below, (kid) => top(kid) - bottom(parent));
  if (down) return ['list-down', down];
  const up = listed(above, (kid) => top(parent) - bottom(kid));
  if (up) return ['list-up', up];

  if (count === 1) return below.length && Math.abs(kids[0].x - parent.x) <= 1.5 ? ['down', kids] : [];
  const row = level(below, 'y', top, bottom);
  if (mostly(row.length, count)) return ['down', row];
  for (const [shape, beside] of [['right', kids.filter((kid) => left(kid) >= right(parent) + APART)], ['left', kids.filter((kid) => right(kid) <= left(parent) - APART)]]) {
    const column = level(beside, 'x', left, right);
    if (mostly(column.length, count)) return [shape, column];
  }
  return [];
}

// The cards that the middle line of the group passes through.
function level(group, axis, from, to) {
  const line = median(group.map((kid) => kid[axis]));
  return group.filter((kid) => from(kid) <= line && to(kid) >= line);
}

const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
