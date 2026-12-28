import { TASK_STATUS_LABELS } from '../../shared/tasks.mjs';
import { isHierarchy } from '../../shared/hierarchy.mjs';
import { NODE_COLORS } from '../../shared/formatting.mjs';
import { resolvedNodeStyle } from '../../shared/nodeStyle.mjs';
import { cardCorners, cardOutline, contrastRatio, lineDashes, readableTextColor } from './ideaAppearance.mjs';
import { BORDER_OVERHANG, borderStrokes, hashSeed } from './nodeBorders.mjs';
import { nodeShapePath, isFilledShape } from './nodeShapes.mjs';
import { groupGeometry, SUMMARY_LABEL_WIDTH } from './groupGeometry.mjs';
import { arrowHead } from './lineArrows.mjs';
import { pathSamples } from './edgeHandlePoint.mjs';
import { wrapRelationshipLabel, placeRelationshipLabel } from './relationshipLabels.mjs';
import { intersectsViewport, nodeBounds, pathBounds } from './viewport.mjs';
import { PICTURE_ICONS } from './pictureIcons.mjs';

// The map as a picture made from the graph, for export and printing. Cards off
// screen are not in the page and HTML inside an SVG taints a canvas in Safari,
// so nothing here reads the page: sizes, routes, colors and text measurements
// are passed in. The result is a list of SVG fragments with their bounds, from
// which pictureSvg() writes any part of the map. It uses only attributes that
// other programs read too: no CSS variables, no rgba(), no foreignObject.

const PADDING = 32;
const NOTE_PREVIEW_LENGTH = 20_000;

// XML cannot hold control characters or half a surrogate pair, not even escaped.
// The first alternative skips over whole pairs.
const NOT_XML = /([\ud800-\udbff][\udc00-\udfff])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/g;
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeXml = (value) => String(value).replace(NOT_XML, (_, pair) => pair || '').replace(/[&<>"']/g, (character) => ENTITIES[character]);

const n = (value) => String(Math.round(value * 100) / 100);

/** A theme color, #rrggbb or rgb(a), as { hex, opacity }. */
export function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return { hex: `#${hex[1].toLowerCase()}`, opacity: 1 };
  const channels = /^rgba?\(([^)]+)\)$/.exec(value)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (!channels || channels.length < 3 || channels.some((channel) => !Number.isFinite(channel))) throw new Error(`Unknown color: ${value}`);
  return { hex: `#${channels.slice(0, 3).map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`, opacity: channels[3] ?? 1 };
}

const paint = (attribute, color, opacity = 1) => {
  const parsed = parseColor(color);
  const alpha = parsed.opacity * opacity;
  return `${attribute}="${parsed.hex}"${alpha < 1 ? ` ${attribute}-opacity="${n(alpha)}"` : ''}`;
};

const contrast = (a, b) => contrastRatio(parseColor(a).hex, parseColor(b).hex);
// The theme's color where it can be read on this fill, else near-black or white.
const readable = (color, fill) => !fill || contrast(color, fill) >= 3 ? color : readableTextColor(parseColor(fill).hex);

const RIGHT_TO_LEFT = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

// The baseline of text in a line box, as a part of the font size below its middle.
const BASELINE = 0.36;

// Lines of real text. `x` is the left edge, or the middle or right edge with
// align 'middle' or 'end'; `y` is the vertical middle of the first line.
export function textSvg(lines, { x, y, size, lineHeight = 0, weight = 500, italic = false, color, align = 'start', opacity = 1 }) {
  const rightToLeft = RIGHT_TO_LEFT.test(lines.join(' '));
  // An anchor counts along the reading direction, so it flips with it.
  const anchor = !rightToLeft || align === 'middle' ? align : align === 'start' ? 'end' : 'start';
  const attributes = [`font-size="${n(size)}"`, `font-weight="${weight}"`, italic && 'font-style="italic"', paint('fill', color, opacity),
    anchor !== 'start' && `text-anchor="${anchor}"`, rightToLeft && 'direction="rtl"'].filter(Boolean).join(' ');
  const at = (index) => `x="${n(x)}" y="${n(y + index * lineHeight + size * BASELINE)}"`;
  if (lines.length === 1) return `<text ${at(0)} ${attributes}>${escapeXml(lines[0])}</text>`;
  // The space keeps the words apart where the text is copied or searched.
  return `<text ${attributes}>${lines.map((line, index) => `<tspan ${at(index)}>${escapeXml(line)}${index < lines.length - 1 ? ' ' : ''}</tspan>`).join('')}</text>`;
}

const icon = (name, x, y, size, color, { filled = false, opacity = 1 } = {}) =>
  `<path transform="translate(${n(x)} ${n(y)}) scale(${n(size / 24 * 1000) / 1000})" d="${PICTURE_ICONS[name]}" ${filled ? paint('fill', color, opacity) : 'fill="none"'}`
  + ` ${paint('stroke', color, opacity)} stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

// Wraps between words, as a card does: cards are at least as wide as their
// longest word. Text without that promise passes breakWords.
function wrapWords(text, width, measure, breakWords = false) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate) <= width) { line = candidate; continue; }
    if (line) lines.push(line);
    line = word;
    if (!breakWords || measure(word) <= width) continue;
    const pieces = wrapRelationshipLabel(word, measure, width);
    lines.push(...pieces.slice(0, -1));
    line = pieces.at(-1);
  }
  return [...lines, line];
}

/** The start of a Markdown note as plain lines, without its markup. */
export const plainNoteLines = (note) => note.slice(0, NOTE_PREVIEW_LENGTH)
  .replace(/^\s*(```|~~~)[^\n]*$/gm, '')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/^\s*(?:#{1,6}\s+|>\s?)/gm, '').replace(/^(\s*)[-*+]\s+\[[xX]\]\s*/gm, '$1☑ ').replace(/^(\s*)[-*+]\s+\[ \]\s*/gm, '$1☐ ')
  .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
  .replace(/(\*\*|__|~~)(.*?)\1/g, '$2').replace(/`([^`]+)`|\*([^*\n]+)\*/g, (_, code, emphasis) => code || emphasis)
  .split('\n').map((line) => line.trim()).filter(Boolean);

// Room for a line's own width around the path it follows.
const lineBounds = (path, width) => {
  const { minX, minY, maxX, maxY } = pathBounds(path);
  return { minX: minX - width, minY: minY - width, maxX: maxX + width, maxY: maxY + width };
};

const dash = (pattern) => pattern ? ` stroke-dasharray="${pattern}"` : '';
// Solid beyond this length, as on the canvas: dashing it is very slow.
const shortEnoughToDash = ({ minX, minY, maxX, maxY }) => Math.max(maxX - minX, maxY - minY) < 3000;

const accentHex = (color) => NODE_COLORS.find((choice) => choice.id === color)?.hex || NODE_COLORS[0].hex;
const isAccent = (color) => color && color !== 'default' && NODE_COLORS.some((choice) => choice.id === color);

// The stripe a colored card has at its left: the space between the outline and
// the wider left border's inner edge, as CSS draws it.
function stripePath(x, y, height, radius, stripe, border) {
  const r = Math.min(radius, height / 2);
  const innerX = Math.max(0, r - stripe), innerY = Math.max(0, r - border);
  return `M ${n(x + Math.max(r, stripe))} ${n(y)} L ${n(x + r)} ${n(y)} Q ${n(x)} ${n(y)} ${n(x)} ${n(y + r)} L ${n(x)} ${n(y + height - r)} Q ${n(x)} ${n(y + height)} ${n(x + r)} ${n(y + height)}`
    + ` L ${n(x + Math.max(r, stripe))} ${n(y + height)} L ${n(x + stripe + innerX)} ${n(y + height - border)} Q ${n(x + stripe)} ${n(y + height - border)} ${n(x + stripe)} ${n(y + height - border - innerY)}`
    + ` L ${n(x + stripe)} ${n(y + border + innerY)} Q ${n(x + stripe)} ${n(y + border)} ${n(x + stripe + innerX)} ${n(y + border)} Z`;
}

/**
 * Builds the picture of these ideas and the connections between them.
 *
 * - dimensions(node) and compactHeight(node) give card sizes, as on the canvas.
 * - routed is computeSmartRoutedEdges() for the same ideas and connections.
 * - measure(text, { size, weight, italic }) is the width of a line of text.
 * - palette holds the theme's tokens (--bg-node, …) as #rrggbb or rgb(a).
 * - look is { fontStack, textScale, spacingScale, lineHeightScale, letterSpacingEm, radiusScale, edgeWidth }.
 * - backdrop is the color behind the map, or null when that is not known.
 * - images maps an attachment id to a data URL, or to null when it could not be
 *   loaded; pass no map to draw cards without thumbnails.
 * - project is the whole graph, whose hidden ideas can hold boundaries and summaries.
 * - hiddenCounts maps an idea to the number of ideas left out below it.
 */
export function buildMapPicture({ nodes, edges, project = { nodes, edges }, rootId = null, routed, dimensions, compactHeight, measure, palette, look, backdrop = null, images = null, hiddenCounts = new Map() }) {
  const items = [];
  const add = (bounds, svg) => items.push({ bounds, svg });
  const canvasText = readable(palette['--text-primary'], backdrop);
  const scaled = (size) => size * look.textScale;

  const groupColor = (color) => isAccent(color) ? accentHex(color) : parseColor(palette['--text-secondary']).hex;
  // The label's text on its tinted plate; x is the plate's left edge, y its middle.
  const groupLabel = (color, lines, x, y, width, { size, lineHeight, padX, padY, align = 'start' }) => {
    const height = lines.length * lineHeight + padY * 2;
    const plate = nodeShapePath('rounded', width, height, { x, y: y - height / 2, radius: 6 * look.radiusScale });
    return `<path d="${plate}" ${paint('fill', palette['--bg-surface'])}/><path d="${plate}" ${paint('fill', color, 0.18)}/>`
      + textSvg(lines, { size, weight: 600, lineHeight, align, x: align === 'end' ? x + width - padX : x + padX, y: y - height / 2 + padY + lineHeight / 2, color: palette['--text-primary'] });
  };
  const groups = groupGeometry(nodes, project.edges, dimensions, project.nodes);
  for (const { group, bounds, labelAt } of groups) {
    if (group.kind !== 'boundary') continue;
    const color = groupColor(group.color);
    const font = { size: scaled(12), lineHeight: scaled(16), padX: 7, padY: 1 };
    const width = group.label ? measure(group.label, { size: font.size, weight: 600 }) + font.padX * 2 : 0;
    add({ ...bounds, maxX: Math.max(bounds.maxX, labelAt.x + width) },
      `<path d="${nodeShapePath('rounded', bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, { x: bounds.minX, y: bounds.minY, radius: 16 })}" ${paint('fill', color, 0.07)} ${paint('stroke', color, 0.75)} stroke-width="1.5"/>`
      + (group.label ? groupLabel(color, [group.label], labelAt.x, labelAt.y + font.lineHeight / 2 + font.padY, width, font) : ''));
  }

  const parentEdges = new Map(edges.filter(isHierarchy).map((edge) => [edge.id, edge]));
  // An open arrowhead at the ends that have one, and the room it needs beside the line.
  const heads = (path, arrows, width, stroke) => ['start', 'end'].filter((end) => arrows?.[end])
    .map((end) => `<path d="${arrowHead(path, end, { width })}" fill="none" ${stroke} stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const besideLine = (arrows, width) => arrows ? width * 2 + 4 : width;
  for (const { path, line, arrows } of routed.trunks) {
    const width = line?.width || look.edgeWidth * 1.5;
    const bounds = lineBounds(path, besideLine(arrows, width));
    add(bounds, `<path d="${path}" fill="none" ${paint('stroke', line?.color || palette['--edge-trunk'])} stroke-width="${n(width)}" stroke-linecap="round"`
      + `${dash(line && shortEnoughToDash(bounds) && lineDashes(line.style, line.width))}/>${heads(path, arrows, width, paint('stroke', line?.color || palette['--edge-trunk']))}`);
  }
  for (const { id, path, pEnd, color, line, arrows } of routed.edgePaths) {
    const crossLink = !parentEdges.has(id);
    const width = line?.width || look.edgeWidth * (crossLink ? 0.75 : 1);
    const stroke = line?.color ? paint('stroke', line.color)
      : isAccent(color) ? paint('stroke', accentHex(color), 0.65) : paint('stroke', palette['--edge-default']);
    const bounds = lineBounds(path, Math.max(3, besideLine(arrows, width)));
    const pattern = crossLink ? '7 5' : line && lineDashes(line.style, line.width);
    add(bounds, `<path d="${path}" fill="none" ${stroke} stroke-width="${n(width)}" stroke-linecap="round"${dash(shortEnoughToDash(bounds) && pattern)}/>`
      + heads(path, arrows, width, stroke)
      + (arrows?.end ? '' : `<circle cx="${n(pEnd.x)}" cy="${n(pEnd.y)}" r="2.5" ${paint('fill', line?.color || palette['--edge-default'])}/>`));
  }
  for (const { x, y, line } of routed.junctions) {
    add({ minX: x - 5, maxX: x + 5, minY: y - 5, maxY: y + 5 },
      `<circle cx="${n(x)}" cy="${n(y)}" r="3.5" ${paint('fill', backdrop || palette['--edge-trunk'])} ${paint('stroke', line?.color || palette['--edge-trunk'])} stroke-width="2"/>`);
  }

  crossLinkLabels();
  for (const { group, side, path, labelAt, bounds } of groups) {
    if (group.kind !== 'summary') continue;
    const color = groupColor(group.color);
    const font = { size: scaled(13), lineHeight: scaled(17), padX: 10, padY: 4 };
    const width = (text) => measure(text, { size: font.size, weight: 600 });
    const lines = group.label ? wrapWords(group.label, SUMMARY_LABEL_WIDTH - font.padX * 2, width, true) : [];
    const plate = lines.length ? Math.max(...lines.map(width)) + font.padX * 2 : 0;
    const left = side === 'E' ? labelAt.x : labelAt.x - plate;
    const half = lines.length * font.lineHeight / 2 + font.padY;
    add({ minX: Math.min(bounds.minX, left), maxX: Math.max(bounds.maxX, left + plate), minY: Math.min(bounds.minY, labelAt.y - half), maxY: Math.max(bounds.maxY, labelAt.y + half) },
      `<path d="${path}" fill="none" ${paint('stroke', color)} stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      + (lines.length ? groupLabel(color, lines, left, labelAt.y, plate, { ...font, align: side === 'E' ? 'start' : 'end' }) : ''));
  }
  for (const node of nodes) card(node);

  function crossLinkLabels() {
    const labeled = routed.edgePaths.filter((edge) => !parentEdges.has(edge.id) && edge.label);
    if (!labeled.length) return;
    const font = { size: scaled(12), weight: 500 };
    const lineHeight = scaled(16);
    const obstacles = nodes.map((node) => {
      const { minX, maxX, minY, maxY } = nodeBounds(node, dimensions(node));
      return { left: minX - 10, right: maxX + (hiddenCounts.has(node.id) ? 50 : 10), top: minY - 12, bottom: maxY + 12 };
    });
    for (const edge of labeled) {
      const lines = wrapRelationshipLabel(edge.label, (text) => measure(text, font));
      const width = Math.ceil(Math.max(...lines.map((line) => measure(line, font)))) + 20;
      const height = lines.length * lineHeight + 12;
      const samples = pathSamples(edge.path, [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]);
      // The canvas hides a label without room; a picture cannot be zoomed to
      // find it, so there it goes on the middle of its line.
      const { x, y, anchor } = placeRelationshipLabel(samples, width, height, obstacles, 1) || { ...samples[0], anchor: samples[0] };
      const box = { minX: x - width / 2, maxX: x + width / 2, minY: y - height / 2, maxY: y + height / 2 };
      obstacles.push({ left: box.minX, right: box.maxX, top: box.minY, bottom: box.maxY });
      add({ minX: Math.min(box.minX, anchor.x), maxX: Math.max(box.maxX, anchor.x), minY: Math.min(box.minY, anchor.y), maxY: Math.max(box.maxY, anchor.y) },
        `<path d="M ${n(anchor.x)} ${n(anchor.y)} L ${n(x)} ${n(y)}" ${paint('stroke', palette['--edge-trunk'])} stroke-width="1" stroke-dasharray="3 3"/>`
        + `<path d="${nodeShapePath('rounded', width, height, { x: box.minX, y: box.minY, radius: 7 * look.radiusScale })}" ${paint('fill', palette['--bg-surface'])} ${paint('stroke', palette['--text-secondary'])} stroke-width="1" stroke-dasharray="3 3"/>`
        + textSvg(lines, { ...font, x: box.minX + 10, y: box.minY + 6 + lineHeight / 2, lineHeight, color: palette['--text-primary'] }));
    }
  }

  function card(node) {
    const { width, height, insetX = 0, insetY = 0, ruling } = dimensions(node);
    const x = node.x - width / 2, y = node.y - height / 2;
    const style = resolvedNodeStyle(node.style);
    const filled = isFilledShape(style.shape);
    const isRoot = Boolean(node.is_root) || node.id === rootId;
    const strong = node.emphasis === 'strong', subtle = node.emphasis === 'subtle';
    const accented = isAccent(node.color);
    const accent = accented ? accentHex(node.color) : null;
    const parts = [];

    // Outline, inside the card; an SVG stroke straddles its path.
    const { uniform, side, stripe } = cardOutline({ ...node, is_root: isRoot });
    const borderStyle = style.border_style === 'default' ? (subtle ? 'dotted' : 'solid') : style.border_style;
    const border = borderStyle === 'none' ? 0 : side;
    const { radius, corners } = cardCorners({ ...node, is_root: isRoot }, look.radiusScale);
    const inset = border / 2;
    const outline = nodeShapePath(style.shape, width - border, height - border, { x: x + inset, y: y + inset, radius: Math.max(0, radius - inset), corners });
    const fill = style.fill || (isRoot && !accented ? palette['--bg-node-root'] : palette['--bg-node']);
    const [borderColor, borderOpacity] = style.border_color ? [style.border_color, 1] : accented ? [accent, uniform ? 1 : 0.8]
      : node.is_starred ? [palette['--accent-star'], 0.65] : [isRoot ? palette['--accent-primary'] : palette['--border-strong'], 1];
    if (outline) {
      if (filled) parts.push(`<path d="${outline}" ${paint('fill', fill)}/>`);
      if (filled && accented && !style.fill) parts.push(`<path d="${outline}" fill="url(#turbo-accent-${node.color})"/>`);
      if (border) for (const stroke of borderStrokes({ outline, shape: style.shape, corners, style: borderStyle, width, height, side: border, x, y, seed: hashSeed(node.id), ruling, noted: Boolean(node.description?.trim()) })) {
        parts.push(`<path d="${stroke.d}" fill="none" ${paint('stroke', stroke.color || borderColor, (stroke.color ? 1 : borderOpacity) * (stroke.opacity ?? 1))} stroke-width="${n(stroke.width)}" stroke-linecap="${stroke.cap || 'round'}" stroke-linejoin="round"${dash(stroke.dashes)}/>`);
      }
    }
    // The accent stripe of the plain card.
    if (stripe > side) parts.push(`<path d="${stripePath(x, y, height, radius, stripe, border)}" ${paint('fill', accent)}/>`);

    // Contents, as far from the sides as the shape needs.
    const padX = (isRoot ? 14 : 10) * look.spacingScale + insetX, padY = (isRoot ? 10 : 8) * look.spacingScale + insetY;
    let left = x + stripe + padX;
    let right = x + width - side - padX;
    const contentLeft = left, contentRight = right;
    const text = style.text_color || (!filled ? canvasText : style.fill ? readableTextColor(fill) : readable(palette['--text-primary'], fill));
    const font = { size: scaled(isRoot ? 15 : 13.5), weight: isRoot || strong ? 700 : 500, italic: subtle };
    const hasNote = Boolean(node.description?.trim());
    const files = node.asset_ids?.length || 0;
    const image = images && node.images?.[0];

    // The canvas keeps room for the star and details buttons on every card.
    const controls = [];
    // On a chosen fill, marks in a theme color keep the theme's card behind them.
    const behind = (soft) => filled && style.fill ? palette['--bg-node'] : palette[soft];
    if (node.is_starred) controls.push((middle) => box(contentLeft, middle, behind('--accent-star-soft')) + icon('star', contentLeft + 4, middle - 7, 14, palette['--accent-star'], { filled: true }));
    left += 29;
    if (PICTURE_ICONS[node.icon] && node.icon !== 'star') {
      const at = left;
      controls.push((middle) => icon(node.icon, at, middle - 8, 16, text));
      left += 23;
    }
    if (hasNote) controls.push((middle) => box(contentRight - 22, middle, behind('--accent-primary-soft')) + icon('note', contentRight - 17.5, middle - 6.5, 13, palette['--accent-primary'], { opacity: 0.9 }));
    right -= 29;
    if (files) {
      const at = right - 36;
      controls.push((middle) => icon('attachment', at + 4, middle - 6, 12, text, { opacity: 0.75 })
        + textSvg([String(files)], { x: at + 19, y: middle, size: 11, color: text, opacity: 0.75 }));
      right -= 43;
    }

    const lineHeight = font.size * 1.32 * look.lineHeightScale;
    const label = String(node.label || '').trim();
    const lines = label ? wrapWords(label, right - left + 0.01, (value) => measure(value, font)) : [];
    const rowHeight = Math.max(22, lines.length * lineHeight);
    const contentHeight = rowHeight + (image ? 104 : 0);
    let top = hasNote ? y + side + padY : node.y - contentHeight / 2;
    if (image) {
      const source = images.get(image.asset_id);
      const imageX = (contentLeft + contentRight) / 2 - 80;
      parts.push(`<rect x="${n(imageX)}" y="${n(top)}" width="160" height="96" rx="7" ${paint('fill', palette['--bg-input'])}/>`,
        source ? `<image x="${n(imageX)}" y="${n(top)}" width="160" height="96" preserveAspectRatio="xMidYMid meet" xlink:href="${escapeXml(source)}"/>`
          : textSvg([source === null ? 'Image unavailable' : 'Loading image…'], { x: imageX + 80, y: top + 48, size: 11, color: palette['--text-secondary'], align: 'middle' }));
      top += 104;
    }
    const middle = top + rowHeight / 2;
    parts.push(...controls.map((control) => control(middle)));
    if (lines.length) parts.push(textSvg(lines, { ...font, x: left, y: middle - (lines.length - 1) * lineHeight / 2, lineHeight, color: text }));

    // A card made taller shows the start of its note, here as plain text.
    if (hasNote && height > compactHeight(node) + 8) {
      const noteFont = { size: scaled(12), weight: 400 };
      const noteLine = noteFont.size * 1.5 * look.lineHeightScale;
      const start = top + rowHeight + 8;
      const count = Math.floor((y + height - side - padY - start) / noteLine);
      const noteLines = [];
      for (const line of plainNoteLines(node.description)) {
        if (noteLines.length > count) break;
        noteLines.push(...wrapWords(line, contentRight - contentLeft, (value) => measure(value, noteFont), true));
      }
      if (noteLines.length > count && count > 0) {
        const shortened = (line) => `${line.replace(/[\s.,;:]+$/, '')}…`;
        let last = noteLines[count - 1];
        while (last.includes(' ') && measure(shortened(last), noteFont) > contentRight - contentLeft) last = last.slice(0, last.lastIndexOf(' '));
        noteLines[count - 1] = shortened(last);
      }
      if (count > 0) parts.push(textSvg(noteLines.slice(0, count), { ...noteFont, x: contentLeft, y: start + noteLine / 2, lineHeight: noteLine, color: text }));
    }

    const bounds = nodeBounds(node, { width, height });
    if (BORDER_OVERHANG[borderStyle]) for (const [side, sign] of [['minX', -1], ['minY', -1], ['maxX', 1], ['maxY', 1]]) bounds[side] += sign * BORDER_OVERHANG[borderStyle];
    const task = node.task && [TASK_STATUS_LABELS[node.task.status], node.task.assignee, node.task.due_date && `due ${node.task.due_date}`].filter(Boolean).join(' · ');
    if (task) {
      const badge = { size: 9, weight: 700 };
      const [background, color] = node.task.status === 'done' ? ['--accent-emerald', '--text-on-success']
        : node.task.status === 'blocked' ? ['--accent-danger', '--text-on-danger'] : ['--accent-primary', '--text-on-accent'];
      const badgeWidth = measure(task, badge) + 12;
      // The corners of these shapes are empty.
      const start = ['ellipse', 'diamond', 'hexagon', 'parallelogram'].includes(style.shape) ? node.x - badgeWidth / 2 : x + 10;
      parts.push(`<rect x="${n(start)}" y="${n(y - 8)}" width="${n(badgeWidth)}" height="15" rx="4" ${paint('fill', palette[background])}/>`,
        textSvg([task], { ...badge, x: start + 6, y: y - 0.5, color: palette[color] }));
      bounds.minY -= 8;
      bounds.minX = Math.min(bounds.minX, start);
      bounds.maxX = Math.max(bounds.maxX, start + badgeWidth);
    }
    const hidden = hiddenCounts.get(node.id);
    if (hidden) {
      const badge = { size: 11, weight: 500 };
      const badgeWidth = Math.max(28, measure(`+${hidden}`, badge) + 14);
      parts.push(`<rect x="${n(x + width + 3)}" y="${n(node.y - 11)}" width="${n(badgeWidth)}" height="22" rx="11" ${paint('fill', palette['--bg-node'])} ${paint('stroke', palette['--accent-primary'])} stroke-width="1"/>`,
        textSvg([`+${hidden}`], { ...badge, x: x + width + 3 + badgeWidth / 2, y: node.y, color: palette['--accent-primary-hover'], align: 'middle' }));
      bounds.maxX += 4 + badgeWidth;
    }
    add(bounds, `<g>${parts.join('')}</g>`);
  }

  const outer = items.reduce((all, { bounds }) => ({ minX: Math.min(all.minX, bounds.minX), minY: Math.min(all.minY, bounds.minY), maxX: Math.max(all.maxX, bounds.maxX), maxY: Math.max(all.maxY, bounds.maxY) }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  return { items, look, bounds: items.length ? { minX: Math.floor(outer.minX - PADDING), minY: Math.floor(outer.minY - PADDING), maxX: Math.ceil(outer.maxX + PADDING), maxY: Math.ceil(outer.maxY + PADDING) }
    : { minX: 0, minY: 0, maxX: 1, maxY: 1 } };
}

const box = (x, middle, color) => `<rect x="${n(x)}" y="${n(middle - 11)}" width="22" height="22" rx="6" ${paint('fill', color)}/>`;

const ACCENT_GRADIENTS = NODE_COLORS.filter(({ id }) => id !== 'default').map(({ id, hex }) =>
  `<linearGradient id="turbo-accent-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hex}" stop-opacity="0.15"/><stop offset="0.82" stop-color="${hex}" stop-opacity="0"/></linearGradient>`).join('');

/**
 * An SVG document of `width` × `height` (numbers in px, or lengths such as
 * "210mm"). `layers` are { view, x, y, width, height }: the parts of the map to
 * show and where, in the units of viewBox. Only what touches a view is written.
 * fontCss embeds fonts, which a picture used as an image cannot take from the page.
 */
export function svgDocument(picture, { width, height, viewBox, layers, background = null, fontCss = '', title = '', overlay = '' }) {
  const { look } = picture;
  const [x, y, w, h] = viewBox;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="${viewBox.map(n).join(' ')}"`
    + ` font-family="${escapeXml(look.fontStack)}"${look.letterSpacingEm ? ` letter-spacing="${look.letterSpacingEm}em"` : ''}>`
    + (title ? `<title>${escapeXml(title)}</title>` : '')
    + `<defs>${fontCss ? `<style>${escapeXml(fontCss)}</style>` : ''}${ACCENT_GRADIENTS}</defs>`
    + (background ? `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" ${paint('fill', background)}/>` : '')
    + layers.map((layer) => `<svg x="${n(layer.x)}" y="${n(layer.y)}" width="${n(layer.width)}" height="${n(layer.height)}" overflow="hidden"`
      + ` viewBox="${[layer.view.minX, layer.view.minY, layer.view.maxX - layer.view.minX, layer.view.maxY - layer.view.minY].map(n).join(' ')}">`
      + `${picture.items.filter(({ bounds }) => intersectsViewport(bounds, layer.view)).map(({ svg }) => svg).join('')}</svg>`).join('')
    + `${overlay}</svg>`;
}

/** The whole picture as one SVG document. */
export function pictureSvg(picture, { scale = 1, ...options } = {}) {
  const { minX, minY, maxX, maxY } = picture.bounds;
  const width = maxX - minX, height = maxY - minY;
  return svgDocument(picture, { width: Math.round(width * scale), height: Math.round(height * scale), viewBox: [0, 0, width, height],
    layers: [{ view: picture.bounds, x: 0, y: 0, width, height }], ...options });
}
