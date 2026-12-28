import { useCallback, useEffect, useRef } from 'react';
import { revealAncestors } from './branchVisibility.mjs';
import { isMobileLayout } from './responsiveLayout.mjs';
import { hasKeyboardScope } from './keyboardScope.mjs';

const isEditing = (element) => Boolean(element?.isContentEditable || element?.closest?.('input, textarea, select'));

// Makes the browser's Back and Forward move between the ideas that were jumped
// to (from Find, a link, the task list), the notes that were open, the projects
// and the two views, instead of leaving the app. Choosing a card that is already
// on screen is no jump: Back returns to the idea and the part of the map that
// were in view before the last one.
//
// Each step is an entry in the browser's history: { step, account, mapId, nodeId,
// view, details, camera }. An entry is completed only when it is left, so moving
// along the map writes nothing.
export default function useNavigationHistory({ workspace, ui, camera, focus, nodes, loadMap, showToast }) {
  const { user, currentMap, selectedNodeId, setSelectedNodeId, setCollapsedBranches } = workspace;
  const { workspaceView, handleWorkspaceViewChange, detailNodeId, setDetailNodeId, setEditingNodeId, setFocusEdgeId } = ui;
  const { cameraStore, setCamera, centerOnWorldPoint } = camera;
  const { visibility, pendingNavigation, leavingCameraRef } = focus;
  const account = user?.id;
  const mapId = currentMap?.id;
  const details = Boolean(detailNodeId);

  const stepRef = useRef(Number(window.history.state?.place?.step) || 0);
  const placeRef = useRef(null);
  // The place Back is on its way to, until it is on screen.
  const targetRef = useRef(null);

  // Signing out and in again starts over.
  useEffect(() => { placeRef.current = null; targetRef.current = null; }, [account]);

  useEffect(() => {
    if (!account || !mapId || !selectedNodeId || pendingNavigation?.mapId === mapId) return;
    const next = { account, mapId, nodeId: selectedNodeId, view: workspaceView, details };
    const jumpedFrom = leavingCameraRef.current;
    leavingCameraRef.current = null;
    const target = targetRef.current;
    if (target) {
      if (target.mapId === mapId) targetRef.current = null;
      placeRef.current = next;
      return;
    }
    const left = placeRef.current;
    placeRef.current = next;
    if (!left) return;
    const sameMap = left.mapId === mapId;
    const moved = !sameMap || left.view !== workspaceView
      || (left.nodeId !== selectedNodeId && (jumpedFrom || workspaceView === 'notes'))
      // On a phone the details cover the map, so Back closes them.
      || (details && !left.details && isMobileLayout());
    if (!moved) return;
    window.history.replaceState({ place: { ...left, step: stepRef.current, camera: sameMap ? jumpedFrom || cameraStore.getSnapshot() : null } }, '');
    stepRef.current += 1;
    window.history.pushState({ place: { ...next, step: stepRef.current } }, '');
  }, [account, mapId, selectedNodeId, workspaceView, details, pendingNavigation, leavingCameraRef, cameraStore]);

  const restoreRef = useRef(null);
  restoreRef.current = async (place, back) => {
    const goOn = () => { if (back && place.step > 0) window.history.back(); };
    if (place.mapId !== mapId) {
      targetRef.current = place;
      if (place.view !== workspaceView) handleWorkspaceViewChange(place.view);
      if (!await loadMap(place.mapId, { focusNodeId: place.nodeId, openDetails: place.details })) targetRef.current = null;
      return;
    }
    const now = placeRef.current;
    const node = nodes.find((item) => item.id === place.nodeId);
    // Skip ideas deleted since, and places that look like the one on screen.
    if (!node) { if (back && place.step > 0) goOn(); else showToast('This idea is no longer available.'); return; }
    if (now?.nodeId === place.nodeId && now.view === place.view && now.details === place.details && !place.camera) { goOn(); return; }
    if (now?.nodeId !== place.nodeId) targetRef.current = place;
    if (place.view !== workspaceView) handleWorkspaceViewChange(place.view);
    setCollapsedBranches((current) => revealAncestors(current, visibility.parents.get(node.id), visibility.parents));
    setSelectedNodeId(node.id);
    setFocusEdgeId(null);
    setEditingNodeId(null);
    setDetailNodeId(place.details ? node.id : null);
    placeRef.current = { account, mapId, nodeId: node.id, view: place.view, details: place.details };
    if (place.camera) setCamera(place.camera);
    else centerOnWorldPoint(node.x, node.y, null, place.details);
  };

  useEffect(() => {
    if (!account) return undefined;
    const onPopState = (event) => {
      const place = event.state?.place;
      if (!place || place.account !== account) return;
      const back = place.step < stepRef.current;
      stepRef.current = place.step;
      void restoreRef.current(place, back);
    };
    // Browsers have these keys already; the desktop app does not.
    const onKeyDown = (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || isEditing(event.target) || hasKeyboardScope('modal')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'ArrowRight') window.history.forward();
      else if (stepRef.current > 0) window.history.back();
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [account]);

  return {
    canGoBack: useCallback(() => stepRef.current > 0, []),
    goBack: useCallback(() => window.history.back(), [])
  };
}
