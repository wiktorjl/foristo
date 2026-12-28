import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { branchVisibility, revealAncestors } from './branchVisibility.mjs';
import { findArrowNavigationTarget } from './spatialNavigation.mjs';
import { extendSelection } from './ideaSelection.mjs';

// Moves the selection to a chosen idea, the last edited one, the root, or
// along an arrow key, expanding collapsed ancestors when needed without
// mutating map content.
export default function useBranchFocus({ workspace, ui, camera, nodes, edges, showToast }) {
  const {
    currentMap, collapsedBranches, setCollapsedBranches, selectedNodeId, setSelectedNodeId, selectedNodeIds, setSelection,
    mapRequestRef, containerRef
  } = workspace;
  const {
    detailNodeId, setDetailNodeId, setEditingNodeId, setIsDetailMaximized,
    setFocusEdgeId, pulseNode, notesOpen
  } = ui;
  const { cameraStore, centerOnWorldPoint } = camera;

  const [pendingNavigation, setPendingNavigation] = useState(null);
  const navigationRequestRef = useRef(0);
  const navigationFocusRef = useRef(null);
  // The part of the map in view before a jump, for Back (useNavigationHistory).
  const leavingCameraRef = useRef(null);

  const visibility = useMemo(() => branchVisibility(nodes, edges, collapsedBranches), [nodes, edges, collapsedBranches]);

  // All explicit idea navigation uses the same minimal reveal path. Keep view
  // changes separate from graph mutations and content undo/history.
  const revealAndSelectNode = useCallback((nodeId, options = {}) => {
    mapRequestRef.current += 1;
    const requestId = ++navigationRequestRef.current;
    navigationFocusRef.current = null;
    const target = nodes.find((node) => node.id === nodeId);
    if (!target) {
      showToast('This idea is no longer available.');
      return false;
    }
    // A target branch keeps its own disclosure state, as do unrelated branches.
    // Notes opens the idea in its own list and leaves the map's branches alone.
    if (nodeId !== selectedNodeId) leavingCameraRef.current = cameraStore.getSnapshot();
    const revealed = notesOpen && !options.openDetails ? collapsedBranches
      : revealAncestors(collapsedBranches, visibility.parents.get(nodeId), visibility.parents);
    setCollapsedBranches(revealed);
    setSelectedNodeId(nodeId);
    setFocusEdgeId(null);
    setDetailNodeId(options.openDetails || detailNodeId ? nodeId : null);
    setEditingNodeId(null);
    if (!options.openDetails) setIsDetailMaximized(false);
    pulseNode(nodeId);
    if (revealed.size < collapsedBranches.size) showToast(`Expanded branches to show "${target.label}".`);
    else if (options.message) showToast(options.message);
    centerOnWorldPoint(target.x, target.y, options.zoom ?? Math.max(cameraStore.getSnapshot().zoom, 0.95), Boolean(options.openDetails || detailNodeId));
    if (options.focusWorkspace !== false && !options.openDetails) {
      navigationFocusRef.current = { requestId, mapId: currentMap?.id, nodeId };
    }
    return true;
  }, [nodes, visibility.parents, collapsedBranches, setCollapsedBranches, setSelectedNodeId, setFocusEdgeId, setDetailNodeId, setEditingNodeId, setIsDetailMaximized, detailNodeId, pulseNode, showToast, currentMap?.id, centerOnWorldPoint, cameraStore, mapRequestRef, notesOpen, selectedNodeId]);

  // Hand focus over in the commit that reveals the target. A deferred callback
  // could steal it from the next control the user has already chosen.
  useLayoutEffect(() => {
    const pending = navigationFocusRef.current;
    navigationFocusRef.current = null;
    if (!pending || pending.requestId !== navigationRequestRef.current || pending.mapId !== currentMap?.id
      || pending.nodeId !== selectedNodeId || !visibility.visibleIds.has(pending.nodeId)) return;
    containerRef.current?.focus({ preventScroll: true });
  }, [selectedNodeId, visibility, currentMap?.id, containerRef]);

  useEffect(() => {
    if (!pendingNavigation || pendingNavigation.mapId !== currentMap?.id) return;
    setPendingNavigation(null);
    revealAndSelectNode(pendingNavigation.nodeId, pendingNavigation);
  }, [pendingNavigation, currentMap?.id, revealAndSelectNode]);

  // The idea Jump to last edited starts from.
  const lastEditedNode = useMemo(() => {
    if (!currentMap || !nodes.length) return null;
    return (
      nodes.find((n) => n.id === currentMap.last_edited_node_id) ||
      nodes.find((n) => n.is_root) ||
      nodes[0]
    );
  }, [currentMap, nodes]);

  const handleJumpToLastEdited = useCallback(() => {
    if (!lastEditedNode) return;
    revealAndSelectNode(lastEditedNode.id, { zoom: Math.max(cameraStore.getSnapshot().zoom, 0.98),
      message: `Focused last edited: "${lastEditedNode.label}"` });
  }, [cameraStore, lastEditedNode, revealAndSelectNode]);

  const handleCenterRoot = useCallback(() => {
    const root =
      nodes.find((n) => n.is_root) ||
      nodes.find((n) => n.id === currentMap?.root_node_id) ||
      nodes[0];
    if (!root) return;
    revealAndSelectNode(root.id, { zoom: 1.0 });
  }, [currentMap?.root_node_id, nodes, revealAndSelectNode]);

  const handleFocusNode = useCallback(
    (nodeId, openDetails = false) => revealAndSelectNode(nodeId, { openDetails }),
    [revealAndSelectNode]
  );

  // Arrow keys move to the nearest visible idea in that direction, preferring
  // siblings and connected ideas (spatialNavigation.mjs). With extend they add
  // that idea to the selection.
  const navigateByArrowKey = useCallback(
    (direction, extend = false) => {
      const { nodes, edges } = visibility;
      if (!nodes || nodes.length === 0) return;

      const current =
        nodes.find((n) => n.id === selectedNodeId) ||
        nodes.find((n) => n.id === currentMap?.last_edited_node_id) ||
        nodes.find((n) => n.is_root) ||
        nodes[0];

      const target = findArrowNavigationTarget(nodes, edges, current, direction);
      if (!target) return;
      if (extend) {
        const next = extendSelection(selectedNodeIds, selectedNodeId, target.id);
        setSelection(next.ids, next.primaryId);
      } else setSelectedNodeId(target.id);
      if (detailNodeId) setDetailNodeId(target.id);
      centerOnWorldPoint(target.x, target.y);
    },
    [visibility, setSelectedNodeId, selectedNodeIds, setSelection, detailNodeId, centerOnWorldPoint, selectedNodeId, currentMap?.last_edited_node_id, setDetailNodeId]
  );

  return {
    pendingNavigation, setPendingNavigation,
    visibility,
    navigationRequestRef, navigationFocusRef, leavingCameraRef,
    revealAndSelectNode,
    lastEditedNode, handleJumpToLastEdited, handleCenterRoot, handleFocusNode, navigateByArrowKey
  };
}
