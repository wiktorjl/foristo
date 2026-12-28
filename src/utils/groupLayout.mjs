import { isHierarchy } from '../../shared/hierarchy.mjs';
import { groupGeometry } from './groupGeometry.mjs';
import { ribAt } from './connectionShapes.mjs';

// Room for boundaries and summaries in the layouts.
const GAP = 10;
const MAX_PASSES = 40;

const meets = (a, b) => a.minX < b.maxX + GAP && a.maxX > b.minX - GAP && a.minY < b.maxY + GAP && a.maxY > b.minY - GAP;
const union = (a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });

/**
 * For layouts whose branches grow sideways from the root, one below the other:
 * moves branches apart where the outline, label or bracket of a group would
 * touch an idea or group that is not part of it. Cards on the same side of the
 * root keep their order and at least their distance; ideas that lie between
 * members of a group stay there.
 */
export function makeRoomForGroups(nodes, edges, rootId, dimensions) {
  if (!nodes.some((node) => node.groups?.length)) return nodes;
  const root = nodes.find((node) => node.id === rootId);
  const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
  const sides = new Map(nodes.map((node) => [node.id, node === root ? 0 : Math.sign(node.x - root.x)]));
  let placed = nodes;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const cards = new Map(placed.map((node) => {
      const { width, height } = dimensions(node);
      return [node.id, { id: node.id, minX: node.x - width / 2, maxX: node.x + width / 2, minY: node.y - height / 2, maxY: node.y + height / 2 }];
    }));
    // Only groups on one side of the root have something above and below them.
    const groups = groupGeometry(placed, edges, dimensions).map((item) => ({ ...item, members: new Set(item.memberIds), side: sides.get(item.memberIds[0]),
      cards: item.memberIds.map((id) => cards.get(id)).reduce(union) })).filter((item) => item.side && item.memberIds.every((id) => sides.get(id) === item.side));
    // Distances to insert, by side and the top of the cards that move down.
    const cuts = new Map();
    const separate = (side, y, distance) => {
      const key = `${side}:${y}`;
      cuts.set(key, { side, y, distance: Math.max(cuts.get(key)?.distance || 0, Math.ceil(distance)) });
    };
    for (const group of groups) {
      const above = new Set();
      for (const member of group.memberIds) for (let id = parents.get(member); id && !above.has(id); id = parents.get(id)) above.add(id);
      for (const card of cards.values()) {
        if (sides.get(card.id) !== group.side || group.members.has(card.id) || above.has(card.id) || !meets(group.bounds, card)) continue;
        if (card.maxY <= group.cards.minY) separate(group.side, group.cards.minY, card.maxY + GAP - group.bounds.minY);
        else if (card.minY >= group.cards.maxY) separate(group.side, card.minY, group.bounds.maxY + GAP - card.minY);
      }
      for (const other of groups) {
        if (other === group || other.side !== group.side || !meets(group.bounds, other.bounds) || other.cards.minY < group.cards.maxY
          || other.memberIds.some((id) => group.members.has(id))) continue;
        separate(group.side, other.cards.minY, group.bounds.maxY + GAP - other.bounds.minY);
      }
    }
    if (!cuts.size) break;
    const shift = (node) => [...cuts.values()].reduce((sum, cut) => sum + (sides.get(node.id) === cut.side && cards.get(node.id).minY >= cut.y ? cut.distance : 0), 0);
    placed = placed.map((node) => { const by = shift(node); return by ? { ...node, y: node.y + by } : node; });
  }
  if (placed === nodes) return nodes;
  // Both sides stay centered on the root.
  const middle = (list, side) => {
    const ys = list.filter((node) => sides.get(node.id) === side).map((node) => node.y);
    return ys.length ? ys.reduce((a, b) => [Math.min(a[0], b), Math.max(a[1], b)], [Infinity, -Infinity]).reduce((a, b) => a + b) / 2 : 0;
  };
  const drift = new Map([-1, 1].map((side) => [side, Math.round(middle(placed, side) - middle(nodes, side))]));
  return placed.map((node) => ({ ...node, y: node.y - (drift.get(sides.get(node.id)) || 0) }));
}

/**
 * For the other structured layouts: repeats `arrange` with more room (see
 * treePositions) before the branches that a group they are not part of touches,
 * until none is. rootIds, children and size are those of the layout.
 */
export function arrangeAroundGroups(mode, arrange, { edges, rootIds, children, size }) {
  const room = new Map();
  let placed = arrange(room);
  if (!placed.some((node) => node.groups?.length)) return placed;
  // Reading order, and how each idea hangs in the tree.
  const order = new Map(), parents = new Map(), depths = new Map();
  const pending = [...rootIds].reverse();
  while (pending.length) {
    const id = pending.pop();
    order.set(id, order.size);
    const kids = children.get(id) || [];
    for (let i = kids.length - 1; i >= 0; i--) {
      parents.set(kids[i], id);
      depths.set(kids[i], (depths.get(id) || 0) + 1);
      pending.push(kids[i]);
    }
  }
  const depth = (id) => depths.get(id) || 0;
  // The child of the closest idea above both that leads to each of them; none
  // for an idea that is itself above the other.
  const branches = (a, b) => {
    let fromA = null, fromB = null;
    while (a !== b) {
      if (a === undefined || b === undefined) return null;
      if (depth(a) >= depth(b)) { fromA = a; a = parents.get(a); } else { fromB = b; b = parents.get(b); }
    }
    return { above: a, fromA, fromB };
  };
  // Timelines and fishbones have main ideas side by side, with lists on them.
  const hasMains = mode === 'timeline' || mode === 'fishbone';

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const byId = new Map(placed.map((node) => [node.id, node]));
    const cards = placed.map((node) => {
      const { width, height } = size.get(node.id);
      const card = { id: node.id, minX: node.x - width / 2, maxX: node.x + width / 2, minY: node.y - height / 2, maxY: node.y + height / 2 };
      // Its rib should not run through a group either.
      if (mode === 'fishbone' && depth(node.id) === 1) card.minX = Math.min(card.minX, ribAt({ ...node, height }, byId.get(parents.get(node.id)).y));
      return card;
    });
    const groups = groupGeometry(placed, edges, (node) => size.get(node.id)).map(({ bounds, memberIds }) => {
      const sorted = [...memberIds].sort((a, b) => order.get(a) - order.get(b));
      return { ...bounds, id: sorted[0], first: sorted[0], last: sorted.at(-1), members: new Set(memberIds) };
    });
    const more = new Map();
    const widen = (key, distance) => { if (distance > 0) more.set(key, Math.max(more.get(key) || 0, Math.ceil(distance))); };
    for (const group of groups) {
      for (const other of [...cards, ...groups]) {
        if (other === group || group.members.has(other.id) || other.members?.has(group.id) || !meets(group, other)) continue;
        const after = order.get(other.id) > order.get(group.last);
        // What lies between members of a group stays there.
        if (!after && order.get(other.last ?? other.id) > order.get(group.first)) continue;
        const meeting = branches(after ? group.last : group.first, other.id);
        if (!meeting) continue;
        const { above, fromA: own, fromB: theirs } = meeting;
        if (mode === 'timeline' && !depth(above) && !group.members.has(own) && depth(other.id) <= 1) {
          // A list too close to a main idea, its own or another it reaches over.
          const { y } = byId.get(above);
          widen(`list:${own}`, (group.minY + group.maxY) / 2 > y ? other.maxY + GAP - group.minY : group.maxY + GAP - other.minY);
        } else if (hasMains && other.id === above && depth(above) === 1) {
          const { y } = byId.get(parents.get(above));
          const below = (group.minY + group.maxY) / 2 > y;
          // The list hangs from the main idea on a timeline, and from the spine on a fishbone.
          widen(`list:${above}`, below === (mode === 'timeline') ? other.maxY + GAP - group.minY : group.maxY + GAP - other.minY);
        } else if (other.id === above) {
          if (mode === 'fishbone' && !depth(above)) widen(own, other.maxX + GAP - group.minX);
          else if (mode !== 'organization') widen(own, other.maxY + GAP - group.minY);
        } else {
          const across = mode === 'organization' || (hasMains && !depth(above));
          const [low, high] = across ? ['minX', 'maxX'] : ['minY', 'maxY'];
          if (after) widen(theirs, group[high] + GAP - other[low]);
          else widen(own, other[high] + GAP - group[low]);
        }
      }
    }
    if (!more.size) break;
    for (const [key, distance] of more) room.set(key, (room.get(key) || 0) + distance);
    placed = arrange(room);
  }
  return placed;
}

/** Splits siblings into lists to keep on one side of the root: those in a group together, otherwise one each. */
export function siblingsTogether(ids, nodes) {
  const clusters = new Map(ids.map((id) => [id, [id]]));
  for (const group of nodes.flatMap((node) => node.groups || [])) {
    const [first, ...rest] = group.node_ids.filter((id) => clusters.has(id)).map((id) => clusters.get(id));
    for (const other of rest) {
      if (other === first || clusters.get(other[0]) === first) continue;
      first.push(...other);
      for (const id of other) clusters.set(id, first);
    }
  }
  return [...new Set(clusters.values())];
}

/** The areas of the groups that do not hold an idea, which a new child of it should stay out of. */
export const groupsWithout = (nodeId, nodes, edges, dimensions) => groupGeometry(nodes, edges, dimensions)
  .filter((item) => !item.memberIds.includes(nodeId)).map((item) => item.bounds);
