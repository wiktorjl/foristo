/**
 * Advanced Smart Edge Router & C1-Continuous Hierarchical Trunk Bundler
 *
 * Implements:
 * 1. Dynamic 4-sided port selection (N, S, E, W) based on aspect-weighted relative geometry
 * 2. Agglomerative 2D spatial clustering of grouped target nodes
 * 3. C1-continuous Shared Trunk & Sub-Cluster Bus generation (eliminating splayed edges)
 * 4. Strict perpendicular sorting to guarantee zero intra-bundle crossings
 * 5. Intermediate node bounding-box obstacle deflection
 */

import { isHierarchy, compareSiblings, forestRoots } from '../../shared/hierarchy.mjs';
import { pathBounds } from './viewport.mjs';
import { NODE_ICONS } from '../../shared/formatting.mjs';
import { cardOutline, connectionLook } from './ideaAppearance.mjs';
import { fitShape, shapeSideInset } from './nodeShapes.mjs';
import { arrowEnds } from './lineArrows.mjs';
import { edgeHandlePoint } from './edgeHandlePoint.mjs';
import { createObstacleIndex } from './obstacleIndex.mjs';
import { radialPositions } from './radialLayout.mjs';
import { TREE_LAYOUTS, treePositions } from './treeLayouts.mjs';
import { connectionShapes, ribAt } from './connectionShapes.mjs';
import { layoutChildPosition } from './childPlacement.mjs';
import { arrangeAroundGroups, groupsWithout, makeRoomForGroups, siblingsTogether } from './groupLayout.mjs';
import {
  DEFAULT_UI_SETTINGS,
  getUiTypographyMetrics,
  readUiSettings,
  UI_SETTINGS_EVENT
} from './uiSettings.mjs';

let labelMeasureContext;
const dimensionCache = new Map();
let nodeTypography = getUiTypographyMetrics(
  typeof window !== 'undefined' ? readUiSettings() : DEFAULT_UI_SETTINGS
);

// A card that did not change between frames is measured once. Entries are
// remembered per node object but checked against the few fields that decide the
// measurement, so editing a node in place still gives fresh dimensions. Fonts
// finishing loading change measurements without touching nodes: they clear the
// cache, which bumps the generation and invalidates these entries too.
let dimensionGeneration = 0;
const dimensionsByNode = new WeakMap();

export function clearNodeDimensionCache() {
  dimensionCache.clear();
  dimensionGeneration++;
}

export function setNodeTypographyMetrics(metrics) {
  const next = metrics || getUiTypographyMetrics(DEFAULT_UI_SETTINGS);
  if (
    nodeTypography.fontId === next.fontId &&
    nodeTypography.textScale === next.textScale &&
    nodeTypography.spacingScale === next.spacingScale &&
    nodeTypography.lineHeightScale === next.lineHeightScale &&
    nodeTypography.letterSpacingEm === next.letterSpacingEm
  ) {
    return;
  }
  nodeTypography = next;
  clearNodeDimensionCache();
}

if (typeof window !== 'undefined') {
  window.addEventListener(UI_SETTINGS_EVENT, (event) => {
    setNodeTypographyMetrics(getUiTypographyMetrics(event.detail));
  });
}

export function getNodeDimensions(node, showThumbnails = true, fontRevision = 0) {
  const known = dimensionsByNode.get(node);
  const assets = node.asset_ids?.length || 0;
  const images = node.images?.length || 0;
  if (known && known.generation === dimensionGeneration && known.showThumbnails === showThumbnails && known.label === node.label
    && known.isRoot === node.is_root && known.emphasis === node.emphasis && known.icon === node.icon && known.color === node.color && known.style === node.style
    && known.width === node.width && known.height === node.height && known.assets === assets && known.images === images) return known.dimensions;
  const dimensions = measureNodeDimensions(node, showThumbnails, fontRevision);
  dimensionsByNode.set(node, { generation: dimensionGeneration, showThumbnails, label: node.label, isRoot: node.is_root,
    emphasis: node.emphasis, icon: node.icon, color: node.color, style: node.style, width: node.width, height: node.height, assets, images, dimensions });
  return dimensions;
}

const compactHeightByNode = new WeakMap();
// The height a card would have without a stored size. Notes previews compare
// against it on every card render, so cache it with the node like its size.
export function getCompactNodeHeight(node, showThumbnails = true, fontRevision = 0) {
  const known = compactHeightByNode.get(node);
  const assets = node.asset_ids?.length || 0;
  const images = node.images?.length || 0;
  if (known && known.generation === dimensionGeneration && known.showThumbnails === showThumbnails
    && known.fontRevision === fontRevision && known.label === node.label && known.isRoot === node.is_root
    && known.emphasis === node.emphasis && known.icon === node.icon && known.color === node.color && known.style === node.style && known.width === node.width
    && known.assets === assets && known.images === images) return known.height;
  const { height } = measureNodeDimensions({ ...node, height: 0 }, showThumbnails, fontRevision);
  compactHeightByNode.set(node, { generation: dimensionGeneration, showThumbnails, fontRevision, label: node.label,
    isRoot: node.is_root, emphasis: node.emphasis, icon: node.icon, color: node.color, style: node.style, width: node.width, assets, images, height });
  return height;
}

function measureNodeDimensions(node, showThumbnails, fontRevision) {
  const label = String(node.label || '').trim();
  const isRoot = Boolean(node.is_root);
  const strong = node.emphasis === 'strong';
  const hasIcon = NODE_ICONS.some((icon) => icon.id !== 'none' && icon.id === node.icon);
  const hasImage = showThumbnails && node.images?.length > 0;
  const { shape, side, stripe } = cardOutline(node);
  const ruled = node.style?.border_style === 'notepad';
  const { fontId, fontStack, textScale, spacingScale, lineHeightScale, letterSpacingEm } = nodeTypography;
  // Position changes and selection do not change label geometry. Bound this
  // content cache so visits to many projects cannot retain labels indefinitely.
  const cacheKey = JSON.stringify([fontRevision, fontId, textScale, spacingScale, lineHeightScale, letterSpacingEm,
    label, isRoot, node.width || 0, node.height || 0,
    Boolean(node.asset_ids?.length), Boolean(hasImage), node.emphasis || 'default', hasIcon, shape, side, stripe, ruled]);
  if (dimensionCache.has(cacheKey)) return dimensionCache.get(cacheKey);
  if (!labelMeasureContext && typeof document !== 'undefined') {
    labelMeasureContext = document.createElement('canvas').getContext('2d');
    document.fonts?.ready.then(clearNodeDimensionCache);
  }
  const fontSize = (isRoot ? 15 : 13.5) * textScale;
  if (labelMeasureContext) {
    labelMeasureContext.font = `${node.emphasis === 'subtle' ? 'italic ' : ''}${isRoot || strong ? '700' : '500'} ${fontSize}px ${fontStack}`;
    if ('letterSpacing' in labelMeasureContext) {
      labelMeasureContext.letterSpacing = letterSpacingEm ? `${letterSpacingEm}em` : '0px';
    }
  }
  const canvasTracksLetterSpacing = Boolean(labelMeasureContext && 'letterSpacing' in labelMeasureContext);
  const measure = (text) => {
    const baseWidth = labelMeasureContext
      ? labelMeasureContext.measureText(text).width
      : Array.from(text).length * (isRoot ? 9 : strong ? 8.6 : 8) * textScale;
    const extraSpacing = letterSpacingEm && !canvasTracksLetterSpacing
      ? Array.from(text).length * letterSpacingEm * fontSize
      : 0;
    return baseWidth + extraSpacing;
  };
  const words = label.split(/\s+/);
  // Include borders, horizontal padding, both 22px controls, and both 7px gaps.
  // The sums below hold the usual border, 1.5px or 2px for the root.
  const borderGrowth = 2 * (side - (isRoot ? 2 : 1.5));
  const stripeWidth = stripe - side;
  const padDeltaX = (isRoot ? 28 : 20) * (spacingScale - 1);
  const padDeltaY = (isRoot ? 20 : 16) * (spacingScale - 1);
  const chromeWidth = (isRoot ? 90 : 81) + padDeltaX + (hasIcon ? 23 : 0) + (node.asset_ids?.length ? 43 : 0) + borderGrowth + stripeWidth;
  const longestWord = Math.max(0, ...words.map(measure));
  const maxPreferredWidth = Math.round((isRoot ? 260 : 240) * Math.max(1, textScale));
  const preferredWidth = Math.min(maxPreferredWidth, measure(label) + chromeWidth + 4);
  const imageWidth = hasImage ? (isRoot ? 192 : 184) : 0;
  const natural = Math.ceil(Math.max(imageWidth, isRoot ? 176 : 142, preferredWidth, longestWord + chromeWidth + 4));
  const wrapSlack = fontId === 'inter' && letterSpacingEm === 0 && textScale === 1 ? 0.5 : 2;
  const lineHeight = 1.32 * lineHeightScale;
  const linesFor = (width) => {
    const availableWidth = width - chromeWidth;
    let lines = 1;
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      // Half a pixel of slack: a card a little too tall is harmless, a label
      // that wraps in the browser but not here spills out of its card.
      if (line && measure(candidate) > availableWidth - wrapSlack) { lines++; line = word; }
      else line = candidate;
    }
    return lines;
  };
  const rowHeight = (lines) => Math.max(22, Math.ceil(lines * fontSize * lineHeight));
  const heightFor = (width) => {
    return rowHeight(linesFor(width)) + (isRoot ? 24 : 19) + padDeltaY + borderGrowth + (hasImage ? 104 : 0);
  };
  let dimensions;
  if (['rounded', 'rectangle', 'underline', 'none'].includes(shape)) {
    const width = Math.ceil(Math.max(node.width || 0, natural));
    dimensions = { width, height: Math.ceil(Math.max(node.height || 0, heightFor(width))) };
  } else dimensions = fitShape(shape, natural, heightFor, { width: node.width || 0, height: node.height || 0 }, hasImage);
  if (ruled) {
    // Where the lines of a notepad page go: between the lines of the label,
    // which is in the middle of the card, or at its top above shown notes.
    const { width, height, insetX = 0, insetY = 0 } = dimensions;
    const lines = linesFor(width - 2 * insetX), gap = fontSize * lineHeight, row = rowHeight(lines);
    const above = (hasImage ? 104 : 0) + (row - lines * gap) / 2;
    dimensions.ruling = { gap, top: side + (isRoot ? 10 : 8) * spacingScale + insetY + above,
      middle: (height - row - (hasImage ? 104 : 0)) / 2 + above,
      // Between the star button and the label.
      margin: side + (isRoot ? 14 : 10) * spacingScale + insetX + 25.5 };
  }
  if (dimensionCache.size >= 10_000) dimensionCache.delete(dimensionCache.keys().next().value);
  dimensionCache.set(cacheKey, dimensions);
  return dimensions;
}

/**
 * Determine optimal exit port on source node and entry port on target node
 */
export function selectOptimalPorts(source, target, sDim, tDim) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  // Horizontal exit (E/W) is preferred whenever horizontal distance is at least 75% of vertical distance.
  // Vertical exit (N/S) is used when target is primarily above or below source (absDy > absDx * 1.33).
  let sourceSide;
  let targetSide;

  if (absDx >= absDy * 0.75) {
    sourceSide = dx >= 0 ? 'E' : 'W';
    if (absDx > (sDim.width + tDim.width) * 0.45) {
      targetSide = dx >= 0 ? 'W' : 'E';
    } else {
      targetSide = dy >= 0 ? 'N' : 'S';
    }
  } else {
    sourceSide = dy >= 0 ? 'S' : 'N';
    if (absDy > (sDim.height + tDim.height) * 0.55) {
      targetSide = dy >= 0 ? 'N' : 'S';
    } else {
      targetSide = dx >= 0 ? 'W' : 'E';
    }
  }

  return { sourceSide, targetSide };
}

export function getPortPoint(node, dim, side, offset = 0) {
  const shape = node.style?.shape || 'rounded';
  const inset = shapeSideInset(shape, dim.width, dim.height, side, offset, node.style?.corners);
  const hw = dim.width / 2 - (side === 'E' || side === 'W' ? inset : 0);
  const hh = dim.height / 2 - (side === 'N' || side === 'S' ? inset : 0);
  // An underlined idea is joined at the ends of its line.
  if (shape === 'underline' && (side === 'E' || side === 'W')) offset = hh - cardOutline(node).side / 2;
  switch (side) {
    case 'E':
      return { x: node.x + hw, y: node.y + offset, nx: 1, ny: 0 };
    case 'W':
      return { x: node.x - hw, y: node.y + offset, nx: -1, ny: 0 };
    case 'S':
      return { x: node.x + offset, y: node.y + hh, nx: 0, ny: 1 };
    case 'N':
    default:
      return { x: node.x + offset, y: node.y - hh, nx: 0, ny: -1 };
  }
}

/**
 * Partition sorted items into spatial clusters based on 2D proximity of target nodes
 */
function partitionSpatialClusters(items, gapThreshold = 135) {
  if (items.length <= 1) return [items];
  const clusters = [];
  let current = [items[0]];

  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const curr = items[i];
    const perpGap = Math.abs(curr.perpCoord - prev.perpCoord);
    const euclidDist = Math.hypot(
      curr.target.x - prev.target.x,
      curr.target.y - prev.target.y
    );
    if (perpGap > gapThreshold || euclidDist > gapThreshold * 1.65) {
      clusters.push(current);
      current = [curr];
    } else {
      current.push(curr);
    }
  }
  clusters.push(current);
  return clusters;
}

/**
 * Check if a curve passes inside any unrelated intermediate node box
 * and compute a smooth deflection vector around the obstacle.
 */
function computeObstacleDeflection(p1, p2, sourceId, targetId, nodeMap, dimMap, obstacles, queries) {
  queries?.push({ p1, p2, sourceId, targetId });
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 80) return { dx: 0, dy: 0 };

  const ux = dx / segLen;
  const uy = dy / segLen;
  const nx = -uy;
  const ny = ux;

  let deflectX = 0;
  let deflectY = 0;

  for (const [id, node] of obstacles ? obstacles(p1, p2) : nodeMap.entries()) {
    if (id === sourceId || id === targetId) continue;
    const dim = dimMap.get(id);
    if (!dim) continue;

    const vx = node.x - p1.x;
    const vy = node.y - p1.y;
    const t = (vx * ux + vy * uy) / segLen;
    if (t <= 0.12 || t >= 0.88) continue;

    const perpDist = vx * nx + vy * ny;
    const clearanceRadius = Math.max(dim.width, dim.height) * 0.52 + 18;

    if (Math.abs(perpDist) < clearanceRadius) {
      const pushDir = perpDist >= 0 ? -1 : 1;
      const pushMag = (clearanceRadius - Math.abs(perpDist)) * 1.35;
      deflectX += nx * pushDir * pushMag;
      deflectY += ny * pushDir * pushMag;
    }
  }

  return {
    dx: Math.max(-110, Math.min(110, deflectX)),
    dy: Math.max(-110, Math.min(110, deflectY))
  };
}

/**
 * Build a C1-continuous Cubic Bezier stem between two oriented points
 */
function buildC1StemPath(start, end) {
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const handle = Math.max(16, dist * 0.48);
  const c1x = start.x + start.nx * handle;
  const c1y = start.y + start.ny * handle;
  const c2x = end.x - end.nx * handle;
  const c2y = end.y - end.ny * handle;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

/**
 * Build a smooth rounded orthogonal ("Metro Bus") SVG path between two points
 */
function buildMetroBranchPath(start, end, radius = 14) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (Math.abs(dx) < 2 || Math.abs(dy) < 2) {
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }

  const isHorizontal = Math.abs(start.nx) > 0;
  if (isHorizontal) {
    const midX = start.x + dx * 0.5;
    const r = Math.min(radius, Math.abs(dx) * 0.4, Math.abs(dy) * 0.4);
    const sx = Math.sign(dx) || 1;
    const sy = Math.sign(dy) || 1;

    return [
      `M ${start.x.toFixed(1)} ${start.y.toFixed(1)}`,
      `L ${(midX - sx * r).toFixed(1)} ${start.y.toFixed(1)}`,
      `Q ${midX.toFixed(1)} ${start.y.toFixed(1)} ${midX.toFixed(1)} ${(start.y + sy * r).toFixed(1)}`,
      `L ${midX.toFixed(1)} ${(end.y - sy * r).toFixed(1)}`,
      `Q ${midX.toFixed(1)} ${end.y.toFixed(1)} ${(midX + sx * r).toFixed(1)} ${end.y.toFixed(1)}`,
      `L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`
    ].join(' ');
  } else {
    const midY = start.y + dy * 0.5;
    const r = Math.min(radius, Math.abs(dx) * 0.4, Math.abs(dy) * 0.4);
    const sx = Math.sign(dx) || 1;
    const sy = Math.sign(dy) || 1;

    return [
      `M ${start.x.toFixed(1)} ${start.y.toFixed(1)}`,
      `L ${start.x.toFixed(1)} ${(midY - sy * r).toFixed(1)}`,
      `Q ${start.x.toFixed(1)} ${midY.toFixed(1)} ${(start.x + sx * r).toFixed(1)} ${midY.toFixed(1)}`,
      `L ${(end.x - sx * r).toFixed(1)} ${midY.toFixed(1)}`,
      `Q ${end.x.toFixed(1)} ${midY.toFixed(1)} ${end.x.toFixed(1)} ${(midY + sy * r).toFixed(1)}`,
      `L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`
    ].join(' ');
  }
}

// The sides that connections in a row or column of children use.
const SHAPE_SIDES = { down: ['S', 'N'], right: ['E', 'W'], left: ['W', 'E'] };
const OWN_LINES = new Set(['list-down', 'list-up', 'axis', 'rib-up', 'rib-down', 'twig']);

// Lists, timelines and fishbones have lines of their own, the same in every
// routing style. Connections share the line their family hangs from: each draws
// only the part from the previous one on, so that it keeps its own color,
// highlight and hit area.
function routeOwnLines(group, selectedNodeId) {
  const shape = group[0].shape;
  const parent = getPortPoint(group[0].source, group[0].sDim, { 'list-down': 'S', 'list-up': 'N' }[shape] || 'E');
  const listed = shape === 'list-down' || shape === 'list-up';
  const middle = group[0].source.y;
  const joint = (item) => ribAt({ ...item.target, height: item.tDim.height }, middle);
  const along = listed ? (item) => Math.abs(item.target.y - parent.y) : shape === 'axis' ? (item) => item.target.x : joint;
  group.sort((a, b) => along(a) - along(b));
  const point = (x, y) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  // Only the first part of a shared line leaves the parent; a twig has its own.
  const ownArrows = (item, index, pStart) => {
    if (shape === 'twig') return lineArrows([item], { from: { ...pStart, nx: 0 }, end: true });
    const end = lineArrows([item], { end: true }), start = index === 0 && lineArrows(group, { from: parent });
    return start || end ? { arrows: { start: Boolean(start), end: Boolean(end), beside: Boolean(start) && start.arrows.beside } } : null;
  };
  let from = parent;
  return group.map((item, index) => {
    const { source, target, tDim, sDim } = item;
    let pStart = from, pEnd, path;
    if (listed) {
      pEnd = getPortPoint(target, tDim, 'W');
      if (pEnd.x < parent.x + 6) {
        // A card widened over the line: it goes into the card, and on from its other side.
        pEnd = { x: parent.x, y: target.y - parent.ny * tDim.height / 2, nx: 0, ny: -parent.ny };
        path = `M ${point(from.x, from.y)} L ${point(pEnd.x, pEnd.y)}`;
        from = { ...parent, y: target.y + parent.ny * tDim.height / 2 };
      } else {
        const turn = parent.ny * Math.min(10, pEnd.x - parent.x, Math.abs(pEnd.y - from.y));
        path = `M ${point(from.x, from.y)} L ${point(parent.x, pEnd.y - turn)} Q ${point(parent.x, pEnd.y)} ${point(parent.x + Math.abs(turn), pEnd.y)} L ${point(pEnd.x, pEnd.y)}`;
        from = { ...parent, y: pEnd.y - turn };
      }
    } else if (shape === 'axis') {
      pEnd = getPortPoint(target, tDim, 'W');
      path = `M ${point(from.x, from.y)} L ${point(pEnd.x, pEnd.y)}`;
      from = getPortPoint(target, tDim, 'E');
    } else if (shape === 'twig') {
      pEnd = getPortPoint(target, tDim, 'W');
      pStart = { x: ribAt({ ...source, height: sDim.height }, pEnd.y), y: pEnd.y, nx: 1, ny: 0 };
      path = `M ${point(pStart.x, pStart.y)} L ${point(pEnd.x, pEnd.y)}`;
    } else {
      pEnd = getPortPoint(target, tDim, item.shape === 'rib-up' ? 'S' : 'N');
      const x = joint(item);
      path = `M ${point(from.x, from.y)} L ${point(x, middle)} L ${point(pEnd.x, pEnd.y)}`;
      from = { x, y: middle, nx: 1, ny: 0 };
    }
    return { id: item.edge.id, source_node_id: source.id, target_node_id: target.id, path, pStart, pEnd,
      isHighlighted: selectedNodeId && (source.id === selectedNodeId || target.id === selectedNodeId),
      bundled: false, color: target.color || source.color || 'default', ...lineLook([item]),
      ...ownArrows(item, index, pStart) };
  });
}

// The look of the line to an idea belongs to that idea; cross-links keep their
// own. A stem shared by several lines takes the look they have in common.
function lineLook(items) {
  const [line, ...others] = items.map((item) => isHierarchy(item.edge) ? connectionLook(item.target.style) : null);
  return line && others.every((other) => JSON.stringify(other) === JSON.stringify(line)) ? { line } : null;
}

// A cross-link points to the idea it was drawn to.
const CROSS_LINK_ENDS = { parent: false, idea: true };

// The arrows on a part of the route to some ideas, for arrowHead: at its start,
// where the part leaves the parent (from is the port there), and at its end.
// A shared stem has an arrow when any of its lines has one. beside says that the
// button that collapses the branch is there, which would cover the arrow.
function lineArrows(items, { from = null, end = false }) {
  const ends = items.map((item) => isHierarchy(item.edge) ? arrowEnds(item.target.style) : CROSS_LINK_ENDS);
  const arrows = { start: Boolean(from) && ends.some((each) => each?.parent), end: end && ends.some((each) => each?.idea), beside: from?.nx === 1 };
  return arrows.start || arrows.end ? { arrows } : null;
}

/**
 * Main entry point: Computes smartly bundled and routed paths for all edges
 */
// Routes one port group (all edges leaving one side of one source, or one
// cross-link). Every obstacle query is recorded so a cached result can later be
// checked against moved nodes without routing again.
function routeGroup(groupKey, group, { routingStyle, selectedNodeId, nodeMap, dimMap, obstacles }) {
  const edgePaths = [];
  const trunks = [];
  const junctions = [];
  const queries = [];
  if (OWN_LINES.has(group[0].shape)) return { edgePaths: routeOwnLines(group, selectedNodeId), trunks, junctions, queries };
  // Strictly sort by perpendicular coordinate of target to guarantee zero intra-bundle crossings
  group.sort((a, b) => a.perpCoord - b.perpCoord);

  const sample = group[0];
  // Children in a row or column have nothing between them and their parent, so
  // their curves keep within the gap instead of swinging out around other cards.
  const aligned = group.every((item) => item.shape);
  const gapTangent = (start, end) => Math.abs((end.x - start.x) * start.nx + (end.y - start.y) * start.ny) * 0.55;
  const portOrigin = getPortPoint(sample.source, sample.sDim, sample.sourceSide, 0);

  // Single edge or unbundled 'organic' mode
  if (group.length === 1 || routingStyle === 'organic') {
    const count = group.length;
    // Many connections stay within the side of the card that they leave.
    const spread = Math.min(8, ((sample.isHoriz ? sample.sDim.height : sample.sDim.width) - 16) / (count - 1));
    group.forEach((item, idx) => {
      const portOffset = count > 1 ? (idx - (count - 1) / 2) * spread : 0;
      const pStart = getPortPoint(item.source, item.sDim, item.sourceSide, portOffset);
      const pEnd = getPortPoint(item.target, item.tDim, item.targetSide, 0);

      const dist = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);
      const tangentLen = aligned ? gapTangent(pStart, pEnd) : Math.min(140, Math.max(36, dist * 0.38));

      const deflect = aligned ? { dx: 0, dy: 0 } : computeObstacleDeflection(
        pStart,
        pEnd,
        item.source.id,
        item.target.id,
        nodeMap,
        dimMap,
        obstacles,
        queries
      );

      const c1x = pStart.x + pStart.nx * tangentLen + deflect.dx * 0.5;
      const c1y = pStart.y + pStart.ny * tangentLen + deflect.dy * 0.5;
      const c2x = pEnd.x + pEnd.nx * tangentLen + deflect.dx * 0.5;
      const c2y = pEnd.y + pEnd.ny * tangentLen + deflect.dy * 0.5;

      const path =
        routingStyle === 'metro'
          ? buildMetroBranchPath(pStart, pEnd, 14)
          : `M ${pStart.x.toFixed(1)} ${pStart.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)}`;

      const isHighlighted =
        selectedNodeId &&
        (item.source.id === selectedNodeId || item.target.id === selectedNodeId);

      edgePaths.push({
        id: item.edge.id,
        source_node_id: item.source.id,
        target_node_id: item.target.id,
        path,
        pStart,
        pEnd,
        isHighlighted,
        bundled: false,
        color: item.target.color || item.source.color || 'default',
        ...lineLook([item]),
        ...lineArrows([item], { from: pStart, end: true })
      });
    });
    return { edgePaths, trunks, junctions, queries };
  }

  // Multiple edges leaving this port -> Partition into spatial clusters
  const subClusters = aligned ? [group] : partitionSpatialClusters(group, 145);

  const minAxial = Math.min(...group.map((g) => g.axialDist));
  const avgPerp = group.reduce((acc, g) => acc + g.perpCoord, 0) / group.length;

  // If all edges on this side belong to a single cohesive spatial group, extend trunk 48% toward the group centroid!
  const singleCohesiveCluster = subClusters.length === 1;
  const trunkRatio = singleCohesiveCluster ? 0.48 : 0.32;
  const primaryTrunkLen = aligned ? Math.min(40, minAxial * 0.35) : Math.min(130, Math.max(32, minAxial * trunkRatio));

  const perpPullFactor = singleCohesiveCluster ? 0.45 : 0.22;
  const clampedPerpShift = aligned ? 0 : Math.max(
    -95,
    Math.min(95, (avgPerp - sample.sourcePerp) * perpPullFactor)
  );

  const primaryJunction = sample.isHoriz
    ? {
        x: portOrigin.x + portOrigin.nx * primaryTrunkLen,
        y: portOrigin.y + clampedPerpShift,
        nx: portOrigin.nx,
        ny: 0
      }
    : {
        x: portOrigin.x + clampedPerpShift,
        y: portOrigin.y + portOrigin.ny * primaryTrunkLen,
        nx: 0,
        ny: portOrigin.ny
      };

  const primaryTrunkPath =
    routingStyle === 'metro'
      ? buildMetroBranchPath(portOrigin, primaryJunction, 12)
      : buildC1StemPath(portOrigin, primaryJunction);

  const anyHighlightedInGroup = group.some(
    (g) =>
      selectedNodeId &&
      (g.source.id === selectedNodeId || g.target.id === selectedNodeId)
  );
  const groupLook = lineLook(group);
  const groupNodeIds = [sample.source.id, ...group.map((item) => item.target.id)];

  trunks.push({
    id: `trunk_${groupKey}`,
    source_node_id: sample.source.id,
    nodeIds: groupNodeIds,
    path: primaryTrunkPath,
    isHighlighted: anyHighlightedInGroup,
    count: group.length,
    ...groupLook,
    ...lineArrows(group, { from: portOrigin })
  });

  junctions.push({
    id: `junc_${groupKey}`,
    x: primaryJunction.x,
    y: primaryJunction.y,
    nodeIds: groupNodeIds,
    isHighlighted: anyHighlightedInGroup,
    count: group.length,
    ...groupLook
  });

  // Route from primaryJunction to each spatial sub-cluster
  for (let cIdx = 0; cIdx < subClusters.length; cIdx++) {
    const cluster = subClusters[cIdx];
    let branchOrigin = primaryJunction;
    let prePrefixPath = primaryTrunkPath;

    if (subClusters.length > 1 && cluster.length >= 2) {
      const clusterMinAxial = Math.min(...cluster.map((g) => g.axialDist));
      const clusterAvgPerp =
        cluster.reduce((acc, g) => acc + g.perpCoord, 0) / cluster.length;

      const subTrunkLen = Math.min(
        155,
        Math.max(primaryTrunkLen + 32, clusterMinAxial * 0.56)
      );

      const subJunction = sample.isHoriz
        ? {
            x: portOrigin.x + portOrigin.nx * subTrunkLen,
            y: portOrigin.y + (clusterAvgPerp - sample.sourcePerp) * 0.68,
            nx: portOrigin.nx,
            ny: 0
          }
        : {
            x: portOrigin.x + (clusterAvgPerp - sample.sourcePerp) * 0.68,
            y: portOrigin.y + portOrigin.ny * subTrunkLen,
            nx: 0,
            ny: portOrigin.ny
          };

      const subPath =
        routingStyle === 'metro'
          ? buildMetroBranchPath(primaryJunction, subJunction, 12)
          : buildC1StemPath(primaryJunction, subJunction);

      const subHighlighted = cluster.some(
        (g) =>
          selectedNodeId &&
          (g.source.id === selectedNodeId || g.target.id === selectedNodeId)
      );
      const clusterLook = lineLook(cluster);
      const clusterNodeIds = [sample.source.id, ...cluster.map((item) => item.target.id)];

      trunks.push({
        id: `subtrunk_${groupKey}_${cIdx}`,
        source_node_id: sample.source.id,
        nodeIds: clusterNodeIds,
        path: subPath,
        isHighlighted: subHighlighted,
        count: cluster.length,
        ...clusterLook
      });

      junctions.push({
        id: `subjunc_${groupKey}_${cIdx}`,
        x: subJunction.x,
        y: subJunction.y,
        nodeIds: clusterNodeIds,
        isHighlighted: subHighlighted,
        count: cluster.length,
        ...clusterLook
      });

      branchOrigin = subJunction;
      prePrefixPath = `${primaryTrunkPath} ${subPath.replace(/^M [^ ]+ [^ ]+ /, '')}`;
    }

    // Fan out with C1 tangent continuity from branchOrigin to each target in the cluster
    for (const item of cluster) {
      const pEnd = getPortPoint(item.target, item.tDim, item.targetSide, 0);
      const remDist = Math.hypot(pEnd.x - branchOrigin.x, pEnd.y - branchOrigin.y);
      const outTangent = aligned ? gapTangent(branchOrigin, pEnd) : Math.min(110, Math.max(26, remDist * 0.44));
      const inTangent = outTangent;

      const deflect = aligned ? { dx: 0, dy: 0 } : computeObstacleDeflection(
        branchOrigin,
        pEnd,
        item.source.id,
        item.target.id,
        nodeMap,
        dimMap,
        obstacles,
        queries
      );

      const c1x = branchOrigin.x + branchOrigin.nx * outTangent + deflect.dx * 0.4;
      const c1y = branchOrigin.y + branchOrigin.ny * outTangent + deflect.dy * 0.4;
      const c2x = pEnd.x + pEnd.nx * inTangent + deflect.dx * 0.4;
      const c2y = pEnd.y + pEnd.ny * inTangent + deflect.dy * 0.4;

      let branchSegment;
      let fullHitPath;
      if (routingStyle === 'metro') {
        branchSegment = buildMetroBranchPath(branchOrigin, pEnd, 14);
        fullHitPath = `${prePrefixPath} ${branchSegment.replace(/^M [^ ]+ [^ ]+ /, '')}`;
      } else {
        branchSegment = `M ${branchOrigin.x.toFixed(1)} ${branchOrigin.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)}`;
        fullHitPath = `${prePrefixPath} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)}`;
      }

      const isHighlighted =
        selectedNodeId &&
        (item.source.id === selectedNodeId || item.target.id === selectedNodeId);

      edgePaths.push({
        id: item.edge.id,
        source_node_id: item.source.id,
        target_node_id: item.target.id,
        path: branchSegment,
        fullHitPath,
        pStart: portOrigin,
        pJunction: branchOrigin,
        pEnd,
        isHighlighted,
        bundled: true,
        color: item.target.color || item.source.color || 'default',
        ...lineLook([item]),
        ...lineArrows([item], { end: true })
      });
    }
  }
  return { edgePaths, trunks, junctions, queries };
}

// An obstacle moves a route only when its center lies in the band around the
// straight connection that computeObstacleDeflection tests. This is the same
// test, so a cached route stays exact unless a moved node enters or leaves it.
function obstacleReaches(query, x, y, dim) {
  const { p1, p2 } = query;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 80) return false;
  const ux = dx / segLen;
  const uy = dy / segLen;
  const vx = x - p1.x;
  const vy = y - p1.y;
  const t = (vx * ux + vy * uy) / segLen;
  if (t <= 0.12 || t >= 0.88) return false;
  return Math.abs(vx * -uy + vy * ux) < Math.max(dim.width, dim.height) * 0.52 + 18;
}

// Moved nodes, in both their old and new places, bucketed by position. A query
// can only be reached by a point within its segment's box grown by the largest
// clearance radius, so a drag checks the nearby points rather than all of them.
const MOVED_CELL = 256;
const CELL_LIMIT = 2 ** 20;
const cellKey = (x, y) => x * 2 ** 22 + y;
function movedPointIndex(moved) {
  const points = [];
  let reach = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { id, old, next } of moved) {
    for (const state of [old, next]) {
      if (!state) continue;
      points.push({ id, x: state.x, y: state.y, dim: state.dim });
      reach = Math.max(reach, Math.max(state.dim.width, state.dim.height) * 0.52 + 18);
      minX = Math.min(minX, state.x); maxX = Math.max(maxX, state.x);
      minY = Math.min(minY, state.y); maxY = Math.max(maxY, state.y);
    }
  }
  const cells = new Map();
  let usable = true;
  for (const point of points) {
    const cx = Math.floor(point.x / MOVED_CELL);
    const cy = Math.floor(point.y / MOVED_CELL);
    if (!(Math.abs(cx) < CELL_LIMIT && Math.abs(cy) < CELL_LIMIT)) { usable = false; break; }
    const key = cellKey(cx, cy);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(point);
  }
  const hits = (query, point) => point.id !== query.sourceId && point.id !== query.targetId
    && obstacleReaches(query, point.x, point.y, point.dim);
  return {
    reaches(query) {
      if (!points.length) return false;
      const { p1, p2 } = query;
      const left = Math.min(p1.x, p2.x) - reach;
      const right = Math.max(p1.x, p2.x) + reach;
      const top = Math.min(p1.y, p2.y) - reach;
      const bottom = Math.max(p1.y, p2.y) + reach;
      // Most connections are nowhere near the moved nodes.
      if (right < minX || left > maxX || bottom < minY || top > maxY) return false;
      const inBox = (point) => point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
      const fromX = Math.floor(Math.max(left, minX) / MOVED_CELL), toX = Math.floor(Math.min(right, maxX) / MOVED_CELL);
      const fromY = Math.floor(Math.max(top, minY) / MOVED_CELL), toY = Math.floor(Math.min(bottom, maxY) / MOVED_CELL);
      // Long connections cover many empty cells; scanning the points is cheaper.
      if (!usable || (toX - fromX + 1) * (toY - fromY + 1) > cells.size) return points.some((point) => inBox(point) && hits(query, point));
      for (let x = fromX; x <= toX; x++) for (let y = fromY; y <= toY; y++) {
        const bucket = cells.get(cellKey(x, y));
        if (bucket && bucket.some((point) => inBox(point) && hits(query, point))) return true;
      }
      return false;
    }
  };
}

// The style fields that decide where a connection ends and how it is drawn.
export const routeStyle = ({ shape, corners, border_width, line_color, line_style, line_width, line_arrows } = {}) =>
  [shape, corners, border_width, line_color, line_style, line_width, line_arrows].join();

// The edge fields that decide a route; compared field by field, without building a key.
const edgeFields = (edge) => ({ source: edge.source_node_id, target: edge.target_node_id, kind: edge.kind, label: edge.label || '', order: edge.sort_order });
const sameEdgeFields = (a, b) => a.source === b.source && a.target === b.target && a.kind === b.kind && a.label === b.label && a.order === b.order;
const sameIds = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Routes every edge. Pass `options.cache` (an object kept between calls) to
 * route incrementally: only port groups that contain a changed edge or node, or
 * whose obstacle bands a moved node enters or leaves, are routed again, and the
 * result is identical to routing everything.
 */
export function computeSmartRoutedEdges(nodes, edges, options = {}) {
  const routingStyle = options.routingStyle || 'bundled';
  const selectedNodeId = options.selectedNodeId || null;
  const showThumbnails = options.showThumbnails !== false;

  const nodeMap = new Map();
  const dimMap = new Map();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
    dimMap.set(n.id, getNodeDimensions(n, showThumbnails));
  }
  const cache = options.cache;
  let index;
  // A cached index is brought up to date in place: a drag frame moves only the
  // dragged obstacles instead of re-indexing every card.
  const obstacleIndex = () => {
    if (index) return index;
    index = cache?.obstacleIndex?.update(nodeMap, dimMap) ? cache.obstacleIndex : createObstacleIndex(nodeMap, dimMap);
    if (cache) cache.obstacleIndex = index;
    return index;
  };
  const obstacles = options.spatialIndex === false ? null : (start, end) => obstacleIndex()(start, end);

  const settings = `${routingStyle}|${selectedNodeId}|${showThumbnails}`;
  const previous = cache && cache.settings === settings ? cache : null;
  const nodeStates = cache ? new Map() : null;
  // Nodes whose position, size or look differ from the cached pass; removed
  // nodes keep their old state so the routes they affected are found.
  const moved = [];
  const changed = new Set();
  if (cache) {
    for (const [id, node] of nodeMap) {
      const dim = dimMap.get(id);
      const style = routeStyle(node.style);
      nodeStates.set(id, { x: node.x, y: node.y, dim, color: node.color, style });
      const old = previous?.nodes.get(id);
      if (previous && !(old && old.x === node.x && old.y === node.y && old.color === node.color && old.style === style
        && old.dim.width === dim.width && old.dim.height === dim.height)) { changed.add(id); moved.push({ id, old, next: nodeStates.get(id) }); }
    }
    if (previous) for (const [id, old] of previous.nodes) if (!nodeMap.has(id)) { changed.add(id); moved.push({ id, old, next: null }); }
  }

  // Group outgoing edges by (source_node_id, sourceSide)
  const portGroups = new Map();
  const edgeStates = cache ? new Map() : null;
  const dirty = new Set();
  const shapes = connectionShapes(nodeMap, dimMap, edges);

  for (const edge of edges) {
    const source = nodeMap.get(edge.source_node_id);
    const target = nodeMap.get(edge.target_node_id);
    const known = previous?.edges.get(edge.id);
    if (!source || !target) { if (known) dirty.add(known.groupKey); continue; }
    const fields = cache ? edgeFields(edge) : null;
    const shape = shapes.get(edge.id);
    let desc;
    let groupKey;
    if (known && known.desc.shape === shape && sameEdgeFields(known.fields, fields) && !changed.has(source.id) && !changed.has(target.id)) {
      ({ desc, groupKey } = known);
    } else {
      const sDim = dimMap.get(source.id);
      const tDim = dimMap.get(target.id);
      const [sourceSide, targetSide] = SHAPE_SIDES[shape] || Object.values(selectOptimalPorts(source, target, sDim, tDim));

      const isHoriz = sourceSide === 'E' || sourceSide === 'W';
      const perpCoord = isHoriz ? target.y : target.x;
      const sourcePerp = isHoriz ? source.y : source.x;
      const axialDist = isHoriz
        ? Math.abs(target.x - source.x) - (sDim.width + tDim.width) * 0.5
        : Math.abs(target.y - source.y) - (sDim.height + tDim.height) * 0.5;

      desc = {
        edge,
        shape,
        source,
        target,
        sDim,
        tDim,
        sourceSide,
        targetSide,
        isHoriz,
        perpCoord,
        sourcePerp,
        axialDist: Math.max(24, axialDist)
      };
      groupKey = JSON.stringify(isHierarchy(edge) ? ['hierarchy', source.id, OWN_LINES.has(shape) ? shape.replace(/^rib.*/, 'rib') : sourceSide] : ['cross_link', edge.id]);
      if (previous) { dirty.add(groupKey); if (known) dirty.add(known.groupKey); }
    }
    if (cache) edgeStates.set(edge.id, { fields, desc, groupKey });
    if (!portGroups.has(groupKey)) {
      portGroups.set(groupKey, []);
    }
    portGroups.get(groupKey).push(desc);
  }
  if (previous) for (const [id, known] of previous.edges) if (!edgeStates.has(id)) dirty.add(known.groupKey);

  // A group whose edges are all unchanged can still need routing again when a
  // moved node (in its old or new place) reaches any of its obstacle queries.
  const movedIndex = movedPointIndex(moved);
  const reached = (cached) => cached.queries.some((query) => movedIndex.reaches(query));

  const context = { routingStyle, selectedNodeId, nodeMap, dimMap, obstacles };
  const groupResults = cache ? new Map() : null;
  const edgePaths = [];
  const trunks = [];
  const junctions = [];
  for (const [groupKey, group] of portGroups.entries()) {
    const members = cache ? group.map((item) => item.edge.id) : null;
    const cached = previous?.groups.get(groupKey);
    let result = cached && !dirty.has(groupKey) && sameIds(cached.members, members) && !reached(cached) ? cached : null;
    if (!result) {
      const routed = routeGroup(groupKey, group, context);
      const metadata = new Map(group.map((item) => [item.edge.id, item.edge]));
      result = { members, queries: routed.queries.map(({ p1, p2, sourceId, targetId }) => ({ p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y }, sourceId, targetId })),
        edgePaths: routed.edgePaths.map((edge) => ({ ...edge, kind: metadata.get(edge.id).kind,
          handlePoint: isHierarchy(metadata.get(edge.id)) ? edgeHandlePoint(edge.path) : undefined,
          label: metadata.get(edge.id).label || '', bounds: pathBounds(edge.fullHitPath || edge.path) })),
        trunks: routed.trunks.map((trunk) => ({ ...trunk, bounds: pathBounds(trunk.path) })), junctions: routed.junctions };
    }
    if (groupResults) groupResults.set(groupKey, result);
    edgePaths.push(...result.edgePaths);
    trunks.push(...result.trunks);
    junctions.push(...result.junctions);
  }
  if (cache) Object.assign(cache, { settings, nodes: nodeStates, edges: edgeStates, groups: groupResults });
  return { edgePaths, trunks, junctions };
}

/**
 * Smart Auto-Layout / Reorganize Algorithm. `spacing` overrides LAYOUT_SPACING
 * in the structured layouts (see treeLayouts.mjs).
 */
export function computeAutoLayout(nodes, edges, mode = 'bilateral', showThumbnails = true, spacing = {}) {
  if (!nodes || nodes.length === 0) return [];

  const root = nodes.find((n) => n.is_root) || nodes[0];
  const dimensions = nodes.map((node) => getNodeDimensions(node, showThumbnails));
  const maxWidth = Math.max(...dimensions.map((dim) => dim.width));
  const maxHeight = Math.max(...dimensions.map((dim) => dim.height));
  const adj = new Map();

  for (const n of nodes) {
    adj.set(n.id, []);
  }
  for (const e of edges.filter(isHierarchy).sort(compareSiblings)) {
    if (adj.has(e.source_node_id) && adj.has(e.target_node_id)) {
      adj.get(e.source_node_id).push(e.target_node_id);
    }
  }

  const visited = new Set([root.id]);
  const childrenMap = new Map();
  const otherRoots = forestRoots(nodes, edges, root.id).filter((node) => node.id !== root.id);
  const queue = [root.id, ...otherRoots.map((node) => node.id)];
  for (const node of otherRoots) visited.add(node.id);

  while (queue.length > 0) {
    const curr = queue.shift();
    const kids = [];
    for (const next of adj.get(curr) || []) {
      if (!visited.has(next)) {
        visited.add(next);
        kids.push(next);
        queue.push(next);
      }
    }
    childrenMap.set(curr, kids);
  }

  const withRoom = (arranged) => makeRoomForGroups(arranged, edges, root.id, (node) => getNodeDimensions(node, showThumbnails));
  if (TREE_LAYOUTS.includes(mode)) {
    const rootIds = [root.id, ...otherRoots.map((node) => node.id), ...nodes.filter((node) => !visited.has(node.id)).map((node) => node.id)];
    const size = new Map(nodes.map((node, index) => [node.id, dimensions[index]]));
    const arrange = (room) => {
      const positions = treePositions(mode, { rootIds, children: childrenMap, size, spacing, room });
      return nodes.map((node) => ({ ...node, ...positions.get(node.id) }));
    };
    return mode === 'logic' ? withRoom(arrange()) : arrangeAroundGroups(mode, arrange, { edges, rootIds, children: childrenMap, size });
  }

  // Additional tree roots get space in the overview without acquiring a parent.
  const rootKids = [...(childrenMap.get(root.id) || []), ...otherRoots.map((node) => node.id)];
  for (const n of nodes) {
    if (!visited.has(n.id)) {
      visited.add(n.id);
      rootKids.push(n.id);
      childrenMap.set(n.id, []);
    }
  }
  childrenMap.set(root.id, rootKids);

  const leafWeight = new Map();
  function calcWeight(id) {
    const kids = childrenMap.get(id) || [];
    if (kids.length === 0) {
      leafWeight.set(id, 1);
      return 1;
    }
    let sum = 0;
    for (const k of kids) sum += calcWeight(k);
    leafWeight.set(id, sum);
    return sum;
  }
  calcWeight(root.id);

  const positions = new Map();
  positions.set(root.id, { x: 0, y: 0 });

  if (mode === 'radial') {
    const sizes = new Map(nodes.map((node, index) => [node.id, dimensions[index]]));
    for (const [id, position] of radialPositions(root.id, childrenMap, sizes)) positions.set(id, position);
  } else {
    const east = new Set();
    let eastLoad = 0;
    let westLoad = 0;

    for (const kids of siblingsTogether(rootKids, nodes)) {
      const w = kids.reduce((sum, k) => sum + (leafWeight.get(k) || 1), 0);
      if (eastLoad <= westLoad * 1.15) {
        for (const k of kids) east.add(k);
        eastLoad += w;
      } else westLoad += w;
    }
    const eastKids = rootKids.filter((k) => east.has(k));
    const westKids = rootKids.filter((k) => !east.has(k));

    const V_GAP = Math.max(96, maxHeight + 40);
    const H_GAP = Math.max(330, maxWidth + 90);

    function layoutWing(nodeIds, dirSign, depth, yCenter) {
      if (nodeIds.length === 0) return;
      const totalUnits = nodeIds.reduce((acc, k) => acc + (leafWeight.get(k) || 1), 0);
      const totalSpan = totalUnits * V_GAP;
      let cursorY = yCenter - totalSpan * 0.5;

      for (const k of nodeIds) {
        const units = leafWeight.get(k) || 1;
        const bandHeight = units * V_GAP;
        const nodeY = cursorY + bandHeight * 0.5;
        const nodeX = dirSign * depth * H_GAP;

        positions.set(k, { x: Math.round(nodeX), y: Math.round(nodeY) });
        const subKids = childrenMap.get(k) || [];
        if (subKids.length > 0) {
          layoutWing(subKids, dirSign, depth + 1, nodeY);
        }
        cursorY += bandHeight;
      }
    }

    layoutWing(eastKids, 1, 1, 0);
    layoutWing(westKids, -1, 1, 0);
  }

  const arranged = nodes.map((n) => {
    const pos = positions.get(n.id) || { x: n.x, y: n.y };
    return { ...n, x: pos.x, y: pos.y };
  });
  return mode === 'radial' ? arranged : withRoom(arranged);
}

/**
 * Smart placement helper when quickly adding a child or sibling node
 */
export function findSmartChildPosition(parentNode, nodes, edges, showThumbnails = true) {
  const { position, side, left } = layoutChildPosition(parentNode, nodes, edges, (node) => getNodeDimensions(node, showThumbnails));
  if (position) return position;

  const existingChildren = edges
    .filter((e) => isHierarchy(e) && e.source_node_id === parentNode.id)
    .map((e) => nodes.find((n) => n.id === e.target_node_id))
    .filter(Boolean);

  let dir = 1;
  if (side) {
    dir = side;
  } else if (!parentNode.is_root && parentNode.x < -40) {
    dir = -1;
  } else if (parentNode.is_root && existingChildren.length > 0) {
    const eastCount = existingChildren.filter((c) => c.x >= parentNode.x).length;
    const westCount = existingChildren.length - eastCount;
    dir = eastCount <= westCount + 2 ? 1 : -1;
  }

  const sameSideKids = existingChildren.filter((c) =>
    dir > 0 ? c.x >= parentNode.x : c.x < parentNode.x
  );

  const targetX = Math.round(left === undefined ? parentNode.x + dir * 320 : left + 142 / 2);

  if (sameSideKids.length === 0) {
    return { x: targetX, y: Math.round(parentNode.y) };
  }

  const sortedY = sameSideKids.map((c) => c.y).sort((a, b) => a - b);
  const gap = Math.max(92, ...sameSideKids.map((node) => getNodeDimensions(node, showThumbnails).height + 40));
  const candidateY = sortedY[sortedY.length - 1] + gap;

  const groups = groupsWithout(parentNode.id, nodes, edges, (node) => getNodeDimensions(node, showThumbnails));
  let finalY = candidateY;
  while (
    groups.some((area) => area.minX < targetX + 77 && area.maxX > targetX - 77 && area.minY < finalY + 33 && area.maxY > finalY - 33) ||
    nodes.some(
      (n) => Math.abs(n.x - targetX) < (getNodeDimensions(n, showThumbnails).width + 142) / 2 + 12 &&
        Math.abs(n.y - finalY) < (getNodeDimensions(n, showThumbnails).height + 42) / 2 + 20
    )
  ) {
    finalY += 84;
  }

  return { x: targetX, y: Math.round(finalY) };
}
