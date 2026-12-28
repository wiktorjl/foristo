import { NODE_COLORS } from '../../../shared/formatting.mjs';

// Colors, widths and priorities of other apps in the app's terms.

/** "#rrggbb" for the ways apps write a color, or '' for none. A transparent one is none. */
export function hexColor(value) {
  const digits = /^#?([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.exec(String(value ?? '').trim())?.[1].toLowerCase();
  if (!digits || (digits.length === 8 && digits.endsWith('00'))) return '';
  return `#${digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits.slice(0, 6)}`;
}

/** A border or line width within the app's limit; 0 when there is none to set. */
export function strokeWidth(value, max) {
  const width = parseFloat(value);
  return width > 0 ? Math.min(max, Math.round(width * 10) / 10) : 0;
}

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const lightness = (hex) => { const [red, green, blue] = channels(hex); return (red * 0.299 + green * 0.587 + blue * 0.114) / 255; };

/** The accent color nearest to a color, for places that accept only the palette. */
export function paletteColor(hex) {
  if (!hex) return 'default';
  const wanted = channels(hex);
  if (Math.max(...wanted) - Math.min(...wanted) < 24) return 'default';
  // Pale backgrounds are tints of a color: compare hues, not brightness.
  const hue = (values) => { const low = Math.min(...values), span = Math.max(...values) - low || 1; return values.map((value) => (value - low) / span); };
  const target = hue(wanted);
  return NODE_COLORS.filter(({ id }) => id !== 'default').map(({ id, hex: color }) => ({ id, distance: hue(channels(color)).reduce((sum, value, index) => sum + (value - target[index]) ** 2, 0) }))
    .sort((a, b) => a.distance - b.distance)[0].id;
}

/**
 * Text that stays readable in every theme: on a background of its own, text
 * without a color gets a contrasting one; without a background, black and white
 * text belong to the other app's page, not to the idea.
 */
export function readableText(style) {
  const { fill, text_color: color } = style;
  if (fill && !color) return { style: { ...style, text_color: lightness(fill) > 0.55 ? '#0f172a' : '#ffffff' }, changed: false };
  if (!fill && color && (lightness(color) < 0.2 || lightness(color) > 0.92)) {
    const { text_color: _color, ...rest } = style;
    return { style: rest, changed: true };
  }
  return { style, changed: false };
}

/** Numbered priorities, 1 being the most important. */
export const numberedPriority = (value) => ({ 1: 'urgent', 2: 'high', 3: 'medium' })[value] ?? 'low';
export const progressStatus = (percent) => (percent >= 100 ? 'done' : percent > 0 ? 'in_progress' : 'todo');

/** The calendar date at the start of a timestamp such as 2024-05-06T09:00:00, or of milliseconds. */
export function calendarDate(value) {
  const text = String(value ?? '').trim();
  if (/^\d{11,14}$/.test(text)) {
    const date = new Date(Number(text));
    return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  return /^\d{4}-\d{2}-\d{2}(?=$|[T\s])/.exec(text)?.[0] ?? null;
}
