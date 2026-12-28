import { useCallback, useMemo, useRef } from 'react';
import { createHistoryActions, removedIdeas } from './historyActions.mjs';

// Undo/redo entries are reserved synchronously so repeated key presses cannot
// apply the same action twice. The registry supplies both directions.
export default function useHistoryController({ workspace, persistence, ui, undo, graphActions, bulkActions, showToast }) {
  const { currentMap, currentMapIdRef, setSelectedNodeId } = workspace;
  const {
    accountEpochRef, hierarchySaveRef, nodeSaveQueueRef, nodeCreationsRef, draftCreationsRef, editingGroupsRef,
    persistNodeCreation, persistNodeDeletion, persistEdgeCreation, persistEdgeDeletion, persistBranchMoves, savePositions,
    tourSaveRef, acceptWriteResponse
  } = persistence;
  const { detailNodeId, setDetailNodeId } = ui;
  const { undoStack, redoStack, undoStackRef, redoStackRef, writeUndoStacks } = undo;
  const { handleCancelInlineEdit, discardPendingNode, restoreBranchMove, restoreEdgeLabel, saveChanges } = graphActions;
  const { showIdeas } = bulkActions;

  const mapUndoStack = useMemo(
    () => undoStack.filter((a) => a.mapId === currentMap?.id),
    [undoStack, currentMap?.id]
  );
  const mapRedoStack = useMemo(
    () => redoStack.filter((a) => a.mapId === currentMap?.id),
    [redoStack, currentMap?.id]
  );

  const historyActions = createHistoryActions({
    graph: (mapId) => hierarchySaveRef.current.graph(mapId),
    nodes: (mapId, update) => hierarchySaveRef.current.editNodes(mapId, update),
    edges: (mapId, update) => hierarchySaveRef.current.editEdges(mapId, update),
    // Undoing a move from another project restores ideas there, too.
    select: (id) => { if (hierarchySaveRef.current.graph(currentMapIdRef.current)?.nodes.some((node) => node.id === id)) setSelectedNodeId(id); },
    show: showIdeas, rootId: () => currentMap?.root_node_id,
    closeDetails: (id) => { if (detailNodeId === id) setDetailNodeId(null); },
    toast: showToast, saved: acceptWriteResponse, discard: discardPendingNode,
    createNode: persistNodeCreation, deleteNode: persistNodeDeletion,
    createEdge: persistEdgeCreation, deleteEdge: persistEdgeDeletion,
    positions: savePositions, branch: restoreBranchMove, moveBranches: persistBranchMoves, edgeLabel: restoreEdgeLabel,
    changes: (entry, changes, replaces) => saveChanges(entry.mapId, changes, { summary: entry.summary, reuseVersion: true, replaces }),
    tour: (mapId, stops, options) => tourSaveRef.current.edit(mapId, stops, options),
    content: (mapId, id, patch, options) => nodeSaveQueueRef.current.enqueue(mapId, id, patch, options),
    contents: (mapId, edits, options) => nodeSaveQueueRef.current.enqueueMany(mapId, edits, options)
  });
  const historyActionsRef = useRef(historyActions);
  historyActionsRef.current = historyActions;

  const applyHistoryAction = useCallback(async (direction) => {
    const mapId = currentMapIdRef.current;
    if (!mapId) return;
    const epoch = accountEpochRef.current;
    const undo = direction === 'undo';
    const source = undo ? undoStackRef.current : redoStackRef.current;
    const entry = [...source].reverse().find((action) => action.mapId === mapId);
    if (!entry) return;
    if (undo && entry.type === 'CREATE_NODE' && draftCreationsRef.current.has(entry.node.id)) {
      handleCancelInlineEdit(entry.node.id);
      return;
    }
    // Reserve synchronously so repeated key presses cannot apply one action twice.
    writeUndoStacks(undo ? source.filter((action) => action !== entry) : [...undoStackRef.current, entry],
      undo ? [...redoStackRef.current, entry] : source.filter((action) => action !== entry));
    const removed = removedIdeas(entry, direction);
    if (removed.some((id) => !nodeCreationsRef.current.has(id)) && !(await nodeSaveQueueRef.current.flushAll())) {
      writeUndoStacks(undo ? [...undoStackRef.current, entry] : undoStackRef.current.filter((action) => action !== entry),
        undo ? redoStackRef.current.filter((action) => action !== entry) : [...redoStackRef.current, entry]);
      showToast('Save pending edits before deleting this node. Use Retry saving.');
      return;
    }
    if (accountEpochRef.current !== epoch) return;
    editingGroupsRef.current.clear();
    try { await historyActionsRef.current[entry.type]?.[direction](entry); }
    catch (error) {
      // The responsible save lane retains any other failed operation. A set of
      // changes is saved before it is shown, so nothing happened yet.
      if (entry.type !== 'CHANGESET' || accountEpochRef.current !== epoch) return;
      const without = (stack) => stack.filter((action) => action !== entry);
      if (error.code === 'CHANGED_SINCE') writeUndoStacks(without(undoStackRef.current), without(redoStackRef.current));
      else writeUndoStacks(undo ? [...without(undoStackRef.current), entry] : without(undoStackRef.current),
        undo ? without(redoStackRef.current) : [...without(redoStackRef.current), entry]);
      showToast(error.message);
    }
  }, [handleCancelInlineEdit, writeUndoStacks, showToast, accountEpochRef, currentMapIdRef, undoStackRef, redoStackRef, draftCreationsRef, nodeCreationsRef, nodeSaveQueueRef, editingGroupsRef]);

  const handleUndo = useCallback(() => applyHistoryAction('undo'), [applyHistoryAction]);
  const handleRedo = useCallback(() => applyHistoryAction('redo'), [applyHistoryAction]);

  return { mapUndoStack, mapRedoStack, handleUndo, handleRedo };
}
