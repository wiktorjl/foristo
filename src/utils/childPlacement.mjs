import { descendants, isHierarchy } from '../../shared/hierarchy.mjs';
import { connectionShapes, ribAt } from './connectionShapes.mjs';
import { groupsWithout } from './groupLayout.mjs';
import { LAYOUT_SPACING, RIB_SLOPE } from './treeLayouts.mjs';

// About the size of a new idea's card, and the width a longer name will give it.
// Beside other cards it gets that much room, as it grows in both directions.
const NEW = { width: 142, height: 42 };
const NAMED = 240;
const { level, sibling, branch, indent, axis, rib } = LAYOUT_SPACING;

/**
 * Where a new child of `parent` belongs, judged by how the ideas around it are
 * arranged. In rows, lists, a timeline or a fishbone the result is { position };
 * an occupied place moves the child to the right, so that it stays near its
 * parent. Beside a column of children it is { side } (1 right, -1 left), with the
 * column's `left` edge in a logic chart; anywhere else it is empty.
 * size maps an idea to its { width, height }.
 */
export function layoutChildPosition(parent, nodes, edges, size) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const dimensions = new Map(nodes.map((node) => [node.id, size(node)]));
  const shapes = connectionShapes(byId, dimensions, edges);
  const card = (id) => {
    const { x, y } = byId.get(id), { width, height } = dimensions.get(id);
    return { x, y, width, height, left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
  };
  const own = card(parent.id);
  const incoming = edges.find((edge) => isHierarchy(edge) && edge.target_node_id === parent.id && byId.has(edge.source_node_id));
  const outgoing = edges.filter((edge) => isHierarchy(edge) && edge.source_node_id === parent.id && byId.has(edge.target_node_id));
  const kids = outgoing.filter((edge) => shapes.has(edge.id)).map((edge) => ({ ...card(edge.target_node_id), shape: shapes.get(edge.id) }));
  // Children tell how the family is arranged; before there are any, the parent's own place does.
  const place = incoming && shapes.get(incoming.id);
  const shape = kids[0]?.shape || (outgoing.length ? null
    : { down: 'down', 'list-down': 'list-down', 'list-up': 'list-down', 'rib-up': 'twig', 'rib-down': 'twig' }[place]
      || (place === 'axis' && (edges.filter((edge) => isHierarchy(edge) && edge.source_node_id === incoming.source_node_id
        && edge.sort_order < incoming.sort_order).length % 2 ? 'list-down' : 'list-up')));
  // Everything below the children, except in branches that are arranged elsewhere.
  const cards = () => descendants(edges, parent.id).filter((id) => id !== parent.id && byId.has(id)).map(card);
  const most = (list, key, first) => list.reduce((value, item) => Math.max(value, item[key]), first);
  const least = (list, key, first) => list.reduce((value, item) => Math.min(value, item[key]), first);

  let x, y;
  if (shape === 'down') {
    x = kids.length ? most(cards(), 'right', -Infinity) + sibling + NAMED / 2 : own.x;
    y = (kids.length ? kids[0].top : own.bottom + level) + NEW.height / 2;
  } else if (shape === 'list-down') {
    x = own.x + indent + NEW.width / 2;
    y = most(cards(), 'bottom', own.bottom) + sibling + NEW.height / 2;
  } else if (shape === 'list-up') {
    x = own.x + indent + NEW.width / 2;
    y = least(cards(), 'top', own.top) - rib - NEW.height / 2;
  } else if (shape === 'axis') {
    x = most(kids, 'right', own.right) + axis + NAMED / 2;
    y = own.y;
  } else if (shape === 'rib-up' || shape === 'rib-down') {
    // On the side with fewer ribs, clear of everything along the ones there.
    const up = kids.filter((kid) => kid.shape === 'rib-up').length * 2 <= kids.length;
    const reach = Math.abs(kids[0].y - own.y);
    const near = (item) => up ? own.y - item.bottom : item.top - own.y;
    const taken = cards().filter((item) => near(item) > 0).map((item) => item.right - RIB_SLOPE * near(item));
    const joint = Math.max(...taken, ...kids.map((kid) => ribAt(kid, own.y))) + branch + NAMED / 2 + RIB_SLOPE * NEW.height;
    x = joint + RIB_SLOPE * (reach - NEW.height / 2);
    y = own.y + (up ? -reach : reach);
  } else if (shape === 'twig') {
    // After the last child towards the spine, where the rib has room left.
    const spine = byId.get(incoming.source_node_id).y;
    const step = rib + NEW.height / 2;
    y = place === 'rib-up' ? Math.min(most(cards(), 'bottom', own.bottom) + step, spine - step)
      : Math.max(least(cards(), 'top', own.top) - step, spine + step);
    x = ribAt(own, y) + rib + NAMED / 2;
  } else if (!outgoing.length && (place === 'twig' || (place === 'right' && isClose(card(incoming.source_node_id), own)))) {
    x = own.right + level + NEW.width / 2;
    y = own.y;
  } else return column(own, kids, shape || place, parent.is_root);

  // Clear of boundaries and summaries around other ideas: further along a list,
  // elsewhere to the right as with cards.
  const areas = groupsWithout(parent.id, nodes, edges, size).map(({ minX, maxX, minY, maxY }) => ({ left: minX, right: maxX, top: minY, bottom: maxY }));
  if (shape === 'list-down' || shape === 'list-up') {
    const down = shape === 'list-down';
    for (const area of areas.sort((a, b) => down ? a.top - b.top : b.bottom - a.bottom)) {
      if (area.left >= x + NEW.width / 2 || area.right <= x - NEW.width / 2 || area.top >= y + NEW.height / 2 + 10 || area.bottom <= y - NEW.height / 2 - 10) continue;
      y = down ? area.bottom + 10 + NEW.height / 2 : area.top - 10 - NEW.height / 2;
    }
  }
  const taken = [...nodes.map((node) => card(node.id)), ...areas].filter((item) => item.top < y + NEW.height / 2 + 10 && item.bottom > y - NEW.height / 2 - 10)
    .sort((a, b) => a.left - b.left);
  for (const item of taken) if (item.left < x + NAMED / 2 + 12 && item.right > x - NAMED / 2 - 12) x = item.right + 12 + NAMED / 2;
  return { position: { x: Math.round(x), y: Math.round(y) } };
}

// A logic chart's columns are closer than those of a balanced tree or of ideas
// added one by one, whose root gets children on both sides in turn.
const isClose = (own, kid) => kid.left - own.right > level - 50 && kid.left - own.right < level + 26;

function column(own, kids, shape, isRoot) {
  if (shape === 'left' && !isRoot) return { side: -1 };
  if (shape !== 'right') return {};
  const close = kids.filter((kid) => isClose(own, kid));
  if (close.length >= 2 && close.length >= kids.length * 0.6) return { side: 1, left: Math.max(own.right + level / 2, Math.min(...close.map((kid) => kid.left))) };
  return isRoot ? {} : { side: 1 };
}
