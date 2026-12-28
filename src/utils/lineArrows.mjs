import { flattenPath } from './edgeHandlePoint.mjs';

// Arrowheads of the line between an idea and its parent. They are open, two
// strokes that meet at the tip, so they take the line's own color and width.

const number = (value) => Math.round(value * 10) / 10;

/** Which ends of an idea's line have an arrow: { parent, idea }, or null for none. */
export function arrowEnds(style) {
  const arrows = style?.line_arrows;
  return !arrows || arrows === 'none' ? null : { parent: arrows !== 'idea', idea: arrows !== 'parent' };
}

/**
 * The path of an arrowhead that points out of a route: at its start, or at its
 * end. gap is how far from there along the route the tip is.
 */
export function arrowHead(route, end, { width, gap = 0 }) {
  const { xs, ys, length } = flattenPath(route);
  if (!length) return '';
  const points = xs.map((x, index) => ({ x, y: ys[index] }));
  if (end === 'end') points.reverse();
  const at = (distance) => {
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1], b = points[index], piece = Math.hypot(b.x - a.x, b.y - a.y);
      if (piece && distance <= piece) return { x: a.x + (b.x - a.x) * distance / piece, y: a.y + (b.y - a.y) * distance / piece };
      distance -= piece;
    }
    return points.at(-1);
  };
  const size = Math.min(6 + width * 2, length * 0.6);
  // The tip's own stroke reaches half a width further.
  const from = Math.min(gap + width / 2, length - size);
  const tip = at(from), back = at(from + size);
  const angle = Math.atan2(back.y - tip.y, back.x - tip.x);
  const arm = (turn) => `${number(tip.x + Math.cos(angle + turn) * size)} ${number(tip.y + Math.sin(angle + turn) * size)}`;
  return `M ${arm(0.55)} L ${number(tip.x)} ${number(tip.y)} L ${arm(-0.55)}`;
}
