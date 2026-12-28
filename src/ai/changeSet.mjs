import { branchIds, childIndex, childrenEdges, compactSiblingOrders, descendants, insertHierarchyEdge, isHierarchy } from '../../shared/hierarchy.mjs';
import { ideaDefaults, MAX_IDEA_DESCRIPTION_LENGTH } from '../../shared/ideaFields.mjs';
import { applyChanges as spliceText, occurrences } from '../utils/noteAI.mjs';
import { computeAutoLayout, getNodeDimensions } from '../utils/edgeRouter.js';
import { layoutCurrentView } from '../utils/visibleLayout.mjs';
import { arrangeIdeas } from '../utils/arrangeIdeas.mjs';
import { branchVisibility } from '../utils/branchVisibility.mjs';
import { LAYOUT_MODES } from '../utils/layoutModes.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { placeIdeas } from './placement.mjs';
import { ToolError } from './toolRegistry.mjs';

// Changes that wait for approval. AI tools record operations, which run on a
// working copy so the model can read what it planned. Approving runs the same
// operations on the project as it is by then, so edits made in the meantime
// stay, or the approval is refused. The outcome is compiled to one set of
// changes for the server and, for undo, to its exact inverse.
const fail = (message) => { throw new ToolError('CONFLICT', message); };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const quote = (text) => { const line = text.replace(/\s+/g, ' ').trim(); return `“${line.length > 60 ? `${line.slice(0, 60)}…` : line}”`; };
const parentEdge = (edges, id) => edges.find((edge) => isHierarchy(edge) && edge.target_node_id === id);

// The text after an edit. Each passage must be in the text exactly once.
export function editText(text, { edits = [], prepend, append, replace, base }) {
  if (replace !== undefined) {
    if (text !== base) fail('The note changed since it was read.');
    return replace;
  }
  const changes = edits.map(({ find, replace: insert }) => {
    const found = occurrences(text, find);
    if (!found.length) fail(`The text ${quote(find)} is not in the note.`);
    if (found.length > 1) fail(`The text ${quote(find)} is in the note ${found.length} times. More of the text around it would tell them apart.`);
    return { ...found[0], insert };
  }).sort((a, b) => a.from - b.from);
  if (changes.some((change, index) => index && change.from < changes[index - 1].to)) fail('Two edits change the same passage.');
  let result = spliceText(text, changes);
  if (prepend) result = result ? `${prepend.trimEnd()}\n\n${result}` : prepend;
  if (append) result = result.trim() ? `${result.trimEnd()}\n\n${append}` : append;
  return result;
}

// showThumbnails is whether cards show their images, which changes their size.
export function startState({ map, nodes, edges, showThumbnails = true }) {
  return { map, nodes: new Map(nodes.map((node) => [node.id, node])), edges, showThumbnails,
    created: new Set(), updated: new Set(), touched: new Set(), unplaced: new Set() };
}

function setPositions(state, positions) {
  for (const [id, { x, y }] of positions) {
    const node = state.nodes.get(id);
    const [nextX, nextY] = [Math.round(x), Math.round(y)];
    if (node.x !== nextX || node.y !== nextY) state.nodes.set(id, { ...node, x: nextX, y: nextY });
  }
}

// New ideas get a place when something first needs to know where they are.
function placeNew(state) {
  if (!state.unplaced.size) return;
  setPositions(state, Object.entries(placeIdeas([...state.nodes.values()], state.edges, state.unplaced, state.showThumbnails)));
  state.unplaced = new Set();
}

// The state with a place on the map for every idea.
export function settled(state) {
  if (!state.unplaced.size) return state;
  const next = { ...state, nodes: new Map(state.nodes) };
  placeNew(next);
  return next;
}

const sizeIn = (state) => (node) => getNodeDimensions(node, state.showThumbnails);
const mapIdeas = (state, ids) => ids.map((id) => state.nodes.get(id) || fail('An idea to arrange is no longer in the project.'));

// Where an item of a place operation puts its idea.
function placeOf(state, node, { x, y, dx = 0, dy = 0, beside, side, gap }) {
  if (beside === undefined) return { x: (x ?? node.x) + dx, y: (y ?? node.y) + dy };
  const [other] = mapIdeas(state, [beside]);
  const size = sizeIn(state);
  const across = (size(node).width + size(other).width) / 2 + gap;
  const down = (size(node).height + size(other).height) / 2 + gap;
  return { left: { x: other.x - across, y: other.y }, right: { x: other.x + across, y: other.y },
    above: { x: other.x, y: other.y - down }, below: { x: other.x, y: other.y + down } }[side];
}

const run = {
  create(state, { id, edgeId, parentId, index, fields, at }) {
    if (state.nodes.has(id)) fail('This proposal is already in the project.');
    const parent = state.nodes.get(parentId) || fail('The idea to add under is no longer in the project.');
    const node = { ...ideaDefaults(), id, map_id: state.map.id, is_root: 0, is_starred: 0, detail_view_mode: 'markdown', created_at: at, updated_at: at,
      ...fields, color: fields.color ?? (parent.is_root ? 'default' : parent.color || 'default') };
    state.nodes.set(id, node);
    state.edges = insertHierarchyEdge(state.edges, { id: edgeId, map_id: state.map.id, source_node_id: parentId, target_node_id: id,
      kind: 'hierarchy', label: '', created_at: at }, index);
    state.created.add(id);
    state.unplaced.add(id);
    state.touched.add(edgeId);
  },
  update(state, { id, patch, base }) {
    const node = state.nodes.get(id) || fail('An idea to change is no longer in the project.');
    if (Object.keys(patch).some((field) => !same(node[field], base[field]))) fail(`${quote(node.label)} changed in the meantime.`);
    state.nodes.set(id, { ...node, ...patch });
    state.updated.add(id);
  },
  edit(state, { id, ...edit }) {
    const node = state.nodes.get(id) || fail('A note to edit is no longer in the project.');
    let description;
    try { description = editText(node.description || '', edit); }
    catch (error) { throw new ToolError(error.code, `${quote(node.label)}: ${error.message}`); }
    if (description.length > MAX_IDEA_DESCRIPTION_LENGTH) fail(`${quote(node.label)} would be longer than a note can be.`);
    state.nodes.set(id, { ...node, description });
    state.updated.add(id);
  },
  move(state, { id, edgeId, parentId, index, at }) {
    const node = state.nodes.get(id) || fail('An idea to move is no longer in the project.');
    if (id === state.map.root_node_id) fail('The root of the project cannot be moved.');
    if (!state.nodes.has(parentId)) fail('The idea to move under is no longer in the project.');
    if (descendants(state.edges, id).includes(parentId)) fail(`${quote(node.label)} cannot move into itself or an idea under it.`);
    const before = parentEdge(state.edges, id);
    const edge = { ...(before || { id: edgeId, map_id: state.map.id, target_node_id: id, kind: 'hierarchy', label: '', created_at: at }), source_node_id: parentId };
    const rest = before ? compactSiblingOrders(state.edges.filter((item) => item !== before)) : state.edges;
    state.edges = insertHierarchyEdge(rest, edge, index);
    state.touched.add(edge.id);
  },
  link(state, { id, sourceId, targetId, label, at }) {
    if (!state.nodes.has(sourceId) || !state.nodes.has(targetId)) fail('An idea to link is no longer in the project.');
    if (state.edges.some((edge) => (edge.source_node_id === sourceId && edge.target_node_id === targetId)
      || (edge.source_node_id === targetId && edge.target_node_id === sourceId))) {
      fail(`${quote(state.nodes.get(sourceId).label)} and ${quote(state.nodes.get(targetId).label)} are already connected.`);
    }
    state.edges = [...state.edges, { id, map_id: state.map.id, source_node_id: sourceId, target_node_id: targetId, kind: 'cross_link', sort_order: null, label, created_at: at }];
    state.touched.add(id);
  },
  relabel(state, { id, label, base }) {
    const link = crossLink(state, id);
    if ((link.label || '') !== base) fail('A link to rename changed in the meantime.');
    state.edges = state.edges.map((edge) => edge === link ? { ...edge, label } : edge);
    state.touched.add(id);
  },
  unlink(state, { id }) {
    const link = crossLink(state, id);
    state.edges = state.edges.filter((edge) => edge !== link);
  },
  // Lays out the branches of ids, or the map: all of it, or what shows while
  // the branches in collapsed are closed. Hidden ideas follow the one above.
  arrange(state, { layout, ids, collapsed }) {
    placeNew(state);
    const nodes = [...state.nodes.values()];
    let arranged;
    if (ids) {
      mapIdeas(state, ids);
      arranged = topmostIdeas(state.edges, ids).reduce((rows, id) =>
        layoutCurrentView(rows, state.edges, new Set(descendants(state.edges, id)), layout, id, state.showThumbnails), nodes);
    } else if (collapsed?.length) {
      const { visibleIds } = branchVisibility(nodes, state.edges, new Set(collapsed));
      arranged = layoutCurrentView(nodes, state.edges, visibleIds, layout, null, state.showThumbnails);
    } else arranged = computeAutoLayout(nodes, state.edges, layout, state.showThumbnails);
    setPositions(state, arranged.map((node) => [node.id, node]));
  },
  align(state, { ids, how }) {
    placeNew(state);
    mapIdeas(state, ids);
    setPositions(state, arrangeIdeas([...state.nodes.values()], state.edges, ids, how, sizeIn(state)));
  },
  // One after the other, so an idea can go beside one placed before it. The
  // ideas under each come along, unless alone.
  place(state, { items, alone }) {
    placeNew(state);
    const children = childIndex(state.edges);
    for (const item of items) {
      const [node] = mapIdeas(state, [item.id]);
      const target = placeOf(state, node, item);
      const [dx, dy] = [target.x - node.x, target.y - node.y];
      const ids = alone ? [item.id] : branchIds(children, [item.id]).filter((id) => state.nodes.has(id));
      setPositions(state, ids.map((id) => [id, { x: state.nodes.get(id).x + dx, y: state.nodes.get(id).y + dy }]));
    }
  },
};

function crossLink(state, id) {
  return state.edges.find((edge) => edge.id === id && !isHierarchy(edge)) || fail('A link in these changes is no longer in the project.');
}

// Runs operations on a copy. A failure leaves the given state as it was.
export function applyOperations(state, operations) {
  const next = { ...state, nodes: new Map(state.nodes), created: new Set(state.created), updated: new Set(state.updated), touched: new Set(state.touched),
    unplaced: new Set(state.unplaced) };
  for (const operation of operations) run[operation.type](next, operation);
  return next;
}

const CONTENT = ['label', 'description', 'color', 'emphasis', 'icon', 'is_starred', 'task', 'style', 'groups', 'width', 'height'];
const edgeRecord = ({ id, source_node_id, target_node_id, kind, label, sort_order, created_at }) =>
  ({ id, source_node_id, target_node_id, kind, label: label || '', sort_order: sort_order ?? null, created_at });

// What the server must store to get from a graph to a state.
export function compileChanges(graph, state) {
  const before = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = new Map(state.edges.map((edge) => [edge.id, edge]));
  const updateNodes = [...state.updated].filter((id) => before.has(id)).flatMap((id) => {
    const node = state.nodes.get(id);
    const changed = CONTENT.filter((field) => !same(node[field], before.get(id)[field]));
    return changed.length ? [{ id, patch: Object.fromEntries(changed.map((field) => [field, node[field]])) }] : [];
  });
  const old = new Map(graph.edges.map((edge) => [edge.id, edge]));
  return {
    createNodes: [...state.created].map((id) => state.nodes.get(id)),
    updateNodes,
    deleteNodeIds: [],
    putEdges: [...state.touched].filter((id) => edges.has(id) && !(old.has(id) && same(edgeRecord(old.get(id)), edgeRecord(edges.get(id)))))
      .map((id) => edgeRecord(edges.get(id))),
    deleteEdgeIds: graph.edges.filter((edge) => !edges.has(edge.id)).map((edge) => edge.id),
  };
}

// The ideas already on the map that get another place. Positions are not
// content: they are saved like a drag, outside history and conflict checks.
export function compileMoves(graph, state) {
  const moved = graph.nodes.filter((node) => { const next = state.nodes.get(node.id); return next && (next.x !== node.x || next.y !== node.y); });
  const at = ({ id, x, y }) => ({ id, x, y });
  return { before: moved.map(at), after: moved.map((node) => at(state.nodes.get(node.id))) };
}

// An idea that is no longer as `changes` left it, if there is one.
export function changedSince(graph, changes) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const item = changes.updateNodes.find(({ id, patch }) => nodes.has(id) && Object.keys(patch).some((field) => !same(nodes.get(id)[field], patch[field])));
  return item && nodes.get(item.id);
}

export const isEmptyChange = (changes) => Object.values(changes).every((items) => !items.length);

// The changes that take a graph back to how it is, once `changes` are applied.
export function invertChanges(graph, changes) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const doomed = new Set(changes.deleteNodeIds);
  const affected = new Set([...changes.putEdges.map((edge) => edge.id), ...changes.deleteEdgeIds]);
  const existing = new Set(graph.edges.map((edge) => edge.id));
  const created = new Set(changes.createNodes.map((node) => node.id));
  return {
    createNodes: changes.deleteNodeIds.filter((id) => nodes.has(id)).map((id) => nodes.get(id)),
    updateNodes: changes.updateNodes.map(({ id, patch }) => ({ id,
      patch: Object.fromEntries(Object.keys(patch).map((field) => [field, nodes.get(id)[field] ?? ideaDefaults()[field] ?? null])) })),
    deleteNodeIds: [...created],
    putEdges: graph.edges.filter((edge) => affected.has(edge.id) || doomed.has(edge.source_node_id) || doomed.has(edge.target_node_id)).map(edgeRecord),
    // Connections of a deleted idea go with it.
    deleteEdgeIds: changes.putEdges.filter((edge) => !existing.has(edge.id) && !created.has(edge.source_node_id) && !created.has(edge.target_node_id)).map((edge) => edge.id),
  };
}

// A graph with the server's reply to a set of changes merged in. keep(node,
// current) decides what an idea looks like when this tab has edits of its own.
export function mergeSavedChanges(graph, changes, reply, keep = (node) => node) {
  const saved = new Map(reply.nodes.map((node) => [node.id, node]));
  const doomed = new Set(changes.deleteNodeIds);
  const nodes = graph.nodes.filter((node) => !doomed.has(node.id)).map((node) => {
    const next = saved.get(node.id);
    saved.delete(node.id);
    return next ? keep(next, node) : node;
  });
  const cut = new Set([...changes.deleteEdgeIds, ...reply.deletedEdgeIds]);
  const changed = new Map(reply.changedEdges.map((edge) => [edge.id, edge]));
  const edges = graph.edges.filter((edge) => !cut.has(edge.id) && !doomed.has(edge.source_node_id) && !doomed.has(edge.target_node_id)).map((edge) => {
    const next = changed.get(edge.id);
    changed.delete(edge.id);
    return next || edge;
  });
  return { nodes: [...nodes, ...[...saved.values()].map((node) => keep(node, null))], edges: compactSiblingOrders([...edges, ...changed.values()]) };
}

// What a proposal shows and what later messages remember about it.
export function describeChanges(graph, state, operations) {
  const before = new Map(graph.nodes.map((node) => [node.id, node]));
  const label = (id) => (state.nodes.get(id) || before.get(id))?.label ?? '';
  const parentOf = new Map(state.edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));

  const created = [];
  for (const parentId of new Set([...state.created].map((id) => parentOf.get(id)).filter((id) => !state.created.has(id)))) {
    const ideas = [];
    const visit = (id, depth) => {
      for (const edge of childrenEdges(state.edges, id)) {
        if (!state.created.has(edge.target_node_id)) continue;
        const { id: nodeId, label: name, description } = state.nodes.get(edge.target_node_id);
        ideas.push({ id: nodeId, depth, label: name, note: description });
        visit(nodeId, depth + 1);
      }
    };
    visit(parentId, 0);
    created.push({ parent: label(parentId), ideas });
  }

  const passages = new Map();
  for (const operation of operations) {
    if (operation.type !== 'edit' || state.created.has(operation.id)) continue;
    const { edits = [], prepend, append, replace, base } = operation;
    passages.set(operation.id, [...(passages.get(operation.id) || []), ...edits.map(({ find, replace: after }) => ({ before: find, after })),
      ...(prepend ? [{ place: 'Start of the note', after: prepend }] : []), ...(append ? [{ place: 'End of the note', after: append }] : []),
      ...(replace !== undefined ? [{ before: base, after: replace }] : [])]);
  }
  const { updateNodes, putEdges, deleteEdgeIds } = compileChanges(graph, state);
  const edited = updateNodes.map(({ id, patch }) => ({ id, label: before.get(id).label, passages: patch.description === undefined ? [] : passages.get(id) || [],
    fields: Object.keys(patch).filter((field) => !['description', 'groups'].includes(field)).map((field) => ({ field, before: before.get(id)[field] ?? null, after: patch[field] })) }))
    .filter(({ passages: texts, fields }) => texts.length || fields.length);

  const old = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const moved = putEdges.filter((edge) => isHierarchy(edge) && !state.created.has(edge.target_node_id)).map((edge) => ({
    id: edge.target_node_id, label: label(edge.target_node_id), from: old.has(edge.id) ? label(old.get(edge.id).source_node_id) : null, to: label(edge.source_node_id) }));
  const link = (change, edge) => ({ change, id: edge.id, from: label(edge.source_node_id), to: label(edge.target_node_id), label: edge.label || '' });
  const links = [...putEdges.filter((edge) => !isHierarchy(edge)).map((edge) => link(old.has(edge.id) ? 'renamed' : 'added', edge)),
    ...deleteEdgeIds.map((id) => link('removed', old.get(id)))];
  return { created, edited, moved, links, groups: describeGroups(graph.nodes, [...state.nodes.values()]), layout: describeLayout(graph, state, operations, label) };
}

// Boundaries and summaries, wherever they are stored before and after.
function describeGroups(before, after) {
  const groupsOf = (nodes) => new Map(nodes.flatMap((node) => node.groups || []).map((group) => [group.id, group]));
  const [old, now] = [groupsOf(before), groupsOf(after)];
  const shown = (change, { id, kind, label, node_ids: ids }) => ({ change, id, kind, label, count: ids.length });
  return [...[...now.values()].filter((group) => !same(group, old.get(group.id))).map((group) => shown(old.has(group.id) ? 'changed' : 'added', group)),
    ...[...old.values()].filter((group) => !now.has(group.id)).map((group) => shown('removed', group))];
}

export const ALIGNMENTS = { left: 'Align left edges', center: 'Align centers', right: 'Align right edges', top: 'Align top edges', middle: 'Align middles',
  bottom: 'Align bottom edges', horizontal: 'Space out horizontally', vertical: 'Space out vertically' };
const PICTURE_LIMIT = 2000;

// What arranging does, in words and as a picture of the map afterwards: a box
// [left, top, width, height, 1 if moved or 2 if new] for each idea.
function describeLayout(graph, state, operations, label) {
  const { after } = compileMoves(graph, state);
  const steps = operations.flatMap((operation) => {
    const names = (ids) => `${ids.slice(0, 3).map((id) => quote(label(id))).join(', ')}${ids.length > 3 ? ` and ${ids.length - 3} more` : ''}`;
    if (operation.type === 'arrange') return [`${LAYOUT_MODES.find(({ id }) => id === operation.layout).label}: ${operation.ids ? names(operation.ids) : 'the whole map'}`];
    if (operation.type === 'align') return [`${ALIGNMENTS[operation.how]}: ${names(operation.ids)}`];
    return operation.type === 'place' ? [`Place ${names(operation.items.map(({ id }) => id))}`] : [];
  });
  if (!steps.length) return null;
  const moved = new Set(after.map(({ id }) => id));
  const boxes = state.nodes.size > PICTURE_LIMIT ? [] : [...state.nodes.values()].map((node) => {
    const { width, height } = getNodeDimensions(node, state.showThumbnails);
    return [Math.round(node.x - width / 2), Math.round(node.y - height / 2), Math.round(width), Math.round(height), state.created.has(node.id) ? 2 : moved.has(node.id) ? 1 : 0];
  });
  return { steps, moved: moved.size, boxes };
}

// "Add 12 ideas, edit 3 ideas" for a proposal, and "Added 12 ideas, …" for the
// history version once it is done.
export function summarizeChanges({ created, edited, moved, links, groups = [], layout = null }, { done = false } = {}) {
  const added = created.reduce((sum, { ideas }) => sum + ideas.length, 0);
  const text = [[added, 'add', 'added', 'idea'], [edited.length, 'edit', 'edited', 'idea'], [moved.length, 'move', 'moved', 'idea'], [links.length, 'change', 'changed', 'link'],
    [groups.length, 'change', 'changed', 'group'], [layout?.moved ?? 0, 'arrange', 'arranged', 'idea']]
    .filter(([count]) => count).map(([count, plan, past, thing]) => `${done ? past : plan} ${count} ${thing}${count === 1 ? '' : 's'}`).join(', ');
  return text && text[0].toUpperCase() + text.slice(1);
}

// The staged changes of one request: what the write tools add to.
export function createWorkingCopy(graph) {
  const start = startState(graph);
  let state = start;
  let shown = { from: start, state: start };
  let operations = [];
  return {
    get graph() { return { map: graph.map, nodes: [...this.state.nodes.values()], edges: state.edges }; },
    get state() {
      if (shown.from !== state) shown = { from: state, state: settled(state) };
      return shown.state;
    },
    get operations() { return operations; },
    stage(added) {
      state = applyOperations(state, added);
      operations = [...operations, ...added];
    },
    discard() { state = start; operations = []; },
    // What the user is asked to approve, or null when nothing would change.
    proposal() {
      const final = this.state;
      if (isEmptyChange(compileChanges(graph, final)) && !compileMoves(graph, final).after.length) return null;
      const preview = describeChanges(graph, final, operations);
      return { operations, preview, summary: summarizeChanges(preview) };
    },
  };
}
