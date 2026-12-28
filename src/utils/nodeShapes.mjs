// The outline of an idea's shape as an SVG path, for a card of the given size
// with its top left corner at x, y. The canvas and visual export both draw it,
// so they always agree. Paths use only absolute M/L/Q/C/A/Z commands.
const number = (value) => Math.round(value * 100) / 100;
const polygon = (points) => `M ${points.map(([x, y]) => `${number(x)} ${number(y)}`).join(' L ')} Z`;

function roundedRectangle(x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (!r) return polygon([[x, y], [x + width, y], [x + width, y + height], [x, y + height]]);
  const right = x + width, bottom = y + height;
  return `M ${number(x + r)} ${number(y)} L ${number(right - r)} ${number(y)} Q ${number(right)} ${number(y)} ${number(right)} ${number(y + r)}`
    + ` L ${number(right)} ${number(bottom - r)} Q ${number(right)} ${number(bottom)} ${number(right - r)} ${number(bottom)}`
    + ` L ${number(x + r)} ${number(bottom)} Q ${number(x)} ${number(bottom)} ${number(x)} ${number(bottom - r)}`
    + ` L ${number(x)} ${number(y + r)} Q ${number(x)} ${number(y)} ${number(x + r)} ${number(y)} Z`;
}

export const DEFAULT_CORNER_RADIUS = 11;
export const ROOT_CORNER_RADIUS = 13;
// How far each kind of chosen corner reaches along the sides of a card. The
// first two are also in NodeShape.css.
export const CORNER_SIZES = { small: 4, large: 20, cut: 10, scooped: 10 };

// Corners cut off straight, or scooped out around the point where they were.
function cutRectangle(x, y, width, height, scooped) {
  const c = Math.min(CORNER_SIZES.cut, width / 2, height / 2);
  const right = x + width, bottom = y + height;
  const corner = (cx, cy, toX, toY) => scooped ? `Q ${number(cx)} ${number(cy)} ${number(toX)} ${number(toY)}` : `L ${number(toX)} ${number(toY)}`;
  return `M ${number(x + c)} ${number(y)} L ${number(right - c)} ${number(y)} ${corner(right - c, y + c, right, y + c)}`
    + ` L ${number(right)} ${number(bottom - c)} ${corner(right - c, bottom - c, right - c, bottom)}`
    + ` L ${number(x + c)} ${number(bottom)} ${corner(x + c, bottom - c, x, bottom - c)}`
    + ` L ${number(x)} ${number(y + c)} ${corner(x + c, y + c, x + c, y)} Z`;
}

// How far a slanted side reaches into the card. Text keeps clear of it.
const MAX_SLANT = 26;
const slant = (width, height) => Math.min(height * 0.5, width * 0.18, MAX_SLANT);
// A taller pill keeps round corners instead of cutting into its text.
export const PILL_RADIUS = 40;
const pillRadius = (width, height) => Math.min(PILL_RADIUS, width / 2, height / 2);

export function nodeShapePath(shape, width, height, { x = 0, y = 0, radius = DEFAULT_CORNER_RADIUS, corners = 'default' } = {}) {
  const right = x + width, bottom = y + height, cx = x + width / 2, cy = y + height / 2;
  const inset = slant(width, height);
  switch (shape) {
    case 'rectangle': return polygon([[x, y], [right, y], [right, bottom], [x, bottom]]);
    case 'pill': return roundedRectangle(x, y, width, height, PILL_RADIUS);
    case 'ellipse': {
      const rx = number(width / 2), ry = number(height / 2);
      return `M ${number(x)} ${number(cy)} A ${rx} ${ry} 0 1 1 ${number(right)} ${number(cy)} A ${rx} ${ry} 0 1 1 ${number(x)} ${number(cy)} Z`;
    }
    case 'diamond': return polygon([[cx, y], [right, cy], [cx, bottom], [x, cy]]);
    case 'hexagon': return polygon([[x + inset, y], [right - inset, y], [right, cy], [right - inset, bottom], [x + inset, bottom], [x, cy]]);
    case 'parallelogram': return polygon([[x + inset, y], [right, y], [right - inset, bottom], [x, bottom]]);
    case 'underline': return `M ${number(x)} ${number(bottom)} L ${number(right)} ${number(bottom)}`;
    case 'none': return '';
    default: return corners === 'cut' || corners === 'scooped' ? cutRectangle(x, y, width, height, corners === 'scooped')
      : roundedRectangle(x, y, width, height, CORNER_SIZES[corners] ?? radius);
  }
}

// Shapes that enclose their text; the others have no area to fill.
export const isFilledShape = (shape) => shape !== 'underline' && shape !== 'none';

// Room a shape needs beyond a rectangular card, so that its text stays inside
// the outline: extra width, and extra height, for contents of the given size.
// full means that they also reach into the corners, as below an image.
export function shapePadding(shape, width, height, full = false) {
  switch (shape) {
    case 'pill': return { width: Math.min(height * 0.4, 24), height: 0 };
    // Lines of text are shortest at the top and bottom, where these are narrow,
    // so they need less room than a full rectangle would.
    case 'ellipse': return { width: width * 0.2 + 8, height: height * 0.42 };
    case 'diamond': return { width: width * 0.45 + 12, height: height * (full ? 1.25 : 0.95) };
    case 'hexagon': case 'parallelogram': return { width: Math.min(height * 0.5, MAX_SLANT) * 2, height: 0 };
    default: return { width: 0, height: 0 };
  }
}

// The other way around: the width that is left for the contents of such a card.
function contentWidth(shape, width, height) {
  switch (shape) {
    case 'ellipse': return (width - 8) / 1.2;
    case 'diamond': return (width - 12) / 1.45;
    default: return width - shapePadding(shape, width, height).width;
  }
}

/**
 * Fits a card's contents into its shape. natural is the width they need,
 * heightFor(width) the height they then take, and stored the size the user gave
 * the card (0 for none). full is that of shapePadding. insetX and insetY are how much further than in a
 * rectangular card the contents keep from the sides.
 */
export function fitShape(shape, natural, heightFor, stored, full) {
  const tallest = Math.max(heightFor(natural), stored.height);
  const width = Math.ceil(Math.max(stored.width, natural + shapePadding(shape, natural, tallest).width));
  const inner = contentWidth(shape, width, tallest);
  const contents = heightFor(inner);
  const height = Math.ceil(Math.max(stored.height, contents + shapePadding(shape, inner, contents, full).height));
  // Notes shown in a card made taller fill lines of full width, which only fit
  // in the rectangle inscribed in the outline.
  const share = shape === 'diamond' ? 1 - inner / width : shape === 'ellipse' ? Math.sqrt(1 - (inner / width) ** 2) : 1;
  return { width, height, insetX: (width - inner) / 2, insetY: Math.max(0, height - Math.max(contents, height * share)) / 2 };
}

// How far inside the card's box the outline runs where a connection leaves this
// side ('N', 'S', 'E' or 'W'), offset from the middle of the side.
export function shapeSideInset(shape, width, height, side, offset = 0, corners = 'default') {
  const vertical = side === 'E' || side === 'W';
  const across = (vertical ? height : width) / 2;
  const depth = (vertical ? width : height) / 2;
  const t = Math.min(1, Math.abs(offset) / across);
  switch (shape) {
    case 'ellipse': return depth * (1 - Math.sqrt(1 - t * t));
    case 'diamond': return depth * t;
    case 'hexagon': return vertical ? slant(width, height) * t : 0;
    case 'parallelogram': {
      if (!vertical) return 0;
      const down = 0.5 + Math.max(-0.5, Math.min(0.5, offset / height));
      return slant(width, height) * (side === 'E' ? down : 1 - down);
    }
    case 'pill': {
      const radius = pillRadius(width, height);
      const into = Math.max(0, Math.min(radius, Math.abs(offset) - (across - radius)));
      return radius - Math.sqrt(radius * radius - into * into);
    }
    // Text without an outline: end near the words rather than at an unseen box.
    case 'underline': return side === 'N' ? 6 : 0;
    case 'none': return vertical ? 0 : 6;
    case 'rounded': {
      const size = Math.min(CORNER_SIZES[corners] || 0, across, depth);
      const into = Math.max(0, Math.min(size, Math.abs(offset) - (across - size)));
      if (!into) return 0;
      return corners === 'cut' ? into : corners === 'scooped' ? Math.sqrt(size * size - (size - into) ** 2) : size - Math.sqrt(size * size - into * into);
    }
    default: return 0;
  }
}
