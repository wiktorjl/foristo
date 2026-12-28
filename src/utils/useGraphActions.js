import { useCallback } from 'react';
import { computeAutoLayout, findSmartChildPosition } from './edgeRouter';
import { layoutCurrentView } from './visibleLayout.mjs';
import { LAYOUT_MODES } from './layoutModes.mjs';
import { moveBranch } from './branchMove.mjs';
import { linksNotOnMap } from './linksOnMap.mjs';
import { restoreChosen } from './versionChanges.mjs';
import { canRestoreIdeas, nodeContentUndo } from './nodeContentUndo.mjs';
import { nodeGeometry } from './nodeResize.mjs';
import { applyGroupChanges, groupsAfterDeletion, withGroupChanges } from './groupEdits.mjs';
import {
  branchVisibility,
  revealAncestors
} from './branchVisibility.mjs';
import {
  childrenEdges,
  compactSiblingOrders,
  descendants,
  insertHierarchyEdge,
  isHierarchy
} from '../../shared/hierarchy.mjs';
import { ideaDefaults } from '../../shared/ideaFields.mjs';
import { api } from './api';
import { clientId, randomId } from './randomId.mjs';
import { applyOperations, compileChanges, changedSince, compileMoves, invertChanges, isEmptyChange, mergeSavedChanges, settled, startState, summarizeChanges } from '../ai/changeSet.mjs';

// One request holds at most 5 MB.
const MAX_CHANGES_BYTES = 4_500_000;
// More lines than this only cover the map. Drawing again continues.
const MAX_DRAWN_LINKS = 1000;

// Optimistic graph editing: each handler updates the local graph first and hands
// durability to the save lanes. Keeping the mutations together makes the
// optimistic/reconcile contract visible in one place.
export default function useGraphActions({
  workspace, persistence, ui, dialogs, undo, camera, focus, nodes, edges, setNodes, setEdges,
  showToast, markMapLastEdited
}) {
  const {
    currentMap, currentMapIdRef, selectedNodeId, setSelectedNodeId, collapsedBranches, setCollapsedBranches,
    focusWorkspace
  } = workspace;
  const {
    hierarchySaveRef, nodeSaveQueueRef, nodeCreationsRef, draftCreationsRef, uncommittedNewNodeIdRef,
    resizePreviewsRef, startNodeCreation, persistNodeDeletion, persistEdgeCreation, persistEdgeDeletion,
    persistBranchMove, savePositions, acceptSavedMap, acceptWriteResponse, flushAllSaves, refreshGraph, nodeRevisionsRef,
    editingGroupsRef, accountEpochRef
  } = persistence;
  const {
    showThumbnails, thumbnailsRef, detailNodeId, setDetailNodeId, setEditingNodeId,
    setIsDetailMaximized, setAttachmentFocus, setFocusEdgeId, pulseNode
  } = ui;
  const { setPendingDeleteNodeId } = dialogs;
  const { pushUndoAction, writeUndoStacks, undoStackRef, redoStackRef } = undo;
  const { fitMapOverview, centerOnWorldPoint } = camera;
  const { visibility } = focus;

  // Add Child Node (Optimistic + instant inline edit). With select: false the
  // selection, and so the open note, stays as it is.
  const handleAddChildNode = useCallback(
    async (parentId, initialLabel = 'New Idea', startEditing = true, options = {}) => {
      if (!currentMap) return;
      const parent =
        nodes.find((n) => n.id === parentId) ||
        nodes.find((n) => n.id === currentMap.root_node_id) ||
        nodes[0];
      if (!parent) return;

      // Reveal the new child when adding beneath a collapsed parent.
      setCollapsedBranches((current) => revealAncestors(current, parent.id, visibility.parents));

      const pos = options.asRoot
        ? { x: parent.x, y: parent.y + 100 }
        : findSmartChildPosition(parent, nodes, edges, thumbnailsRef.current);
      const sortOrder = options.sort_order ?? childrenEdges(edges, parent.id).length;
      const siblings = childrenEdges(edges, parent.id);
      const afterSiblingId = siblings[sortOrder - 1]?.target_node_id || null;
      const beforeSiblingId = siblings[sortOrder]?.target_node_id || null;
      const newNodeId = clientId('node');
      const newEdgeId = clientId('edge');
      const now = new Date().toISOString();

      const newNode = { ...ideaDefaults(),
        id: newNodeId,
        map_id: currentMap.id,
        label: initialLabel,
        description: options.description ?? '',
        detail_view_mode: 'markdown',
        asset_ids: [],
        images: [],
        attachment_labels: {},
        task: null,
        x: pos.x,
        y: pos.y,
        is_starred: 0,
        is_root: 0,
        // A branch's colors continue in new ideas, its line color included. The
        // rest of an idea's look is its own.
        color: parent.is_root ? 'default' : parent.color || 'default',
        style: !parent.is_root && parent.style?.line_color ? { line_color: parent.style.line_color } : {},
        created_at: now,
        updated_at: now
      };

      const newEdge = options.asRoot ? null : {
        id: newEdgeId,
        map_id: currentMap.id,
        source_node_id: parent.id,
        target_node_id: newNodeId,
        kind: 'hierarchy',
        sort_order: sortOrder,
        created_at: now
      };

      // Optimistic state update (<1ms)
      setNodes((prev) => [...prev, newNode]);
      if (newEdge) setEdges((prev) => insertHierarchyEdge(prev, newEdge, sortOrder));
      if (options.select !== false) setSelectedNodeId(newNodeId);
      if (!startEditing) markMapLastEdited(newNodeId, initialLabel);
      const undoAction = {
        type: 'CREATE_NODE',
        mapId: currentMap.id,
        node: newNode,
        edge: newEdge,
        parentId: newEdge ? parent.id : null
      };
      if (!startEditing) pushUndoAction(undoAction);

      if (startEditing) {
        setDetailNodeId(null);
        setIsDetailMaximized(false);
        uncommittedNewNodeIdRef.current = newNodeId;
        setEditingNodeId(newNodeId);
      } else {
        uncommittedNewNodeIdRef.current = null;
        if (options.openDetails) setDetailNodeId(newNodeId);
        pulseNode(newNodeId);
      }

      // Pan smoothly if new node is near edge of viewport
      if (options.select !== false) centerOnWorldPoint(pos.x, pos.y);

      const payload = {
          id: newNodeId,
          edgeId: newEdgeId,
          label: initialLabel,
          description: newNode.description,
          x: pos.x,
          y: pos.y,
          color: newNode.color,
          style: newNode.style,
          created_at: now,
          edgeCreatedAt: now,
          parentNodeId: newEdge ? parent.id : null,
          sort_order: newEdge ? sortOrder : undefined,
          afterSiblingId: newEdge ? afterSiblingId : undefined,
          beforeSiblingId: newEdge ? beforeSiblingId : undefined
      };
      if (startEditing) {
        // A new card goes below the others, also when its place in the order is among them.
        draftCreationsRef.current.set(newNodeId, { payload, undoAction, mapId: currentMap.id, tidyIds: newEdge && sortOrder < siblings.length ? [parent.id] : null });
        hierarchySaveRef.current.draft(currentMap.id, newNodeId, true);
        return;
      }
      const creation = startNodeCreation(currentMap.id, payload);
      try {
        await creation.promise;
        if (!creation.saved) return;
        acceptWriteResponse();
        return newNodeId;
      } catch (err) {
        if (nodeCreationsRef.current.get(newNodeId) !== creation) return;
        showToast(err.message || 'Failed to save new node');
      }
    },
    [currentMap, nodes, visibility.parents, setCollapsedBranches, edges, setSelectedNodeId, markMapLastEdited, pushUndoAction, centerOnWorldPoint, startNodeCreation, pulseNode, acceptWriteResponse, showToast, draftCreationsRef, hierarchySaveRef, nodeCreationsRef, setDetailNodeId, setEdges, setEditingNodeId, setIsDetailMaximized, setNodes, thumbnailsRef, uncommittedNewNodeIdRef]
  );

  // Add Sibling Node, after the idea or, with before: true, ahead of it
  const handleAddSiblingNode = useCallback(
    (nodeId, options = {}) => {
      if (!currentMap) return;
      const incomingEdge = edges.find((e) => isHierarchy(e) && e.target_node_id === nodeId);
      if (incomingEdge) {
        handleAddChildNode(incomingEdge.source_node_id, 'New Idea', true, { ...options, sort_order: incomingEdge.sort_order + (options.before ? 0 : 1) });
      } else {
        handleAddChildNode(nodeId, 'New Idea', true, { ...options, asRoot: nodeId !== currentMap.root_node_id });
      }
    },
    [currentMap, edges, handleAddChildNode]
  );

  // Update Node (Label, Description, Color) with debounced SQLite sync
  const handleUpdateNode = useCallback(
    (nodeId, patch, group = null) => {
      if (!currentMap) return;

      const existingNode = nodes.find((n) => n.id === nodeId);
      if (draftCreationsRef.current.has(nodeId)) {
        setNodes((prev) => prev.map((n) => n.id === nodeId ? { ...n, ...patch } : n));
        return;
      }
      const textKey = group && ['label', 'description'].find((key) => patch[key] !== undefined && patch[key] !== existingNode?.[key]);
      const undo = existingNode && (textKey
        ? { beforePatch: { [textKey]: existingNode[textKey] || '' }, afterPatch: { [textKey]: patch[textKey] } }
        : nodeContentUndo(existingNode, patch));
      if (undo) {
        pushUndoAction({
          type: 'UPDATE_NODE',
          mapId: currentMap.id,
          nodeId,
          group,
          ...undo
        });
      }

      setNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, ...patch } : n))
      );

      const nextLabel = patch.label !== undefined ? patch.label : existingNode?.label;
      markMapLastEdited(nodeId, nextLabel);

      nodeSaveQueueRef.current.enqueue(currentMap.id, nodeId, patch);
    },
    [currentMap, markMapLastEdited, nodes, pushUndoAction, draftCreationsRef, nodeSaveQueueRef, setNodes]
  );

  const handleAttachImage = (mapId, nodeId, asset, replaceId, maxPerNode) => {
    const graph = hierarchySaveRef.current.graph(mapId);
    const node = graph?.nodes.find((item) => item.id === nodeId);
    if (!node) throw new Error('This idea was deleted. The upload is kept temporarily; restore the idea and retry.');
    if (replaceId && !node.images?.some((image) => image.asset_id === replaceId)) {
      throw new Error('The image to replace changed. Dismiss this upload and choose the image again.');
    }
    const image = { asset_id: asset.id, alt: '' };
    const images = replaceId ? node.images.map((item) => item.asset_id === replaceId ? { ...image, alt: item.alt } : item)
      : [...(node.images || []), image];
    const asset_ids = [...new Set([...(node.asset_ids || []).filter((id) => id !== replaceId), asset.id])];
    if (asset_ids.length > maxPerNode) throw new Error(`This idea allows ${maxPerNode} attached files. Remove an attachment and retry.`);
    const attachment_labels = Object.fromEntries(Object.entries(node.attachment_labels || {}).filter(([id]) => id !== replaceId));
    const patch = { images, asset_ids, attachment_labels };
    // A draft is part of the single CREATE_NODE operation. Its graph row is
    // copied into that create request when the inline label is committed, so
    // queueing an UPDATE_NODE now would target a node the server has never seen.
    const draft = draftCreationsRef.current.has(nodeId);
    if (!draft) {
      const undo = nodeContentUndo(node, patch);
      if (undo) pushUndoAction({ type: 'UPDATE_NODE', mapId, nodeId, ...undo });
    }
    hierarchySaveRef.current.editNodes(mapId, (items) => items.map((item) => item.id === nodeId ? { ...item, ...patch } : item));
    if (!draft) nodeSaveQueueRef.current.enqueue(mapId, nodeId, patch);
  };

  const handleAttachFile = (mapId, nodeId, asset, maxPerNode) => {
    const node = hierarchySaveRef.current.graph(mapId)?.nodes.find((item) => item.id === nodeId);
    if (!node) throw new Error('This idea was deleted. The upload is kept temporarily; restore the idea and retry.');
    const asset_ids = [...new Set([...(node.asset_ids || []), asset.id])];
    if (asset_ids.length > maxPerNode) throw new Error(`This idea allows ${maxPerNode} attached files. Remove an attachment and retry.`);
    const patch = { asset_ids };
    const draft = draftCreationsRef.current.has(nodeId);
    if (!draft) {
      const undo = nodeContentUndo(node, patch);
      if (undo) pushUndoAction({ type: 'UPDATE_NODE', mapId, nodeId, ...undo });
    }
    hierarchySaveRef.current.editNodes(mapId, (items) => items.map((item) => item.id === nodeId ? { ...item, ...patch } : item));
    if (!draft) nodeSaveQueueRef.current.enqueue(mapId, nodeId, patch);
  };

  const handleMoveBranch = (nodeId, parentId, order) => {
    if (!currentMap) return;
    try {
      const intended = hierarchySaveRef.current.graph(currentMap.id);
      const change = moveBranch(intended.nodes, intended.edges, currentMap.root_node_id, nodeId, parentId, order,
        clientId('edge'));
      if ((!change.beforeEdge && !change.afterEdge) || (change.beforeEdge && change.afterEdge &&
          change.beforeEdge.source_node_id === change.afterEdge.source_node_id && change.beforeEdge.sort_order === change.afterEdge.sort_order)) return;
      const nextVisibility = branchVisibility(intended.nodes, change.edges, collapsedBranches);
      setCollapsedBranches((current) => revealAncestors(current, parentId, nextVisibility.parents));
      setEdges(change.edges);
      setSelectedNodeId(nodeId);
      if (change.beforeEdge?.source_node_id !== change.afterEdge?.source_node_id && change.afterEdge) {
        const label = (id) => intended.nodes.find((node) => node.id === id)?.label || 'Untitled';
        showToast(`Moved “${label(nodeId)}” into “${label(parentId)}”`, true, { tidyIds: [parentId] });
      }
      pushUndoAction({ type: 'MOVE_BRANCH', mapId: currentMap.id, nodeId, beforeEdge: change.beforeEdge, afterEdge: change.afterEdge });
      persistBranchMove(currentMap.id, nodeId, change.beforeEdge, change.afterEdge).then(acceptWriteResponse).catch(() => {});
    } catch (error) { showToast(error.message); }
  };

  const restoreBranchMove = useCallback((entry, undo) => {
    const before = undo ? entry.afterEdge : entry.beforeEdge;
    const after = undo ? entry.beforeEdge : entry.afterEdge;
    const edgeId = (after || before).id;
    setEdges((current) => compactSiblingOrders(after
      ? insertHierarchyEdge(current, after, after.sort_order)
      : current.filter((edge) => edge.id !== edgeId)));
    const restored = hierarchySaveRef.current.graph(entry.mapId);
    const nextVisibility = branchVisibility(restored.nodes, restored.edges, collapsedBranches);
    setCollapsedBranches((current) => revealAncestors(current, after?.source_node_id, nextVisibility.parents));
    setSelectedNodeId(entry.nodeId);
    return persistBranchMove(entry.mapId, entry.nodeId, before, after, true).then(acceptWriteResponse);
  }, [collapsedBranches, setCollapsedBranches, setSelectedNodeId, persistBranchMove, acceptWriteResponse, hierarchySaveRef, setEdges]);

  // Commit Inline Label Edit on Canvas
  const handleCommitInlineEdit = (nodeId, text) => {
    const draft = draftCreationsRef.current.get(nodeId);
    if (draft) {
      const clean = String(text || '').trim();
      if (!clean || clean === draft.payload.label) {
        handleCancelInlineEdit(nodeId);
        return false;
      }
      const current = hierarchySaveRef.current.graph(draft.mapId)?.nodes.find((node) => node.id === nodeId);
      if (!current) {
        handleCancelInlineEdit(nodeId);
        return false;
      }
      draftCreationsRef.current.delete(nodeId);
      hierarchySaveRef.current.draft(draft.mapId, nodeId, false);
      uncommittedNewNodeIdRef.current = null;
      setEditingNodeId(null);
      setNodes((prev) => prev.map((n) => n.id === nodeId ? { ...n, label: clean } : n));
      // The draft's graph row is the source of truth for every field the user
      // changed while writing (style, images, files, task, size, position).
      // Copying only the label silently dropped those edits from the create.
      pushUndoAction({ ...draft.undoAction, node: { ...current, label: clean } });
      if (draft.tidyIds) showToast(`Added “${clean}”`, true, { tidyIds: draft.tidyIds });
      markMapLastEdited(nodeId, clean);
      const payload = { ...draft.payload, ...current, label: clean };
      const creation = startNodeCreation(draft.mapId, payload);
      creation.promise.then(acceptWriteResponse).catch((err) => showToast(err.message || 'Failed to save new node'));
      return true;
    }
    setEditingNodeId(null);
    if (!currentMap) return false;
    const existing = hierarchySaveRef.current.graph(currentMap.id)?.nodes.find((node) => node.id === nodeId);
    if (!existing) return false;
    const clean = String(text || '').trim() || 'Untitled Idea';
    if (clean !== existing.label) handleUpdateNode(nodeId, { label: clean }, Symbol('canvas-label'));
    return true;
  };

  // Cancel Inline Label Edit on Canvas (if newly created & unsaved, delete the node)
  const discardPendingNode = useCallback((nodeId, mapId = currentMapIdRef.current) => {
    nodeSaveQueueRef.current.discard(nodeId);
    const draft = draftCreationsRef.current;
    const wasDraft = draft.has(nodeId);
    if (wasDraft) {
      draft.delete(nodeId);
      hierarchySaveRef.current.draft(mapId, nodeId, false);
    }
    const creation = nodeCreationsRef.current.get(nodeId);
    nodeCreationsRef.current.delete(nodeId);
    const canceled = hierarchySaveRef.current.cancel(mapId, `create:${nodeId}`);
    return Boolean(wasDraft || creation || canceled);
  }, [nodeSaveQueueRef, nodeCreationsRef, hierarchySaveRef, currentMapIdRef, draftCreationsRef]);

  const handleCancelInlineEdit = useCallback(
    async (nodeId) => {
      setEditingNodeId(null);
      requestAnimationFrame(() => focusWorkspace());
      if (draftCreationsRef.current.has(nodeId) || uncommittedNewNodeIdRef.current === nodeId) {
        uncommittedNewNodeIdRef.current = null;
        if (!currentMap) return;

        const parentEdge = edges.find((e) => isHierarchy(e) && e.target_node_id === nodeId);
        const fallbackId = parentEdge
          ? parentEdge.source_node_id
          : currentMap.root_node_id;

        setNodes((prev) => prev.filter((n) => n.id !== nodeId));
        setEdges((prev) =>
          compactSiblingOrders(prev.filter(
            (e) => e.source_node_id !== nodeId && e.target_node_id !== nodeId
          ))
        );
        writeUndoStacks(
          undoStackRef.current.filter((act) => !(act.type === 'CREATE_NODE' && act.node?.id === nodeId)),
          redoStackRef.current
        );
        setSelectedNodeId(fallbackId);
        if (detailNodeId === nodeId) setDetailNodeId(null);
        showToast('Discarded unsaved new node');
        const draft = draftCreationsRef.current.delete(nodeId);
        hierarchySaveRef.current.draft(currentMap.id, nodeId, false);
        if (draft) return;
        const provisional = discardPendingNode(nodeId, currentMap.id);

        try {
          const incident = edges.filter((edge) => edge.source_node_id === nodeId || edge.target_node_id === nodeId);
          const res = await persistNodeDeletion(currentMap.id, nodeId, incident, { allowMissing: provisional });
          if (res?.map) acceptSavedMap(res.map);
          acceptWriteResponse();
        } catch (_) {}
      }
    },
    [focusWorkspace, currentMap, edges, writeUndoStacks, setSelectedNodeId, detailNodeId, showToast, acceptSavedMap, acceptWriteResponse, discardPendingNode, draftCreationsRef, hierarchySaveRef, persistNodeDeletion, redoStackRef, setDetailNodeId, setEdges, setEditingNodeId, setNodes, uncommittedNewNodeIdRef, undoStackRef]
  );

  // Toggle Star directly from Map View or Detail View
  const handleToggleStar = useCallback(
    async (nodeId) => {
      if (!currentMap) return;
      const target = nodes.find((n) => n.id === nodeId);
      if (!target) return;
      const prevStarred = target.is_starred ? 1 : 0;
      const nextStarred = prevStarred ? 0 : 1;

      setNodes((prev) =>
        prev.map((n) =>
          n.id === nodeId ? { ...n, is_starred: nextStarred } : n
        )
      );
      markMapLastEdited(nodeId, target.label);
      // Drafts have no server row yet; the star is carried by the create request.
      if (draftCreationsRef.current.has(nodeId)) return;
      pushUndoAction({
        type: 'UPDATE_NODE',
        mapId: currentMap.id,
        nodeId,
        beforePatch: { is_starred: prevStarred },
        afterPatch: { is_starred: nextStarred },
        label: target.label
      });

      nodeSaveQueueRef.current.enqueue(currentMap.id, nodeId, { is_starred: nextStarred });
    },
    [currentMap, markMapLastEdited, nodes, pushUndoAction, nodeSaveQueueRef, setNodes, draftCreationsRef]
  );

  // The canvas draws resize previews itself. The graph changes once, on commit;
  // the recorded preview survives a reload that lands mid-gesture.
  const handleResizeNodeLive = useCallback((node, patch, preview = true) => {
    if (preview) resizePreviewsRef.current.set(node.id, patch);
    else resizePreviewsRef.current.delete(node.id);
  }, [resizePreviewsRef]);

  const handleCommitNodeResize = useCallback((node, patch) => {
    handleResizeNodeLive(node, patch, false);
    if (!currentMap || node.map_id !== currentMap.id) return;
    if (hierarchySaveRef.current.graph(node.map_id)) {
      hierarchySaveRef.current.editNodes(node.map_id, (prev) => prev.map((item) => item.id === node.id ? { ...item, ...patch } : item));
    }
    if (draftCreationsRef.current.has(node.id)) {
      markMapLastEdited(node.id, node.label);
      return;
    }
    pushUndoAction({ type: 'UPDATE_NODE', mapId: currentMap.id, nodeId: node.id,
      beforePatch: nodeGeometry(node), afterPatch: patch });
    markMapLastEdited(node.id, node.label);
    nodeSaveQueueRef.current.enqueue(currentMap.id, node.id, patch);
  }, [currentMap, handleResizeNodeLive, hierarchySaveRef, markMapLastEdited, pushUndoAction, nodeSaveQueueRef, draftCreationsRef]);

  // The canvas previews a drag locally; its final positions enter the graph and
  // the position save lane once, when the drag ends.
  const handleCommitMovedNodes = useCallback(
    async (movedNodeIds, initialPositionsMap = null, finalPositionsMap = null) => {
      if (!currentMap || !movedNodeIds || movedNodeIds.length === 0 || !finalPositionsMap?.size) return;
      const present = new Set((hierarchySaveRef.current.graph(currentMap.id)?.nodes || []).map((node) => node.id));
      const batch = movedNodeIds
        .filter((id) => present.has(id) && finalPositionsMap.has(id))
        .map((id) => ({ id, ...finalPositionsMap.get(id) }));
      if (!batch.length) return;
      setNodes((prev) => prev.map((n) => {
        const next = finalPositionsMap.get(n.id);
        return next && (next.x !== n.x || next.y !== n.y) ? { ...n, x: next.x, y: next.y } : n;
      }));

      if (initialPositionsMap && initialPositionsMap.size > 0) {
        const beforePositions = movedNodeIds
          .map((id) => {
            const init = initialPositionsMap.get(id);
            return init ? { id, x: init.x, y: init.y } : null;
          })
          .filter(Boolean);
        if (beforePositions.length > 0 && batch.length > 0) {
          pushUndoAction({
            type: 'MOVE_NODES',
            mapId: currentMap.id,
            beforePositions,
            afterPositions: batch
          });
        }
      }

      try {
        // Draft nodes do not exist server-side yet; their position travels with
        // the create request when the inline label is committed.
        const positions = batch.filter(({ id }) => !draftCreationsRef.current.has(id));
        if (positions.length) await savePositions(currentMap.id, positions);
      } catch (_) {}
    },
    [currentMap, hierarchySaveRef, setNodes, pushUndoAction, savePositions, draftCreationsRef]
  );

  // Create Edge by dragging or clicking connection handle
  const handleCreateOrReparentEdge = useCallback(
    async (sourceId, targetId) => {
      if (!currentMap || !sourceId || !targetId || sourceId === targetId) return;
      const sourceNode = nodes.find((n) => n.id === sourceId);
      const targetNode = nodes.find((n) => n.id === targetId);
      if (!sourceNode || !targetNode) return;

      const actualSourceId = sourceId;
      const actualTargetId = targetId;

      const existingDup = edges.find(
        (e) =>
          (e.source_node_id === actualSourceId && e.target_node_id === actualTargetId) ||
          (e.source_node_id === actualTargetId && e.target_node_id === actualSourceId)
      );
      if (existingDup) {
        showToast('These nodes are already connected.');
        return;
      }

      const newEdgeId = clientId('edge');
      const now = new Date().toISOString();
      const optimisticEdge = {
        id: newEdgeId,
        map_id: currentMap.id,
        source_node_id: actualSourceId,
        target_node_id: actualTargetId,
        kind: 'cross_link',
        sort_order: null,
        created_at: now
      };

      // Optimistically add edge immediately so UI responds in <1ms
      setEdges((prev) => [...prev, optimisticEdge]);
      pushUndoAction({
        type: 'CREATE_EDGE',
        mapId: currentMap.id,
        edge: optimisticEdge
      });
      showToast('Added cross-link', true);

      try {
        await persistEdgeCreation(currentMap.id, {
          id: newEdgeId,
          source_node_id: actualSourceId,
          target_node_id: actualTargetId,
          kind: 'cross_link',
          created_at: now,
          replaceExistingParent: false
        });
      } catch (err) {
        showToast(err.message || 'Could not save edge');
      }
    },
    [currentMap, edges, nodes, pushUndoAction, showToast, persistEdgeCreation, setEdges]
  );

  const handleDeleteEdge = useCallback(
    async (edgeId) => {
      if (!currentMap) return;
      const targetEdge = edges.find((e) => e.id === edgeId);
      if (!targetEdge) return;

      setEdges((prev) => compactSiblingOrders(prev.filter((e) => e.id !== edgeId)));
      pushUndoAction({
        type: 'DELETE_EDGE',
        mapId: currentMap.id,
        edge: { ...targetEdge }
      });
      showToast('Removed edge', true);

      try {
        await persistEdgeDeletion(currentMap.id, targetEdge);
      } catch (error) {
        showToast(error.message || 'Could not remove connection. Try again.');
      }
    },
    [currentMap, edges, pushUndoAction, showToast, persistEdgeDeletion, setEdges]
  );

  const handleUpdateEdgeLabel = (edgeId, label) => {
    if (!currentMap) return;
    const edge = hierarchySaveRef.current.graph(currentMap.id)?.edges.find((item) => item.id === edgeId);
    if (!edge || isHierarchy(edge) || (edge.label || '') === label) return;
    setEdges((current) => current.map((item) => item.id === edgeId ? { ...item, label } : item));
    pushUndoAction({ type: 'UPDATE_EDGE', mapId: currentMap.id, edgeId,
      beforePatch: { label: edge.label || '' }, afterPatch: { label } });
    persistEdgeCreation(currentMap.id, { ...edge, label }).then(acceptWriteResponse).catch(() => {});
  };

  const handleEditEdgeLabel = (edgeId) => {
    const edge = edges.find((item) => item.id === edgeId);
    if (!edge || isHierarchy(edge)) return;
    setAttachmentFocus(null);
    setSelectedNodeId(edge.source_node_id);
    setDetailNodeId(edge.source_node_id);
    setFocusEdgeId(edgeId);
    if (detailNodeId === edge.source_node_id) {
      const input = document.getElementById(`cross-link-label-${edgeId}`);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'nearest' });
    }
  };

  const restoreEdgeLabel = useCallback((entry, patch) => {
    const edge = hierarchySaveRef.current.graph(entry.mapId)?.edges.find((item) => item.id === entry.edgeId);
    if (!edge) return;
    setEdges((current) => current.map((item) => item.id === entry.edgeId ? { ...item, ...patch } : item));
    return persistEdgeCreation(entry.mapId, { ...edge, ...patch }, true).then(acceptWriteResponse);
  }, [persistEdgeCreation, acceptWriteResponse, hierarchySaveRef, setEdges]);

  // Request Node Deletion -> Opens Confirmation Modal
  const handleDeleteNode = useCallback(
    (nodeId) => {
      if (!currentMap) return;
      const target = nodes.find((n) => n.id === nodeId);
      if (!target) return;
      if (target.is_root || target.id === currentMap.root_node_id) {
        showToast('The root starting node cannot be deleted.');
        return;
      }
      setPendingDeleteNodeId(nodeId);
    },
    [currentMap, nodes, showToast, setPendingDeleteNodeId]
  );

  // Deletes an idea once the confirmation dialog allows it: alone, leaving the
  // ideas under it as separate branches, or with everything inside it.
  const handleExecuteConfirmedDelete = useCallback(
    async (nodeId, { withInside = false } = {}) => {
      setPendingDeleteNodeId(null);
      if (!currentMap || !nodeId) return;
      const mapId = currentMap.id;
      if (!nodeCreationsRef.current.has(nodeId) && !(await nodeSaveQueueRef.current.flushAll())) {
        showToast('Save pending edits before deleting this node. Use Retry saving.');
        return;
      }
      // Saving took time: delete what the project holds now.
      const graph = hierarchySaveRef.current.graph(mapId);
      const target = graph?.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      if (target.is_root || target.id === currentMap.root_node_id) {
        showToast('The root starting node cannot be deleted.');
        return;
      }
      const removed = new Set(withInside ? descendants(graph.edges, nodeId) : [nodeId]);
      const inside = graph.nodes.filter((n) => n.id !== nodeId && removed.has(n.id)).map((n) => ({ ...n }));
      const insideIds = inside.map((n) => n.id);
      const allowMissing = [nodeId, ...insideIds].map((id) => discardPendingNode(id, mapId)).some(Boolean);

      const touches = (e) => removed.has(e.source_node_id) || removed.has(e.target_node_id);
      const connectedEdges = graph.edges.filter(touches);
      const parentEdge = connectedEdges.find((e) => isHierarchy(e) && e.target_node_id === nodeId);
      const fallbackId = parentEdge ? parentEdge.source_node_id : currentMap.root_node_id;

      const undoable = canRestoreIdeas([target, ...inside]);
      const what = `Deleted "${target.label}"${inside.length ? ` and ${inside.length} inside it` : ''}`;
      const groupChanges = groupsAfterDeletion(graph.nodes, graph.edges, removed);
      if (undoable) {
        pushUndoAction(withGroupChanges({
          type: 'DELETE_NODE',
          mapId,
          node: { ...target },
          inside,
          edges: connectedEdges.map((e) => ({ ...e })),
          fallbackId
        }, groupChanges, what));
      }

      setNodes((prev) => applyGroupChanges(prev.filter((n) => !removed.has(n.id)), groupChanges));
      setEdges((prev) => compactSiblingOrders(prev.filter((e) => !touches(e))));
      if (removed.has(selectedNodeId)) setSelectedNodeId(fallbackId);
      if (removed.has(detailNodeId)) setDetailNodeId(null);
      showToast(undoable ? what : `${what}. Version history can bring it back.`, undoable);

      if (groupChanges.length) nodeSaveQueueRef.current.enqueueMany(mapId, groupChanges.map(({ nodeId: id, afterPatch }) => ({ id, patch: afterPatch })));

      try {
        const res = await persistNodeDeletion(mapId, nodeId, connectedEdges, { insideIds, allowMissing });
        if (res?.map) acceptSavedMap(res.map);
        acceptWriteResponse();
      } catch (err) {
        showToast(err.message);
      }
    },
    [currentMap, pushUndoAction, selectedNodeId, setSelectedNodeId, detailNodeId, showToast, acceptSavedMap, acceptWriteResponse, discardPendingNode, hierarchySaveRef, nodeCreationsRef, nodeSaveQueueRef, persistNodeDeletion, setDetailNodeId, setEdges, setNodes, setPendingDeleteNodeId]
  );

  // Saves a set of changes in one request, then shows it: the server may refuse
  // changes to something another tab edited, and then nothing happened. Returns
  // the changes that reverse it. replaces, for undo and redo, is what these put
  // back: an idea that has changed since is not overwritten.
  const saveChanges = useCallback(async (mapId, changes, { changesetId = randomId(), summary, reuseVersion = false, replaces } = {}) => {
    const epoch = accountEpochRef.current;
    if (!(await flushAllSaves())) throw new Error('Save or resolve your pending changes first. Nothing was changed.');
    const store = hierarchySaveRef.current;
    const before = store.graph(mapId);
    if (accountEpochRef.current !== epoch || !before) throw new Error('The project was closed. Nothing was changed.');
    const inverse = invertChanges(before, changes);
    const changed = replaces && changedSince(before, replaces);
    if (changed) throw Object.assign(new Error(`“${changed.label}” has changed since, so this step was skipped. Version history has the earlier text.`), { code: 'CHANGED_SINCE' });
    const payload = { ...changes, changesetId, summary, reuseVersion,
      updateNodes: changes.updateNodes.map((item) => ({ ...item, expectedRevision: nodeRevisionsRef.current.get(item.id) })) };
    if (new Blob([JSON.stringify(payload)]).size > MAX_CHANGES_BYTES) throw new Error('These changes are too large to save at once. Nothing was changed.');
    let reply;
    try { reply = await api.applyChanges(mapId, payload); }
    catch (error) {
      if (error.status !== 409 || accountEpochRef.current !== epoch) throw error;
      await refreshGraph(mapId).catch(() => {});
      throw new Error(`${error.message} Nothing was changed. The project now shows the latest version, so you can try again.`, { cause: error });
    }
    if (accountEpochRef.current !== epoch) return inverse;
    // What was typed while this saved keeps the revision it was made on, so the
    // idea's own save notices the overlap and asks.
    const queue = nodeSaveQueueRef.current;
    const keep = (node, current) => {
      if (!queue.hasNode(node.id)) nodeRevisionsRef.current.set(node.id, node.content_revision);
      return queue.overlay(current ? { ...node, x: current.x, y: current.y } : node);
    };
    const merged = mergeSavedChanges(store.graph(mapId), changes, reply, keep);
    store.editNodes(mapId, merged.nodes);
    store.editEdges(mapId, merged.edges);
    editingGroupsRef.current.clear();
    acceptWriteResponse({ map: reply.map });
    const removed = new Set(changes.deleteNodeIds);
    if (currentMapIdRef.current === mapId && removed.size) {
      const kept = (id) => removed.has(id) ? merged.nodes.find((node) => node.is_root)?.id ?? null : id;
      setSelectedNodeId(kept);
      setDetailNodeId((id) => removed.has(id) ? null : id);
    }
    return inverse;
  }, [accountEpochRef, flushAllSaves, hierarchySaveRef, nodeRevisionsRef, refreshGraph, nodeSaveQueueRef, editingGroupsRef, acceptWriteResponse, currentMapIdRef, setSelectedNodeId, setDetailNodeId]);

  // Brings back the chosen ideas from an earlier version (then, see
  // versionChanges.mjs) as one edit, and leaves everything else as it is.
  const handleRestoreChosen = async (then, chosen) => {
    const mapId = currentMap.id;
    const changes = restoreChosen(hierarchySaveRef.current.graph(mapId), then, chosen, currentMap.root_node_id);
    if (isEmptyChange(changes)) return;
    const count = changes.createNodes.length + changes.updateNodes.length;
    const summary = `Restored ${count} ${count === 1 ? 'idea' : 'ideas'} from version ${then.from}`;
    const inverse = await saveChanges(mapId, changes, { summary });
    const undoable = new Blob([JSON.stringify(inverse)]).size <= MAX_CHANGES_BYTES;
    if (undoable) pushUndoAction({ type: 'CHANGESET', mapId, summary, undo: inverse, redo: changes });
    showToast(summary, undoable);
    const [branch] = changes.createNodes;
    const first = branch || hierarchySaveRef.current.graph(mapId)?.nodes.find((node) => node.id === changes.updateNodes[0].id);
    if (!first || currentMapIdRef.current !== mapId) return;
    const parent = branch && changes.putEdges.find((edge) => isHierarchy(edge) && edge.target_node_id === branch.id)?.source_node_id;
    if (parent) setCollapsedBranches((collapsed) => revealAncestors(collapsed, parent, visibility.parents));
    setSelectedNodeId(first.id);
    centerOnWorldPoint(first.x, first.y);
  };

  // Draws the [[links]] in the notes, of one idea or of all, as cross-links.
  const handleDrawNoteLinks = async (nodeId = null) => {
    const mapId = currentMap.id;
    const graph = hierarchySaveRef.current.graph(mapId);
    const links = linksNotOnMap(graph.nodes, graph.edges, nodeId).slice(0, MAX_DRAWN_LINKS);
    if (!links.length) { showToast('Every link between your notes is on the map already.'); return; }
    const now = new Date().toISOString();
    const changes = { createNodes: [], updateNodes: [], deleteNodeIds: [], deleteEdgeIds: [], putEdges: links.map(({ from, to }) =>
      ({ id: clientId('edge'), source_node_id: from, target_node_id: to, kind: 'cross_link', label: '', sort_order: null, created_at: now })) };
    const summary = `Drew ${links.length} ${links.length === 1 ? 'link' : 'links'} from the notes on the map`;
    try {
      const inverse = await saveChanges(mapId, changes, { summary });
      pushUndoAction({ type: 'CHANGESET', mapId, summary, undo: inverse, redo: changes });
      showToast(summary, true);
    } catch (error) { showToast(error.message); }
  };

  // Applies a proposal the user approved to its project as it is now, as one
  // step to undo. proposal.id lets a second try recognize a first that worked.
  // A project that is not open is read again first; the server refuses one that
  // is not this account's.
  const handleApplyProposal = async (proposal, { select = true } = {}) => {
    if (!currentMap) return;
    const mapId = proposal.projectId;
    const epoch = accountEpochRef.current;
    if (!(await flushAllSaves())) throw new Error('Save or resolve your pending changes first. Nothing was changed.');
    let map = currentMap;
    if (mapId !== currentMap.id) {
      try { map = await refreshGraph(mapId); }
      catch (error) {
        throw error.status === 404 ? new Error(`The project “${proposal.projectTitle}” is no longer available. Nothing was changed.`, { cause: error }) : error;
      }
      if (accountEpochRef.current !== epoch) throw new Error('Your session changed. Nothing was changed.');
    }
    const graph = hierarchySaveRef.current.graph(mapId);
    const state = settled(applyOperations(startState({ map, ...graph, showThumbnails }), proposal.operations));
    const changes = compileChanges(graph, state);
    const planned = compileMoves(graph, state).after;
    if (isEmptyChange(changes) && !planned.length) return;
    const done = summarizeChanges(proposal.preview, { done: true });
    const summary = `Lena: ${done}`;
    const inverse = isEmptyChange(changes) ? null : await saveChanges(mapId, changes, { changesetId: proposal.id, summary });
    if (accountEpochRef.current !== epoch) return;
    // Saving took time: cards may have been dragged or deleted since, or the project closed.
    const present = new Map((hierarchySaveRef.current.graph(mapId)?.nodes || []).map((node) => [node.id, node]));
    const after = planned.filter(({ id }) => present.has(id));
    const before = after.map(({ id }) => ({ id, x: present.get(id).x, y: present.get(id).y }));
    if (after.length) {
      const target = new Map(after.map((position) => [position.id, position]));
      hierarchySaveRef.current.editNodes(mapId, (rows) => rows.map((node) => target.has(node.id) ? { ...node, x: target.get(node.id).x, y: target.get(node.id).y } : node));
      savePositions(mapId, after).catch(() => showToast('Layout is not saved. Keep this tab open and use Retry saving.'));
    }
    // Undo sends what the changes replaced, which can be longer than they are.
    const undoable = !inverse || new Blob([JSON.stringify(inverse)]).size <= MAX_CHANGES_BYTES;
    if (undoable) {
      pushUndoAction(inverse ? { type: 'CHANGESET', mapId, summary, undo: inverse, redo: changes, ...(after.length && { moves: { before, after } }) }
        : { type: 'MOVE_NODES', mapId, beforePositions: before, afterPositions: after });
    }
    // The project may not be the one on screen. Undo waits until it is open.
    const shown = currentMapIdRef.current === mapId;
    const where = shown ? done : `${done} in “${map.title}”`;
    showToast(undoable ? where : `${where}. Version history can bring the old version back.`, undoable && shown);
    if (!shown || mapId !== currentMap.id) return;
    const { created } = state;
    const branches = state.edges.filter((edge) => isHierarchy(edge) && created.has(edge.target_node_id) && !created.has(edge.source_node_id));
    const reveal = (collapsed) => branches.reduce((open, edge) => revealAncestors(open, edge.source_node_id, visibility.parents), collapsed);
    if (branches.length) {
      setCollapsedBranches(reveal);
      pulseNode(branches[0].target_node_id);
    }
    if (!select) return;
    if (branches.length) setSelectedNodeId(branches[0].target_node_id);
    if (proposal.preview.layout) {
      const nodes = [...state.nodes.values()];
      const { visibleIds } = branchVisibility(nodes, state.edges, reveal(collapsedBranches));
      const changed = new Set([...created, ...after.map(({ id }) => id)]);
      const whole = proposal.operations.some((operation) => operation.type === 'arrange' && !operation.ids);
      fitMapOverview(nodes.filter((node) => (whole || changed.has(node.id)) && visibleIds.has(node.id)));
    } else if (branches.length) {
      const { x, y } = state.nodes.get(branches[0].target_node_id);
      centerOnWorldPoint(x, y);
    }
  };

  // Arrange either the rendered view or the complete map (undoable).
  const handleAutoLayout = useCallback(
    async (mode = 'bilateral', scope = 'current') => {
      if (!currentMap || nodes.length === 0) return;
      if (scope === 'branch' && !nodes.some((node) => node.id === selectedNodeId)) return;
      const organized = scope === 'whole'
        ? computeAutoLayout(nodes, edges, mode, showThumbnails)
        : scope === 'branch'
        ? layoutCurrentView(nodes, edges, new Set(descendants(edges, selectedNodeId)), mode, selectedNodeId, showThumbnails)
        : layoutCurrentView(nodes, edges, visibility.visibleIds, mode, null, showThumbnails);
      const previous = new Map(nodes.map((node) => [node.id, node]));
      const afterPositions = organized.filter((node) => {
        const before = previous.get(node.id);
        return before.x !== node.x || before.y !== node.y;
      }).map(({ id, x, y }) => ({ id, x, y }));
      if (!afterPositions.length) return;
      const movedIds = new Set(afterPositions.map((node) => node.id));
      const beforePositions = nodes.filter((node) => movedIds.has(node.id)).map(({ id, x, y }) => ({ id, x, y }));

      pushUndoAction({
        type: 'MOVE_NODES',
        mapId: currentMap.id,
        beforePositions,
        afterPositions
      });

      setNodes(organized);
      fitMapOverview(organized.filter((node) => visibility.visibleIds.has(node.id)));

      try {
        await savePositions(currentMap.id, afterPositions);
        showToast(LAYOUT_MODES.find((layout) => layout.id === mode).applied, true);
      } catch (error) {
        showToast('Layout is not saved. Keep this tab open and use Retry saving.');
      }
    },
    [currentMap, nodes, edges, showThumbnails, selectedNodeId, visibility.visibleIds, pushUndoAction, fitMapOverview, savePositions, showToast, setNodes]
  );

  return {
    handleAddChildNode,
    handleAddSiblingNode,
    handleUpdateNode,
    handleAttachImage,
    handleAttachFile,
    handleMoveBranch,
    restoreBranchMove,
    handleCommitInlineEdit,
    discardPendingNode,
    handleCancelInlineEdit,
    handleToggleStar,
    handleResizeNodeLive,
    handleCommitNodeResize,
    handleCommitMovedNodes,
    handleCreateOrReparentEdge,
    handleDeleteEdge,
    handleUpdateEdgeLabel,
    handleEditEdgeLabel,
    restoreEdgeLabel,
    handleDeleteNode,
    handleExecuteConfirmedDelete,
    saveChanges,
    handleApplyProposal,
    handleRestoreChosen,
    handleDrawNoteLinks,
    handleAutoLayout
  };
}
