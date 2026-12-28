import { useCallback } from 'react';
import { compactSiblingOrders, insertHierarchyEdge, isHierarchy } from '../../shared/hierarchy.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { canRestoreIdeas, nodeContentUndo } from './nodeContentUndo.mjs';
import { branchVisibility, revealAncestors } from './branchVisibility.mjs';
import { applyGroupChanges, groupsAfterDeletion, withGroupChanges } from './groupEdits.mjs';
import { moveBranches } from './branchMove.mjs';
import { branchesOf } from './ideaSelection.mjs';
import { clientId } from './randomId.mjs';

// Edits to several ideas at once. Each is one optimistic update, one undo entry
// and, on the server, one history version. Single-idea edits stay in
// useGraphActions.
export default function useBulkActions({ workspace, persistence, ui, undo, graphActions, showToast, markMapLastEdited }) {
  const { currentMap, currentMapIdRef, selectedNodeId, setSelection, setCollapsedBranches, collapsedBranches } = workspace;
  const {
    hierarchySaveRef, nodeSaveQueueRef, nodeCreationsRef, draftCreationsRef, startNodeCreation, persistNodeDeletion, persistBranchMoves,
    acceptSavedMap, acceptWriteResponse
  } = persistence;
  const { detailNodeId, setDetailNodeId } = ui;
  const { pushUndoAction } = undo;
  const { discardPendingNode } = graphActions;

  /**
   * Changes the content of several ideas. patchFor(node) returns the fields to
   * change on that idea, or null. Only fields that undo covers (IDEA_UNDO_FIELDS)
   * and is_starred can be changed this way.
   */
  const updateIdeas = useCallback((ids, patchFor, message) => {
    const mapId = currentMapIdRef.current;
    const graph = hierarchySaveRef.current.graph(mapId);
    if (!graph) return 0;
    const chosen = new Set(ids);
    const patches = new Map();
    const changes = [];
    for (const node of graph.nodes) {
      if (!chosen.has(node.id)) continue;
      const patch = patchFor(node);
      if (!patch) continue;
      const change = nodeContentUndo(node, patch) || { beforePatch: {}, afterPatch: {} };
      if (patch.is_starred !== undefined && Number(patch.is_starred) !== Number(node.is_starred || 0)) {
        change.beforePatch.is_starred = Number(node.is_starred || 0);
        change.afterPatch.is_starred = Number(patch.is_starred);
      }
      if (!Object.keys(change.afterPatch).length) continue;
      patches.set(node.id, change.afterPatch);
      // An idea still being named has no saved row yet; its create carries this.
      if (!draftCreationsRef.current.has(node.id)) changes.push({ nodeId: node.id, ...change });
    }
    if (!patches.size) return 0;
    hierarchySaveRef.current.editNodes(mapId, (rows) => rows.map((node) => patches.has(node.id) ? { ...node, ...patches.get(node.id) } : node));
    if (changes.length) {
      pushUndoAction({ type: 'UPDATE_NODES', mapId, changes });
      const last = changes.at(-1).nodeId;
      markMapLastEdited(last, graph.nodes.find((node) => node.id === last)?.label);
      nodeSaveQueueRef.current.enqueueMany(mapId, changes.map(({ nodeId, afterPatch }) => ({ id: nodeId, patch: afterPatch })));
    }
    if (message) showToast(message, true);
    return patches.size;
  }, [currentMapIdRef, hierarchySaveRef, draftCreationsRef, nodeSaveQueueRef, pushUndoAction, markMapLastEdited, showToast]);

  /**
   * Adds complete ideas and connections (from ideaBranches.mjs) to the open
   * project and selects the new roots. Returns false, with a message, when they
   * cannot be added in one step, and otherwise the undo entry (`action`) and a
   * promise (`saved`) that settles when the server has answered.
   */
  const insertIdeas = useCallback(({ nodes: added, edges: connections, rootIds }, { message, select = true } = {}) => {
    const mapId = currentMapIdRef.current;
    const graph = hierarchySaveRef.current.graph(mapId);
    if (!graph || !added.length) return false;
    const main = added.find((node) => node.id === rootIds[0]) || added[0];
    const inside = added.filter((node) => node !== main);
    if (!canRestoreIdeas([...added, ...connections])) {
      showToast('These branches are too large to add in one step. Add fewer ideas at a time.');
      return false;
    }
    const newIds = new Set(added.map((node) => node.id));
    const present = new Set(graph.nodes.map((node) => node.id));
    const parentIds = [...new Set(connections.filter((edge) => isHierarchy(edge) && !newIds.has(edge.source_node_id)).map((edge) => edge.source_node_id))];
    if (parentIds.some((id) => !present.has(id) || draftCreationsRef.current.has(id))) {
      showToast('Finish naming the parent idea first, then try again.');
      return false;
    }
    hierarchySaveRef.current.editNodes(mapId, (rows) => [...rows, ...added]);
    hierarchySaveRef.current.editEdges(mapId, (rows) => connections.reduce((result, edge) =>
      isHierarchy(edge) && !newIds.has(edge.source_node_id) ? insertHierarchyEdge(result, edge, edge.sort_order ?? undefined) : [...result, edge], rows));
    const next = hierarchySaveRef.current.graph(mapId);
    const connectionIds = new Set(connections.map((edge) => edge.id));
    const edges = next.edges.filter((edge) => connectionIds.has(edge.id));
    if (parentIds.length) {
      const { parents } = branchVisibility(next.nodes, next.edges, collapsedBranches);
      setCollapsedBranches((current) => parentIds.reduce((set, id) => revealAncestors(set, id, parents), current));
    }
    if (select) setSelection(rootIds);
    markMapLastEdited(main.id, main.label);
    const action = { type: 'CREATE_IDEAS', mapId, node: main, inside, edges, fallbackId: parentIds[0] || currentMap?.root_node_id };
    pushUndoAction(action);
    if (message) showToast(message, true);
    const creation = startNodeCreation(mapId, { ...main, restoreNodes: inside, restoreEdges: edges });
    const saved = creation.promise.then(acceptWriteResponse);
    saved.catch((error) => {
      if (nodeCreationsRef.current.get(main.id) === creation) showToast(error.message || 'Could not save the new ideas.');
    });
    return { action, saved };
  }, [currentMap?.root_node_id, currentMapIdRef, hierarchySaveRef, draftCreationsRef, nodeCreationsRef, collapsedBranches, setCollapsedBranches,
    setSelection, markMapLastEdited, pushUndoAction, showToast, startNodeCreation, acceptWriteResponse]);

  /**
   * Deletes several ideas, by default with everything inside them. The root is
   * never deleted. `message` replaces the usual notice, or omits it when null.
   * `mapId` names another loaded project, and `record` keeps the undo entry.
   */
  const deleteIdeas = useCallback(async (ids, { withInside = true, message, mapId = currentMapIdRef.current, record = pushUndoAction } = {}) => {
    if (!mapId) return false;
    const open = mapId === currentMapIdRef.current;
    if (!(await nodeSaveQueueRef.current.flushAll())) {
      showToast('Save pending edits before deleting ideas. Use Retry saving.');
      return false;
    }
    if (open && currentMapIdRef.current !== mapId) return false;
    // Saving took time: delete what the project holds now.
    const graph = hierarchySaveRef.current.graph(mapId);
    const isRoot = (node) => node.is_root || node.id === currentMap?.root_node_id;
    const wanted = new Set(ids);
    const deletable = graph.nodes.filter((node) => wanted.has(node.id) && !isRoot(node)).map((node) => node.id);
    const chosen = topmostIdeas(graph.edges, deletable);
    if (!chosen.length) return false;
    const removed = new Set(withInside ? branchesOf(graph.edges, chosen) : deletable);
    const doomed = graph.nodes.filter((node) => removed.has(node.id)).map((node) => ({ ...node }));
    const node = doomed.find((item) => item.id === chosen[0]);
    const inside = doomed.filter((item) => item !== node);
    const insideIds = inside.map((item) => item.id);
    const allowMissing = [node.id, ...insideIds].map((id) => discardPendingNode(id, mapId)).some(Boolean);
    const touches = (edge) => removed.has(edge.source_node_id) || removed.has(edge.target_node_id);
    const edges = graph.edges.filter(touches).map((edge) => ({ ...edge }));
    const fallbackId = edges.find((edge) => isHierarchy(edge) && edge.target_node_id === node.id)?.source_node_id || currentMap?.root_node_id;
    const undoable = canRestoreIdeas([...doomed, ...edges]);
    const what = message || `Deleted ${doomed.length} ${doomed.length === 1 ? 'idea' : 'ideas'}`;
    const groupChanges = groupsAfterDeletion(graph.nodes, graph.edges, removed);
    if (undoable) record(withGroupChanges({ type: 'DELETE_NODE', mapId, node, inside, edges, fallbackId }, groupChanges, what));
    hierarchySaveRef.current.editNodes(mapId, (rows) => applyGroupChanges(rows.filter((item) => !removed.has(item.id)), groupChanges));
    hierarchySaveRef.current.editEdges(mapId, (rows) => compactSiblingOrders(rows.filter((edge) => !touches(edge))));
    if (removed.has(selectedNodeId)) setSelection([fallbackId]);
    if (removed.has(detailNodeId)) setDetailNodeId(null);
    if (message !== null) showToast(undoable ? what : `${what}. Version history can bring them back.`, undoable);
    if (groupChanges.length) nodeSaveQueueRef.current.enqueueMany(mapId, groupChanges.map(({ nodeId, afterPatch }) => ({ id: nodeId, patch: afterPatch })));
    try {
      const result = await persistNodeDeletion(mapId, node.id, edges, { insideIds, allowMissing });
      if (result?.map) acceptSavedMap(result.map);
      acceptWriteResponse();
    } catch (error) { showToast(error.message); }
    return true;
  }, [currentMap?.root_node_id, currentMapIdRef, hierarchySaveRef, nodeSaveQueueRef, discardPendingNode, pushUndoAction, selectedNodeId, setSelection,
    detailNodeId, setDetailNodeId, showToast, persistNodeDeletion, acceptSavedMap, acceptWriteResponse]);

  /** Selects ideas whose place in the project changed, expanding the branches that hide them. */
  const showIdeas = useCallback((mapId, ids) => {
    const { nodes, edges } = hierarchySaveRef.current.graph(mapId);
    const { parents } = branchVisibility(nodes, edges, collapsedBranches);
    const parentIds = new Set(ids.map((id) => parents.get(id)).filter(Boolean));
    setCollapsedBranches((current) => [...parentIds].reduce((set, id) => revealAncestors(set, id, parents), current));
    setSelection(ids);
  }, [hierarchySaveRef, collapsedBranches, setCollapsedBranches, setSelection]);

  /** Moves several ideas, each with its branch, below another one. Cards stay where they are, as when one branch moves. */
  const moveIdeas = useCallback((ids, parentId) => {
    const mapId = currentMapIdRef.current;
    const graph = hierarchySaveRef.current.graph(mapId);
    if (!graph) return false;
    if ([...ids, parentId].some((id) => draftCreationsRef.current.has(id))) {
      showToast('Finish naming the new idea first, then try again.');
      return false;
    }
    try {
      const { edges, moves } = moveBranches(graph.nodes, graph.edges, currentMap?.root_node_id, ids, parentId, () => clientId('edge'));
      const parent = graph.nodes.find((node) => node.id === parentId);
      if (!moves.length) { showToast(`Already in “${parent.label}”.`); return false; }
      hierarchySaveRef.current.editEdges(mapId, edges);
      showIdeas(mapId, moves.map((move) => move.nodeId));
      pushUndoAction({ type: 'MOVE_BRANCHES', mapId, moves });
      showToast(`Moved ${moves.length} ${moves.length === 1 ? 'idea' : 'ideas'} into “${parent.label}”`, true, { tidyIds: [parentId] });
      // A move that cannot be saved stays in the save lane, which reports it.
      persistBranchMoves(mapId, moves).then(acceptWriteResponse).catch(() => {});
      return true;
    } catch (error) { showToast(error.message); return false; }
  }, [currentMap?.root_node_id, currentMapIdRef, hierarchySaveRef, draftCreationsRef, showIdeas, pushUndoAction, showToast, persistBranchMoves, acceptWriteResponse]);

  return { updateIdeas, insertIdeas, deleteIdeas, moveIdeas, showIdeas };
}
