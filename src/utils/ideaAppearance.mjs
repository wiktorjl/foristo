import { NODE_COLORS } from '../../shared/formatting.mjs';
import { mergeNodeStyle, NODE_STYLE_DEFAULTS, resolvedNodeStyle } from '../../shared/nodeStyle.mjs';
import { DEFAULT_CORNER_RADIUS, isFilledShape, ROOT_CORNER_RADIUS } from './nodeShapes.mjs';
import { dashPattern, isHandmadeBorder } from './nodeBorders.mjs';

// How an idea looks, from its fields and the theme. Everything here is pure, so
// the canvas, the formatting panel and visual export agree.

const channels = (hex) => hex.slice(1).match(/../g).map((value) => parseInt(value, 16));
const mix = (base, tint, amount) => `#${channels(base).map((value, index) =>
  Math.round(value + (channels(tint)[index] - value) * amount).toString(16).padStart(2, '0')).join('')}`;
const luminance = (hex) => channels(hex).map((value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);

/** The WCAG contrast ratio of two #rrggbb colors, from 1 to 21. */
export function contrastRatio(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
// What WCAG AA asks of text of this size.
export const READABLE_CONTRAST = 4.5;

/** Text for a fill of any color. Black takes over for the mid-tones on which neither softer choice is readable. */
export function readableTextColor(fill) {
  const best = contrastRatio('#101218', fill) >= contrastRatio('#ffffff', fill) ? '#101218' : '#ffffff';
  return contrastRatio(best, fill) >= READABLE_CONTRAST ? best : '#000000';
}

/** #rrggbb from what someone typed (#abc, AABBCC, …), or null. */
export function parseHexColor(text) {
  const digits = String(text).trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(digits)) return `#${[...digits].map((digit) => digit + digit).join('')}`;
  return /^[0-9a-f]{6}$/.test(digits) ? `#${digits}` : null;
}

export const accentHex = (color) => NODE_COLORS.find(({ id }) => id !== 'default' && id === color)?.hex.toLowerCase() || null;

// The card's shape and the widths of its border. An accent color normally draws
// a wide stripe on the left; a chosen border or another shape has the same
// border all around instead.
export function cardOutline(node) {
  const style = resolvedNodeStyle(node.style);
  const uniform = style.shape !== 'rounded' || Boolean(style.border_color || style.border_width) || style.border_style !== 'default' || style.corners !== 'default';
  // Wax needs some width to look like wax.
  const usual = (node.emphasis === 'strong' ? 3 : node.is_root ? 2 : 1.5) + (style.border_style === 'crayon' ? 2 : 0);
  const side = (style.border_style !== 'none' && style.border_width) || usual;
  const striped = !uniform && node.emphasis !== 'strong' && accentHex(node.color);
  return { shape: style.shape, uniform, side, stripe: striped ? 4.5 : side };
}

/**
 * The options of nodeShapePath for a card's corners. scale is the interface's
 * corner setting; it leaves chosen corners and borders drawn by hand alone.
 */
export function cardCorners(node, scale = 1) {
  const { corners, border_style: border } = resolvedNodeStyle(node.style);
  return { corners, radius: (node.is_root ? ROOT_CORNER_RADIUS : DEFAULT_CORNER_RADIUS) * (isHandmadeBorder(border) ? 1 : scale) };
}

const borderStyle = (node, style) => style.border_style !== 'default' ? style.border_style : node.emphasis === 'subtle' ? 'dotted' : 'solid';
/** The stroke-dasharray of a connection. width 0 is the default one. */
export const lineDashes = (style, width) => dashPattern(style, Math.max(2, width || 2));

// CSS draws these; the rest are drawn as paths behind the card's contents.
const CSS_SHAPES = ['rounded', 'rectangle', 'pill', 'ellipse'];

/**
 * The classes and custom properties of a styled card (see NodeShape.css), or
 * null for a card that follows the theme alone. dimensions come from
 * getNodeDimensions.
 */
export function cardStyling(node, dimensions) {
  if (!Object.keys(node.style || {}).some((name) => !name.startsWith('line_'))) return null;
  const style = resolvedNodeStyle(node.style);
  const { shape, uniform, side } = cardOutline(node);
  const fill = isFilledShape(shape) ? style.fill : '';
  const text = style.text_color || (fill && readableTextColor(fill));
  const border = borderStyle(node, style);
  const drawn = !CSS_SHAPES.includes(shape) || isHandmadeBorder(border) || (shape === 'rounded' && ['cut', 'scooped'].includes(style.corners));
  return {
    drawn, side, border,
    className: ['styled-node', `shape-${shape}`, shape === 'rounded' && style.corners !== 'default' && `corners-${style.corners}`, drawn && 'drawn-shape', uniform && 'uniform-border',
      border === 'none' && 'no-border', fill && 'custom-fill', text && 'custom-text'].filter(Boolean).join(' '),
    variables: {
      '--node-fill': fill || undefined, '--node-text': text || undefined, '--node-border-color': style.border_color || undefined,
      '--node-border-width': `${side}px`, '--node-border-style': ['dashed', 'dotted'].includes(border) ? border : 'solid',
      '--node-inset-x': `${dimensions.insetX || 0}px`, '--node-inset-y': `${dimensions.insetY || 0}px`
    }
  };
}

/** What someone chose for the line from an idea's parent, or null. width 0 and color '' are the defaults. */
export function connectionLook(style) {
  if (!style?.line_color && !style?.line_style && !style?.line_width) return null;
  const { line_color: color, line_style: look, line_width: width } = resolvedNodeStyle(style);
  return { color, style: look, width };
}

/**
 * The colors an idea has in a theme, as #rrggbb. tokens maps the theme's custom
 * properties to their values (theme.tokens). fill is null for shapes without an
 * area, whose text sits on the canvas (background). corners and radius are the
 * options of nodeShapePath. border is null when none is
 * drawn; its stripe is the width of the accent stripe on the left, if any.
 */
export function ideaAppearance(node, tokens) {
  const style = resolvedNodeStyle(node.style);
  const accent = accentHex(node.color);
  const { shape, side, stripe } = cardOutline(node);
  const themeFill = accent ? mix(tokens['--bg-node'], accent, 0.1) : tokens[node.is_root ? '--bg-node-root' : '--bg-node'];
  const fill = isFilledShape(shape) ? style.fill || themeFill : null;
  const border = borderStyle(node, style);
  const themeBorder = accent || (node.is_starred ? mix(fill || tokens['--bg-canvas'], tokens['--accent-star'], 0.65)
    : tokens[node.is_root ? '--accent-primary' : '--border-strong']);
  return {
    shape, fill, ...cardCorners(node),
    background: fill || tokens['--bg-canvas'],
    text: style.text_color || (fill && style.fill ? readableTextColor(fill) : tokens['--text-primary']),
    border: border === 'none' || shape === 'none' ? null
      : { color: style.border_color || themeBorder, style: border, width: side, stripe: stripe === side ? 0 : stripe },
    line: { color: style.line_color || accent || tokens['--edge-default'], style: style.line_style === 'default' ? 'solid' : style.line_style, width: style.line_width, arrows: style.line_arrows }
  };
}

// A formatting change: idea fields (color, emphasis, icon) and, in style, only
// the style fields to change. Someone who picks a fill or a border wants to see
// it, so an idea whose shape cannot show it becomes a card.
export function formatPatch(node, { style, ...fields }) {
  if (!style) return fields;
  const shape = node.style?.shape;
  const bordered = style.border_color || style.border_width || (style.border_style && style.border_style !== 'none');
  const hidden = !style.shape && ((style.fill && !isFilledShape(shape)) || (bordered && shape === 'none'));
  return { ...fields, style: mergeNodeStyle(node.style, hidden ? { ...style, shape: 'rounded' } : style) };
}
export const RESET_FORMAT = Object.freeze({ color: 'default', emphasis: 'default', icon: 'none', style: NODE_STYLE_DEFAULTS });
/** An idea's look as a change that gives another idea the same. Its icon says something about the idea, so it stays. */
export const copiedFormat = (node) => ({ color: node.color || 'default', emphasis: node.emphasis || 'default', style: resolvedNodeStyle(node.style) });
