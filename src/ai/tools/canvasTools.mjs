import { NODE_COLORS } from '../../../shared/formatting.mjs';
import { GROUP_KINDS, ideaGroups, MAX_GROUP_LABEL_LENGTH, MAX_GROUP_MEMBERS } from '../../../shared/ideaGroups.mjs';
import { branchVisibility } from '../../utils/branchVisibility.mjs';
import { getNodeDimensions } from '../../utils/edgeRouter.js';
import { changeGroup, changeMembers, findGroup, newGroup, removeGroup } from '../../utils/groupEdits.mjs';
import { groupGeometry } from '../../utils/groupGeometry.mjs';
import { LAYOUT_MODES } from '../../utils/layoutModes.mjs';
import { clientId } from '../../utils/randomId.mjs';
import { sliceText } from '../../utils/sliceText.mjs';
import { nodeBounds } from '../../utils/viewport.mjs';
import { ALIGNMENTS } from '../changeSet.mjs';
import { ToolError } from '../toolRegistry.mjs';
import { page, paging, requireNode } from './readTools.mjs';
import { stage, staged } from './writeTools.mjs';

// The map as a picture: where ideas are, arranging them, and what the person
// sees of it. Arranging is staged like every other change. set_view acts at
// once, since it changes nothing in the project. The context adds
// { canvas, setView } for the open project: what the map shows, and a way to
// change that.
const LISTED = 20;
const FAR = 1_000_000;

const id = { type: 'string', minLength: 1, maxLength: 200 };
const flag = { type: 'boolean' };
const coordinate = { type: 'integer', minimum: -FAR, maximum: FAR };
const choice = (values) => ({ type: 'string', enum: values });
const list = (items, maxItems) => ({ type: 'array', minItems: 1, maxItems, items });
const object = (properties, required) => ({ type: 'object', properties, ...(required && { required }) });
const unique = (ids) => [...new Set(ids)];

const box = ({ minX, minY, maxX, maxY }) => ({ left: Math.round(minX), top: Math.round(minY), right: Math.round(maxX), bottom: Math.round(maxY) });
const union = (all, bounds) => all ? { minX: Math.min(all.minX, bounds.minX), minY: Math.min(all.minY, bounds.minY),
  maxX: Math.max(all.maxX, bounds.maxX), maxY: Math.max(all.maxY, bounds.maxY) } : bounds;

// Pairs of cards that cover each other, from left to right.
export function overlappingPairs(cards) {
  const pairs = [];
  let open = [];
  for (const card of [...cards].sort((a, b) => a.bounds.minX - b.bounds.minX)) {
    open = open.filter(({ bounds }) => bounds.maxX > card.bounds.minX + 1);
    for (const other of open) if (other.bounds.maxY > card.bounds.minY + 1 && other.bounds.minY < card.bounds.maxY - 1) pairs.push([other.node, card.node]);
    open.push(card);
  }
  return pairs;
}

// The cards on the map as staged, without those in collapsed branches.
function shownCards({ changes, canvas }) {
  const { nodes, edges } = changes.graph;
  const { visibleIds } = branchVisibility(nodes, edges, new Set(canvas?.collapsedIds));
  const size = (node) => getNodeDimensions(node, changes.state.showThumbnails);
  const cards = nodes.map((node) => ({ node, bounds: nodeBounds(node, size(node)) }));
  return { cards, shown: cards.filter(({ node }) => visibleIds.has(node.id)), visibleIds, size };
}

const named = (pairs) => pairs.length ? { count: pairs.length,
  first: pairs.slice(0, LISTED).map((pair) => pair.map((node) => ({ id: node.id, label: sliceText(node.label, 0, 60) }))) } : undefined;

const getLayout = {
  name: 'canvas.get_layout',
  description: 'Where ideas are on the map: x and y of each card\'s center, its size and its style, which cards overlap, boundaries and summaries, and what is on screen. '
    + 'x grows to the right and y grows down. Covers the map, the branch of rootId, the ideas in ids, or an area. Ideas in collapsed branches are left out unless hidden is true.',
  inputSchema: object({ rootId: id, ids: list(id, 200), area: object({ left: coordinate, top: coordinate, right: coordinate, bottom: coordinate }, ['left', 'top', 'right', 'bottom']),
    hidden: flag, ...paging(300) }),
  execute({ rootId, ids, area, hidden = false, limit = 150, cursor }, context) {
    const { model, canvas, changes } = context;
    for (const nodeId of [rootId, ...(ids || [])]) if (nodeId) requireNode(model, nodeId);
    const { cards, shown, visibleIds, size } = shownCards(context);
    const wanted = ids ? new Set(ids) : rootId ? new Set(model.subtree(rootId)) : null;
    const chosen = (hidden || ids ? cards : shown).filter(({ node, bounds }) => (!wanted || wanted.has(node.id))
      && (!area || (bounds.maxX >= area.left && bounds.minX <= area.right && bounds.maxY >= area.top && bounds.minY <= area.bottom)));
    const byId = new Map(chosen.map((card) => [card.node.id, card]));
    const bounds = chosen.reduce((all, card) => union(all, card.bounds), null);
    const { nodes, edges } = changes.graph;
    const groups = groupGeometry(nodes.filter((node) => visibleIds.has(node.id)), edges, size, nodes)
      .filter(({ memberIds }) => [...memberIds].some((member) => byId.has(member)));
    const { items, ...rest } = page(model.order.filter((nodeId) => byId.has(nodeId)), { cursor, limit }, (nodeId) => {
      const { node } = byId.get(nodeId);
      const { width, height } = size(node);
      return { id: nodeId, label: sliceText(node.label, 0, 80), parentId: model.parentId(nodeId) ?? undefined, x: Math.round(node.x), y: Math.round(node.y),
        width: Math.round(width), height: Math.round(height), style: Object.keys(node.style || {}).length ? node.style : undefined,
        hidden: visibleIds.has(nodeId) ? undefined : true };
    });
    return {
      bounds: bounds ? box(bounds) : undefined, overlaps: named(overlappingPairs(chosen)), hiddenIdeas: cards.length - shown.length || undefined,
      groups: groups.length ? groups.slice(0, LISTED).map(({ group, bounds: around }) => ({ groupId: group.id, kind: group.kind, label: group.label || undefined,
        color: group.color, memberIds: group.node_ids.slice(0, LISTED), members: group.node_ids.length, ...box(around) })) : undefined,
      groupCount: groups.length || undefined,
      view: canvas && { onScreen: canvas.area ? box(canvas.area) : undefined, zoom: canvas.zoom, lines: canvas.lines, images: canvas.images, starredOnly: canvas.starredOnly || undefined,
        collapsed: canvas.collapsedIds.length ? canvas.collapsedIds.slice(0, LISTED) : undefined },
      items, ...rest,
    };
  },
};

// What an arrangement led to, so a poor one can be corrected before replying.
function arranged(context, operation) {
  const before = new Map(context.changes.graph.nodes.map(({ id: nodeId, x, y }) => [nodeId, `${x},${y}`]));
  stage(context.changes, [operation]);
  const { shown } = shownCards(context);
  const bounds = shown.reduce((all, card) => union(all, card.bounds), null);
  return staged(context.changes, { moved: context.changes.graph.nodes.filter(({ id: nodeId, x, y }) => before.get(nodeId) !== `${x},${y}`).length,
    mapBounds: bounds ? box(bounds) : undefined, overlaps: named(overlappingPairs(shown)) });
}

const arrange = {
  name: 'canvas.arrange',
  description: `Arranges ideas automatically, with the same layouts the user has: ${LAYOUT_MODES.map(({ id: mode, label }) => `${mode} (${label})`).join(', ')}. `
    + 'Arranges the map, or only the branches of ids, whose top ideas stay in place. Prefer this to placing many ideas one by one. '
    + 'Collapsed branches keep their inner arrangement unless hidden is true.',
  inputSchema: object({ layout: choice(LAYOUT_MODES.map((mode) => mode.id)), ids: list(id, 100), hidden: flag }, ['layout']),
  execute({ layout, ids, hidden = false }, context) {
    ids?.forEach((nodeId) => requireNode(context.model, nodeId));
    if (ids && !ids.some((nodeId) => context.model.childCount(nodeId))) throw new ToolError('INVALID_ARGUMENTS', 'These ideas have nothing under them to arrange. Use canvas.align or canvas.place.');
    return arranged(context, { type: 'arrange', layout, ids: ids && unique(ids), collapsed: hidden ? [] : [...context.canvas?.collapsedIds ?? []] });
  },
};

const align = {
  name: 'canvas.align',
  description: 'Lines up the cards of ids by an edge or center (left, center, right, top, middle, bottom), or spaces them out evenly in their present order (horizontal, vertical; needs three). '
    + 'Ideas under them come along.',
  inputSchema: object({ ids: list(id, 200), how: choice(Object.keys(ALIGNMENTS)) }, ['ids', 'how']),
  execute({ ids, how }, context) {
    const chosen = unique(ids);
    chosen.forEach((nodeId) => requireNode(context.model, nodeId));
    const needs = ['horizontal', 'vertical'].includes(how) ? 3 : 2;
    if (chosen.length < needs) throw new ToolError('INVALID_ARGUMENTS', `${how} needs at least ${needs} ideas.`);
    return arranged(context, { type: 'align', ids: chosen, how });
  },
};

// The ideas of ids next to each other in that order, each with room for its
// whole branch. The row starts where the ideas are now, or beside the rest of
// the map when it would cover something there.
function lineUp(context, ids, direction, gap) {
  const { model, changes } = context;
  const { shown, size } = shownCards(context);
  const branches = ids.map((nodeId) => {
    const node = changes.state.nodes.get(nodeId);
    const inside = new Set(model.subtree(nodeId));
    return { node, inside, bounds: shown.filter((card) => inside.has(card.node.id)).reduce((all, card) => union(all, card.bounds), nodeBounds(node, size(node))) };
  });
  const members = new Set(branches.flatMap(({ inside }) => [...inside]));
  const others = shown.filter(({ node }) => !members.has(node.id));
  const row = direction === 'row';
  const [along, start, end, across, low, high] = row ? ['x', 'minX', 'maxX', 'y', 'minY', 'maxY'] : ['y', 'minY', 'maxY', 'x', 'minX', 'maxX'];
  let edge = Math.min(...branches.map(({ bounds }) => bounds[start]));
  const line = branches[0].node[across];
  const placed = branches.map(({ node, bounds }) => {
    const shift = { [along]: edge - bounds[start], [across]: line - node[across] };
    edge += bounds[end] - bounds[start] + gap;
    return { id: node.id, x: node.x + shift.x, y: node.y + shift.y,
      bounds: { minX: bounds.minX + shift.x, maxX: bounds.maxX + shift.x, minY: bounds.minY + shift.y, maxY: bounds.maxY + shift.y } };
  });
  const area = placed.reduce((all, { bounds }) => union(all, bounds), null);
  const covers = others.some(({ bounds }) => bounds.maxX > area.minX && bounds.minX < area.maxX && bounds.maxY > area.minY && bounds.minY < area.maxY);
  const aside = covers ? Math.max(...others.map(({ bounds }) => bounds[high])) + gap - area[low] : 0;
  return placed.map(({ id: nodeId, x, y }) => ({ id: nodeId, x: Math.round(row ? x : x + aside), y: Math.round(row ? y + aside : y) }));
}

const lineUpIdeas = {
  name: 'canvas.line_up',
  description: 'Puts ideas side by side in a row, or one above the other in a column, exactly in the order of ids: left to right, or top to bottom. '
    + 'Each brings what is under it and gets room for it, so nothing is covered. When there is no room, the row goes below the rest of the map and the column to its right.',
  inputSchema: object({ ids: { ...list(id, 100), minItems: 2 }, direction: choice(['row', 'column']), gap: { type: 'integer', minimum: 0, maximum: 5000 } }, ['ids', 'direction']),
  execute({ ids, direction, gap = 60 }, context) {
    const chosen = unique(ids);
    chosen.forEach((nodeId) => requireNode(context.model, nodeId));
    if (chosen.length < 2) throw new ToolError('INVALID_ARGUMENTS', 'Give at least two different ideas.');
    const above = chosen.find((nodeId) => context.model.subtree(nodeId).some((inside) => inside !== nodeId && chosen.includes(inside)));
    if (above) throw new ToolError('INVALID_ARGUMENTS', `One of these ideas is under ${JSON.stringify(context.model.byId.get(above).label)}, which is also in ids. Leave one of them out.`);
    const result = arranged(context, { type: 'place', items: lineUp(context, chosen, direction, gap), alone: false });
    return { [direction === 'row' ? 'leftToRight' : 'topToBottom']: chosen.map((nodeId) => sliceText(context.model.byId.get(nodeId).label, 0, 60)), ...result,
      next: 'If this is not the order the user named, call again with ids in that order.' };
  },
};

const place = {
  name: 'canvas.place',
  description: 'Puts ideas at exact places on the map, in the given order. For each: x and y of its center, or dx and dy to shift it, or beside another idea on a side with a gap (default 60). '
    + 'Ideas under it come along unless alone is true. This moves cards only; nodes.move changes what an idea is under.',
  inputSchema: object({ items: list(object({ id, x: coordinate, y: coordinate, dx: coordinate, dy: coordinate, beside: id, side: choice(['left', 'right', 'above', 'below']),
    gap: { type: 'integer', minimum: 0, maximum: 5000 } }, ['id']), 200), alone: flag }, ['items']),
  execute({ items, alone = false }, context) {
    const checked = items.map((item, index) => {
      requireNode(context.model, item.id);
      const at = item.x !== undefined || item.y !== undefined;
      const by = item.dx !== undefined || item.dy !== undefined;
      const beside = item.beside !== undefined;
      if (Number(at) + Number(by) + Number(beside) !== 1) throw new ToolError('INVALID_ARGUMENTS', `items[${index}] needs either x and y, dx and dy, or beside.`);
      if (!beside) return item;
      requireNode(context.model, item.beside);
      if (item.beside === item.id) throw new ToolError('INVALID_ARGUMENTS', `items[${index}] cannot go beside itself.`);
      return { gap: 60, side: 'right', ...item };
    });
    return arranged(context, { type: 'place', items: checked, alone });
  },
};

// Group edits as operations on the ideas that store them.
function stageGroups(context, { changes: patches, problem }) {
  if (problem) throw new ToolError('INVALID_ARGUMENTS', problem);
  const { changes, model } = context;
  try { for (const groups of patches.values()) ideaGroups(groups); }
  catch (error) { throw new ToolError('INVALID_ARGUMENTS', error.message); }
  stage(changes, [...patches].map(([owner, groups]) => ({ type: 'update', id: owner, patch: { groups }, base: { groups: model.byId.get(owner).groups ?? null } })));
}
const groupFields = { label: { type: 'string', maxLength: MAX_GROUP_LABEL_LENGTH }, color: choice(NODE_COLORS.map((item) => item.id)) };
const kind = choice(GROUP_KINDS.map((item) => item.id));

const createGroup = {
  name: 'groups.create',
  description: 'Draws a labeled boundary around ideas, or sums them up with a summary bracket beside them. Each idea in ids stands for its whole branch.',
  inputSchema: object({ kind, ids: list(id, MAX_GROUP_MEMBERS), ...groupFields }, ['kind', 'ids']),
  execute({ kind: groupKind, ids, label = '', color = 'default' }, context) {
    ids.forEach((nodeId) => requireNode(context.model, nodeId));
    const { nodes, edges } = context.changes.graph;
    const group = { id: clientId('group'), kind: groupKind, label: label.replace(/\s+/g, ' ').trim(), color };
    stageGroups(context, newGroup(nodes, edges, unique(ids), group));
    return staged(context.changes, { groupId: group.id });
  },
};

const updateGroup = {
  name: 'groups.update',
  description: 'Changes a boundary or summary: its label, color or kind, the ideas in it (addIds, removeIds), or removes it with remove true, which keeps its ideas. canvas.get_layout lists each groupId.',
  inputSchema: object({ groupId: id, kind, ...groupFields, addIds: list(id, 200), removeIds: list(id, 200), remove: flag }, ['groupId']),
  execute({ groupId, addIds = [], removeIds = [], remove = false, ...patch }, context) {
    const { edges } = context.changes.graph;
    if (!findGroup(context.model.nodes, groupId)) throw new ToolError('NOT_FOUND', 'No boundary or summary has this groupId.');
    addIds.forEach((nodeId) => requireNode(context.model, nodeId));
    const members = addIds.length || removeIds.length;
    if (remove ? members || Object.keys(patch).length : !members && !Object.keys(patch).length) {
      throw new ToolError('INVALID_ARGUMENTS', 'Say what to change, or give only remove true.');
    }
    if (remove) stageGroups(context, removeGroup(context.model.nodes, groupId));
    if (Object.keys(patch).length) stageGroups(context, changeGroup(context.model.nodes, groupId, { ...patch, ...(patch.label !== undefined && { label: patch.label.replace(/\s+/g, ' ').trim() }) }));
    if (members) stageGroups(context, changeMembers(context.model.nodes, edges, groupId, { add: addIds, remove: removeIds }));
    return staged(context.changes, {});
  },
};

export const LINE_ROUTINGS = ['bundled', 'metro', 'organic'];

const setView = {
  name: 'canvas.set_view',
  description: 'Changes at once what the user sees, without changing the project: opens the map if needed, selects ideas, brings them (show "selection") or the whole map (show "all") into view, '
    + 'expands or collapses branches, sets how lines are drawn, or shows images or only starred ideas. Use it only when the user asks to see, find or select something. Ideas added in this request cannot be shown yet.',
  inputSchema: object({ selectIds: list(id, 500), show: choice(['selection', 'all']), expandIds: list(id, 200), collapseIds: list(id, 200), expandAll: flag,
    lines: choice(LINE_ROUTINGS), images: flag, starredOnly: flag }),
  execute(args, { model, changes, setView: apply }) {
    if (!Object.keys(args).length) throw new ToolError('INVALID_ARGUMENTS', 'Say what to change in the view.');
    if (!apply) throw new ToolError('UNAVAILABLE', 'Only the open project can be shown. The user can open the other one from Projects.');
    for (const nodeId of [args.selectIds, args.expandIds, args.collapseIds].flatMap((ids) => ids || [])) {
      requireNode(model, nodeId);
      if (changes.state.created.has(nodeId)) throw new ToolError('INVALID_ARGUMENTS', 'New ideas can be shown only after the user approves them.');
    }
    if (args.show === 'selection' && !args.selectIds) throw new ToolError('INVALID_ARGUMENTS', 'show "selection" needs selectIds.');
    apply(args);
    return { done: true };
  },
};

export const canvasTools = [getLayout, arrange, align, lineUpIdeas, place, createGroup, updateGroup, setView];
