import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mergeDetailPanelSize, readDetailPanelSize, writeDetailPanelSize } from './detailPanelSize.mjs';
import { readPreference, writePreference } from './preferences.mjs';

export const WORKSPACE_VIEWS = Object.freeze(['mindmap', 'notes']);

// Whether the account was last in its notes, under the key (and 'maps'/'notes'
// values) used when notes were a separate workspace, so returning writers come
// back to their notes. Mind map is not remembered.
const readNotesPreference = (key) => readPreference(key) === 'notes';
const readThumbnailPreference = (key) => readPreference(key) !== 'false';

// Transient workspace UI: panels, drawers, view mode and inline editing. None of
// this is graph content, so it stays independent from save and history state.
export default function useWorkspaceUi({ user, focusWorkspace }) {
  const thumbnailKey = user?.id ? `turbo_thumbnails:${user.id}` : null;
  const [thumbnailPreference, setThumbnailPreference] = useState(null);
  const showThumbnails = thumbnailPreference?.key === thumbnailKey ? thumbnailPreference.value
    : readThumbnailPreference(thumbnailKey);
  const thumbnailsRef = useRef(showThumbnails);
  thumbnailsRef.current = showThumbnails;
  const toggleThumbnails = () => {
    const value = !showThumbnails;
    writePreference(thumbnailKey, value);
    setThumbnailPreference({ key: thumbnailKey, value });
  };

  const [editingNodeId, setEditingNodeId] = useState(null);
  const [detailNodeId, setDetailNodeId] = useState(null);
  // The formatting panel for the selected ideas (workspace.selectedNodeIds).
  const [formatPanelOpen, setFormatPanelOpen] = useState(false);
  // Taps and clicks add ideas to the selection or take them out, as Shift does.
  const [selectMode, setSelectMode] = useState(false);
  const [attachmentFocus, setAttachmentFocus] = useState(null);
  const [isDetailMaximized, setIsDetailMaximized] = useState(false);
  const [detailPanelSize, setDetailPanelSize] = useState(() => readDetailPanelSize());
  const [pulsingNodeId, setPulsingNodeId] = useState(null);
  const [starredOnlyFilter, setStarredOnlyFilter] = useState(false);
  const [routingStyle, setRoutingStyle] = useState('bundled');
  const [focusEdgeId, setFocusEdgeId] = useState(null);
  const viewKey = user?.id ? `turbo_app_mode:${user.id}` : null;
  const [viewChoice, setViewChoice] = useState(null);
  const workspaceView = viewChoice?.key === viewKey ? viewChoice.value : (readNotesPreference(viewKey) ? 'notes' : 'mindmap');
  const setWorkspaceView = useCallback((value) => {
    if (!WORKSPACE_VIEWS.includes(value)) return;
    writePreference(viewKey, value === 'notes' ? 'notes' : 'maps');
    setViewChoice({ key: viewKey, value });
  }, [viewKey]);
  const mindMapViewRef = useRef(null);
  const notesOpen = workspaceView === 'notes';
  const notesOpenRef = useRef(notesOpen);
  notesOpenRef.current = notesOpen;

  // Projects moved from a sidebar into the top bar's switcher; forget its old setting.
  useEffect(() => { writePreference('turbo_sidebar_visible', null); }, []);

  useEffect(() => { writeDetailPanelSize(detailPanelSize); }, [detailPanelSize]);
  const resizeDetailPanel = useCallback((patch) => {
    setDetailPanelSize((size) => mergeDetailPanelSize(size, patch));
  }, []);

  const viewShortcutFocusRef = useRef(false);
  const handleWorkspaceViewChange = useCallback((view, { focus = false } = {}) => {
    viewShortcutFocusRef.current = focus;
    setWorkspaceView(view);
    setDetailNodeId(null);
    setIsDetailMaximized(false);
  }, [setWorkspaceView]);
  useLayoutEffect(() => {
    if (!viewShortcutFocusRef.current) return;
    viewShortcutFocusRef.current = false;
    focusWorkspace();
  }, [workspaceView, focusWorkspace]);

  const detailCloseFocusRef = useRef(false);
  useLayoutEffect(() => {
    if (!detailCloseFocusRef.current || detailNodeId) return;
    detailCloseFocusRef.current = false;
    // Restore in the close commit. A later animation frame could steal focus
    // from a control the user has already chosen for their next action.
    focusWorkspace();
  }, [detailNodeId, focusWorkspace]);

  const pulseNode = useCallback((nodeId) => {
    setPulsingNodeId(nodeId);
    setTimeout(() => {
      setPulsingNodeId((curr) => (curr === nodeId ? null : curr));
    }, 1500);
  }, []);

  return {
    showThumbnails,
    thumbnailsRef,
    toggleThumbnails,
    editingNodeId, setEditingNodeId,
    detailNodeId, setDetailNodeId,
    formatPanelOpen, setFormatPanelOpen,
    selectMode, setSelectMode,
    attachmentFocus, setAttachmentFocus,
    isDetailMaximized, setIsDetailMaximized,
    detailPanelSize, resizeDetailPanel,
    pulsingNodeId, pulseNode,
    starredOnlyFilter, setStarredOnlyFilter,
    routingStyle, setRoutingStyle,
    focusEdgeId, setFocusEdgeId,
    workspaceView, notesOpen, notesOpenRef,
    mindMapViewRef,
    handleWorkspaceViewChange,
    detailCloseFocusRef
  };
}
