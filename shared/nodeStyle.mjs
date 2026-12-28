import { badRequest } from './errors.mjs';

// How one idea and the line from its parent look, beyond its accent color,
// emphasis and icon. A style holds only what differs from the defaults, so an
// idea that was never styled stores {} and follows the theme.
export const NODE_SHAPES = [
  { id: 'rounded', label: 'Rounded' },
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'pill', label: 'Pill' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'parallelogram', label: 'Parallelogram' },
  { id: 'underline', label: 'Underline' },
  { id: 'none', label: 'Text only' }
];
export const BORDER_STYLES = [
  { id: 'default', label: 'Default' },
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'sketch', label: 'Sketch' },
  { id: 'crayon', label: 'Crayon' },
  { id: 'notepad', label: 'Notepad' },
  { id: 'none', label: 'None' }
];
// Corners of the rounded shape. The rectangle is the one with square corners.
export const CORNERS = [
  { id: 'default', label: 'Default' },
  { id: 'small', label: 'Slightly rounded' },
  { id: 'large', label: 'Very rounded' },
  { id: 'cut', label: 'Cut' },
  { id: 'scooped', label: 'Scooped' }
];
export const LINE_STYLES = [
  { id: 'default', label: 'Default' },
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed' },
  { id: 'dotted', label: 'Dotted' }
];
// The ends of the line to an idea that have an arrow.
export const LINE_ARROWS = [
  { id: 'none', label: 'No arrows' },
  { id: 'idea', label: 'Arrow to the idea' },
  { id: 'parent', label: 'Arrow to the parent' },
  { id: 'both', label: 'Arrows at both ends' }
];
// Zero means the default width.
export const MAX_BORDER_WIDTH = 8;
export const MAX_LINE_WIDTH = 12;

const HEX_COLOR = /^#[0-9a-f]{6}$/;
const choice = (choices) => (value) => choices.some((item) => item.id === value);
const width = (max) => (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
const color = (value) => value === '' || (typeof value === 'string' && HEX_COLOR.test(value.toLowerCase()));

/** @type {ReadonlyArray<{name: string, default: any, valid: (value: any) => boolean, expected: string}>} */
const FIELDS = Object.freeze([
  { name: 'shape', default: 'rounded', valid: choice(NODE_SHAPES), expected: `one of: ${NODE_SHAPES.map(({ id }) => id).join(', ')}` },
  { name: 'fill', default: '', valid: color, expected: 'a color such as #1e293b' },
  { name: 'text_color', default: '', valid: color, expected: 'a color such as #1e293b' },
  { name: 'border_color', default: '', valid: color, expected: 'a color such as #1e293b' },
  { name: 'border_style', default: 'default', valid: choice(BORDER_STYLES), expected: `one of: ${BORDER_STYLES.map(({ id }) => id).join(', ')}` },
  { name: 'border_width', default: 0, valid: width(MAX_BORDER_WIDTH), expected: `a number from 0 to ${MAX_BORDER_WIDTH}` },
  { name: 'corners', default: 'default', valid: choice(CORNERS), expected: `one of: ${CORNERS.map(({ id }) => id).join(', ')}` },
  { name: 'line_color', default: '', valid: color, expected: 'a color such as #1e293b' },
  { name: 'line_style', default: 'default', valid: choice(LINE_STYLES), expected: `one of: ${LINE_STYLES.map(({ id }) => id).join(', ')}` },
  { name: 'line_width', default: 0, valid: width(MAX_LINE_WIDTH), expected: `a number from 0 to ${MAX_LINE_WIDTH}` },
  { name: 'line_arrows', default: 'none', valid: choice(LINE_ARROWS), expected: `one of: ${LINE_ARROWS.map(({ id }) => id).join(', ')}` }
]);
export const NODE_STYLE_DEFAULTS = Object.freeze(Object.fromEntries(FIELDS.map((field) => [field.name, field.default])));

/**
 * A valid style in canonical form: known fields in a fixed order, without the
 * ones left at their default, so equal styles are stored as equal text.
 * @param {any} value
 * @returns {Record<string, any>}
 */
export function nodeStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('Idea style must be an object.');
  for (const name of Object.keys(value)) {
    if (!FIELDS.some((field) => field.name === name)) throw badRequest(`Unknown idea style: ${name.slice(0, 40)}.`);
  }
  /** @type {Record<string, any>} */
  const result = {};
  for (const field of FIELDS) {
    const input = value[field.name];
    if (input === undefined || input === null || input === field.default) continue;
    if (!field.valid(input)) throw badRequest(`Idea style ${field.name} must be ${field.expected}.`);
    result[field.name] = typeof input === 'string' ? input.toLowerCase() : input;
  }
  return result;
}

/**
 * The style after a change. A field set to its default, or to undefined, is cleared.
 * @param {any} style @param {Record<string, any>} patch
 */
export const mergeNodeStyle = (style, patch) => nodeStyle({ ...(style || {}), ...patch });

/** Every style field with its value, defaults included. @param {any} style */
export const resolvedNodeStyle = (style) => ({ ...NODE_STYLE_DEFAULTS, ...(style || {}) });
