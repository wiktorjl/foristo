import { flattenPath } from './edgeHandlePoint.mjs';
import { isFilledShape, shapeSideInset } from './nodeShapes.mjs';

// The strokes that make up a card's border. The canvas, the formatting panel
// and visual export all draw these. They are plain paths without filters or
// clipping, which many cards would make slow and other programs may not read.

/** Borders that are several strokes, which CSS cannot draw. */
export const isHandmadeBorder = (style) => ['sketch', 'crayon', 'notepad'].includes(style);
/** How far a border reaches outside its card. */
export const BORDER_OVERHANG = { sketch: 2, crayon: 2, notepad: 5 };

/** The stroke-dasharray of a line with round ends. */
export const dashPattern = (style, width) => style === 'dashed' ? `${width * 3} ${width * 2}` : style === 'dotted' ? `0.1 ${width * 2}` : undefined;

const number = (value) => Math.round(value * 10) / 10;
/** A number for an idea's id, so that its border looks the same every time it is drawn. */
export const hashSeed = (text) => [...String(text)].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 7);

// Points along an outline, evenly spaced, each with the normal there. A closed
// one runs a little past its start, as a line drawn by hand does.
function outlinePoints(outline, shape, box) {
  let xs, ys;
  if (shape === 'ellipse') {
    const steps = 96;
    const angles = Array.from({ length: steps + 1 }, (_, index) => Math.PI + index / steps * 2 * Math.PI);
    xs = angles.map((angle) => box.x + box.width / 2 * (1 + Math.cos(angle)));
    ys = angles.map((angle) => box.y + box.height / 2 * (1 + Math.sin(angle)));
  } else {
    ({ xs, ys } = flattenPath(outline.replace(/\s*Z$/, '')));
    if (outline.endsWith('Z')) { xs.push(xs[0]); ys.push(ys[0]); }
  }
  const lengths = xs.map((x, index) => index ? Math.hypot(x - xs[index - 1], ys[index] - ys[index - 1]) : 0);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (!total) return [];
  const count = Math.max(2, Math.min(400, Math.round(total / 7)));
  const spacing = total / count;
  const points = [];
  let segment = 1, before = 0;
  for (let index = 0; index <= count; index++) {
    const at = index * spacing;
    while (segment < xs.length - 1 && before + lengths[segment] < at) before += lengths[segment++];
    const length = lengths[segment] || 1, t = Math.min(1, (at - before) / length);
    const dx = xs[segment] - xs[segment - 1], dy = ys[segment] - ys[segment - 1];
    points.push({ x: xs[segment - 1] + dx * t, y: ys[segment - 1] + dy * t, nx: dy / length, ny: -dx / length, at });
  }
  if (isFilledShape(shape)) points.push({ ...points[1], at: total + spacing });
  return points;
}

// A line along the points that strays from them by up to `stray`, beside them by
// `offset`. Slow waves by distance keep it calm while a card is resized.
function strayingLine(points, { stray, offset = 0, phase }) {
  const moved = points.map(({ x, y, nx, ny, at }) => {
    const by = offset + stray * (0.6 * Math.sin(at / 29 + phase) + 0.4 * Math.sin(at / 11.3 + phase * 2.3));
    return [x + nx * by, y + ny * by];
  });
  const [first, ...rest] = moved;
  return `M ${number(first[0])} ${number(first[1])}` + rest.map(([x, y], index) => {
    const next = rest[index + 1];
    return next ? ` Q ${number(x)} ${number(y)} ${number((x + next[0]) / 2)} ${number((y + next[1]) / 2)}` : ` L ${number(x)} ${number(y)}`;
  }).join('');
}

// A page of a notepad: ruled lines that end at the outline, a margin, and the
// wire along a straight top edge. ruling comes from getNodeDimensions.
function pageStrokes({ shape, corners, x, y, width, height, side, ruling, noted }) {
  const strokes = [];
  const inset = (edge, offset) => shapeSideInset(shape, width, height, edge, offset, corners) + side;
  if (ruling && isFilledShape(shape)) {
    const { gap, margin } = ruling;
    const start = noted ? ruling.top : ruling.middle;
    let rules = '';
    for (let at = start - Math.floor((start - 7) / gap) * gap; at < height - 6; at += gap) {
      const from = inset('W', at - height / 2), to = width - inset('E', at - height / 2);
      if (to > from) rules += `M ${number(x + from)} ${number(y + at)} L ${number(x + to)} ${number(y + at)} `;
    }
    if (rules) strokes.push({ d: rules.trim(), width: 1, opacity: 0.28, cap: 'butt' });
    if (margin) strokes.push({ d: `M ${number(x + margin)} ${number(y + inset('N', margin - width / 2))} L ${number(x + margin)} ${number(y + height - inset('S', margin - width / 2))}`,
      width: 1, opacity: 0.6, color: '#e5484d', cap: 'butt' });
  }
  if (shape === 'rounded' || shape === 'rectangle') {
    // Smaller on the samples in the formatting panel, which no card is as small as.
    const size = Math.min(1, height / 38), start = 16 * size, free = width - 2 * start;
    const count = Math.max(2, Math.round(free / (13 * size)));
    const wire = Array.from({ length: count + 1 }, (_, index) => number(x + start + free * index / count))
      .map((at) => `M ${at} ${number(y - 3.5 * size)} L ${at} ${number(y + 4 * size)}`).join(' ');
    strokes.push({ d: wire, width: 2.2 * size });
  }
  return strokes;
}

// The dashes have no common length, so that no pattern shows.
const WAX_STREAKS = [
  { offset: 0.3, width: 0.3, opacity: 0.55, dashes: '23 0.8 9 1.3 41 0.6 5 1.1 17' },
  { offset: -0.3, width: 0.26, opacity: 0.5, dashes: '13 1.2 31 0.7 7 0.9 19 1.6 4' },
  { offset: 0.08, width: 0.2, opacity: 0.75, dashes: '3 1.4 8 2.1 2 0.9 12 1.7 5' },
  { offset: -0.1, width: 0.12, opacity: 0.8, dashes: '6 3 1.5 2 10 4 2.5 1.2 4' }
];

/**
 * The strokes of a border, from the lowest to the highest: { d, width }, with
 * dashes, opacity, cap (default round) and a color of its own (default the
 * border's) where needed. outline is the nodeShapePath of the card, half a border
 * width (side) inside its box at x, y with the given width and height. noted
 * says that the card has notes, which puts its label at the top.
 */
export function borderStrokes({ outline, shape, corners, style, x = 0, y = 0, width, height, side, seed = 0, ruling, noted = false }) {
  if (!outline || style === 'none') return [];
  if (!isHandmadeBorder(style)) return [{ d: outline, width: side, dashes: dashPattern(style, side) }];
  if (style === 'notepad') return [...pageStrokes({ shape, corners, x, y, width, height, side, ruling, noted }), { d: outline, width: side }];
  const points = outlinePoints(outline, shape, { x: x + side / 2, y: y + side / 2, width: width - side, height: height - side });
  if (!points.length) return [];
  const line = (index, stray, offset) => strayingLine(points, { stray, offset, phase: seed % 628 / 100 + index * 1.7 });
  if (style === 'sketch') return [
    { d: line(0, 1.3), width: side * 0.8 },
    { d: line(1, 1.7), width: side * 0.6, opacity: 0.75 }
  ];
  // Wax: a soft band, and streaks that wander across it and skip, which leaves its grain.
  return [
    { d: line(0, 0.7), width: side * 0.85, opacity: 0.55 },
    ...WAX_STREAKS.map(({ offset, width: share, opacity, dashes }, index) =>
      ({ d: line(index + 1, 0.5 + side * 0.13, side * offset), width: side * share, opacity, dashes, cap: 'butt' }))
  ];
}
