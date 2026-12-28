import { compactSiblingOrders, compareSiblings, insertHierarchyEdge } from '../../shared/hierarchy.mjs';
import { replayMoves } from './branchMove.mjs';

// One implementation for each action's two directions. Both toolbar and keyboard
// undo dispatch through this registry; network failures remain in save lanes.
export function createHistoryActions(context) {
  const c = context;
  const restoreNode = async (entry) => {
    const creating = entry.type === 'CREATE_NODE';
    const restored = creating ? [entry.edge].filter(Boolean) : entry.edges || [];
    const inside = entry.inside || [];
    c.nodes(entry.mapId, (rows) => {
      const present = new Set(rows.map((node) => node.id));
      return [...rows, ...[entry.node, ...inside].filter((node) => !present.has(node.id))];
    });
    c.edges(entry.mapId, (rows) => restored.slice().sort(compareSiblings).reduce((result, edge) =>
      result.some((item) => item.id === edge.id) ? result : insertHierarchyEdge(result, edge, edge.sort_order ?? undefined), rows));
    c.select(entry.node.id);
    c.toast(`Restored "${entry.node.label}"`);
    const payload = creating ? { ...entry.node, edgeId: entry.edge?.id, edgeCreatedAt: entry.edge?.created_at,
      sort_order: entry.edge?.sort_order, parentNodeId: entry.parentId } : { ...entry.node, restoreEdges: restored, ...(inside.length ? { restoreNodes: inside } : {}) };
    c.saved(await c.createNode(entry.mapId, payload, true));
  };
  // The ideas as they are now, so that redo brings back later positions and edits.
  const refresh = (entry) => {
    const rows = new Map(c.graph(entry.mapId).nodes.map((node) => [node.id, node]));
    entry.node = { ...(rows.get(entry.node.id) || entry.node) };
    entry.inside = entry.inside.map((node) => ({ ...(rows.get(node.id) || node) }));
  };
  const removeNode = async (entry) => {
    if (entry.type === 'CREATE_IDEAS') refresh(entry);
    const undoingCreation = entry.type === 'CREATE_NODE';
    const graph = c.graph(entry.mapId);
    const incident = undoingCreation ? graph.edges.filter((edge) => edge.source_node_id === entry.node.id || edge.target_node_id === entry.node.id) : entry.edges || [];
    if (undoingCreation) entry.node = { ...(graph.nodes.find((node) => node.id === entry.node.id) || entry.node) };
    const insideIds = (entry.inside || []).map((node) => node.id);
    const removed = new Set([entry.node.id, ...insideIds]);
    const allowMissing = [...removed].map((id) => c.discard(id, entry.mapId)).some(Boolean);
    c.nodes(entry.mapId, (rows) => rows.filter((node) => !removed.has(node.id)));
    c.edges(entry.mapId, (rows) => compactSiblingOrders(rows.filter((edge) => !removed.has(edge.source_node_id) && !removed.has(edge.target_node_id))));
    c.select((undoingCreation ? entry.parentId : entry.fallbackId) || c.rootId());
    for (const id of removed) c.closeDetails(id);
    c.toast(undoingCreation ? `Undid adding "${entry.node.label}"` : `Deleted "${entry.node.label}"`, !undoingCreation);
    c.saved(await c.deleteNode(entry.mapId, entry.node.id, incident, { insideIds, allowMissing, reuseVersion: true }));
  };
  const addEdge = async (entry) => {
    c.edges(entry.mapId, (rows) => rows.some((edge) => edge.id === entry.edge.id) ? rows : insertHierarchyEdge(rows, entry.edge, entry.edge.sort_order ?? undefined));
    c.toast(entry.type === 'CREATE_EDGE' ? 'Redid adding edge' : 'Restored deleted edge', entry.type === 'CREATE_EDGE');
    await c.createEdge(entry.mapId, { ...entry.edge, label: entry.edge.label || '', replaceExistingParent: false }, true);
  };
  const removeEdge = async (entry) => {
    c.edges(entry.mapId, (rows) => compactSiblingOrders(rows.filter((edge) => edge.id !== entry.edge.id)));
    c.toast(entry.type === 'CREATE_EDGE' ? 'Undid adding edge' : 'Removed edge', entry.type !== 'CREATE_EDGE');
    await c.deleteEdge(entry.mapId, entry.edge, true);
  };
  const place = async (mapId, positions) => {
    const byId = new Map(positions.map((position) => [position.id, position]));
    c.nodes(mapId, (rows) => rows.map((node) => byId.has(node.id) ? { ...node, x: byId.get(node.id).x, y: byId.get(node.id).y } : node));
    await c.positions(mapId, positions);
  };
  // Cards follow their content. The position lane keeps and retries what it cannot save.
  const placeAfter = (entry, direction) => { if (entry.moves) place(entry.mapId, entry.moves[direction]).catch(() => {}); };
  const reversible = (run) => ({ undo: (entry) => run(entry, 'before'), redo: (entry) => run(entry, 'after') });
  // Entries that make up one action. Their local changes all happen at once;
  // the save lanes keep the requests behind them in order.
  const together = (direction) => async (entry) => {
    const entries = direction === 'undo' ? [...entry.entries].reverse() : entry.entries;
    const running = entries.map((item) => actions[item.type][direction](item));
    if (entry.message) c.toast(direction === 'undo' ? `Undid: ${entry.message}` : entry.message, direction === 'redo');
    await Promise.allSettled(running);
  };
  const actions = {
    COMPOUND: { undo: together('undo'), redo: together('redo') },
    CREATE_IDEAS: { undo: removeNode, redo: restoreNode },
    CREATE_NODE: { undo: removeNode, redo: restoreNode },
    DELETE_NODE: { undo: restoreNode, redo: removeNode },
    CREATE_EDGE: { undo: removeEdge, redo: addEdge },
    DELETE_EDGE: { undo: addEdge, redo: removeEdge },
    // Many edits applied as one. Each direction leaves behind what reverses it.
    CHANGESET: {
      undo: async (entry) => { entry.redo = await c.changes(entry, entry.undo, entry.redo); placeAfter(entry, 'before'); c.toast('Undid changes'); },
      redo: async (entry) => { entry.undo = await c.changes(entry, entry.redo, entry.undo); placeAfter(entry, 'after'); c.toast('Redid changes', true); }
    },
    UPDATE_TOUR: reversible((entry, direction) => c.tour(entry.mapId, entry[`${direction}Patch`].stops, { reuseVersion: true })),
    UPDATE_NODE: reversible((entry, direction) => {
      const patch = entry[`${direction}Patch`];
      c.nodes(entry.mapId, (rows) => rows.map((node) => node.id === entry.nodeId ? { ...node, ...patch } : node));
      c.toast(direction === 'before' ? 'Undid node change' : 'Redid node change', direction === 'after');
      c.content(entry.mapId, entry.nodeId, patch, { reuseVersion: true });
    }),
    UPDATE_NODES: reversible((entry, direction) => {
      const patches = new Map(entry.changes.map((change) => [change.nodeId, change[`${direction}Patch`]]));
      c.nodes(entry.mapId, (rows) => rows.map((node) => patches.has(node.id) ? { ...node, ...patches.get(node.id) } : node));
      c.toast(`${direction === 'before' ? 'Undid' : 'Redid'} changes to ${patches.size} ${patches.size === 1 ? 'idea' : 'ideas'}`, direction === 'after');
      c.contents(entry.mapId, [...patches].map(([id, patch]) => ({ id, patch })), { reuseVersion: true });
    }),
    UPDATE_EDGE: reversible((entry, direction) => c.edgeLabel(entry, entry[`${direction}Patch`])),
    MOVE_BRANCH: reversible((entry, direction) => c.branch(entry, direction === 'before')),
    MOVE_BRANCHES: reversible(async (entry, direction) => {
      c.edges(entry.mapId, (rows) => replayMoves(rows, entry.moves, direction));
      c.show(entry.mapId, entry.moves.map((move) => move.nodeId));
      const count = entry.moves.length;
      c.toast(`${direction === 'before' ? 'Undid' : 'Redid'} moving ${count} ${count === 1 ? 'idea' : 'ideas'}`, direction === 'after');
      c.saved(await c.moveBranches(entry.mapId, entry.moves, true));
    }),
    MOVE_NODES: reversible(async (entry, direction) => {
      const saved = place(entry.mapId, entry[`${direction}Positions`]);
      c.toast(direction === 'before' ? 'Undid node position change' : 'Redid node position change', direction === 'after');
      await saved;
    })
  };
  return actions;
}

// The ideas an entry removes in this direction. Their pending edits are saved first.
export function removedIdeas(entry, direction) {
  if (entry.type === 'COMPOUND') return entry.entries.flatMap((item) => removedIdeas(item, direction));
  const removes = direction === 'undo' ? ['CREATE_NODE', 'CREATE_IDEAS'] : ['DELETE_NODE'];
  return removes.includes(entry.type) ? [entry.node.id] : [];
}
