import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { flushSync } from 'react-dom';
import LenaPanel from './components/LenaPanel';
import AuthScreen from './components/AuthScreen';
import SessionUnavailable from './components/SessionUnavailable';
import TopBar from './components/TopBar';
import DeleteProjectDialog from './components/DeleteProjectDialog';
import DeleteNodeDialog from './components/DeleteNodeDialog';
import MindMapCanvas from './components/MindMapCanvas';
import NodeDetailPanel from './components/NodeDetailPanel';
import SaveNotices from './components/SaveNotices';
import WorkspaceDialogs from './components/WorkspaceDialogs';
import ImageViewer from './components/ImageViewer';
import { ImageWorkspace, ImageUploadNotice } from './components/NodeImages';
import CanvasControls from './components/CanvasControls';
import IdeaMenu from './components/IdeaMenu';
import SelectionToolbar from './components/SelectionToolbar';
import MoveIdeasDialog from './components/MoveIdeasDialog';
import FormatWindow from './components/FormatWindow';
import CommandPalette from './components/CommandPalette';
import { ArrowLeft, ImageDown, LayoutGrid, Link2, ListChecks, ListTree, Play, Plus } from 'lucide-react';
import useTheme from './utils/useTheme';
import useUiSettings from './utils/useUiSettings';
import useKeyboardInset from './utils/useKeyboardInset';
import './saveNotices.css';
import { detailPanelStyle } from './utils/detailPanelSize.mjs';
import { brand } from '../shared/branding.mjs';
import { LAYOUT_MODES } from './utils/layoutModes.mjs';
import { nearestVisibleAncestor, collapseAtLevel, revealAncestors } from './utils/branchVisibility.mjs';
import { descendants } from '../shared/hierarchy.mjs';
import { canRestoreIdeas } from './utils/nodeContentUndo.mjs';
import useNoteDraftRecovery from './utils/useNoteDraftRecovery';
import useToast from './utils/useToast';
import useUndoStacks from './utils/useUndoStacks';
import useWorkspaceDialogs from './utils/useWorkspaceDialogs';
import useNavigationHistory from './utils/useNavigationHistory';
import useWorkspacePersistence from './utils/useWorkspacePersistence';
import useBranchFocus from './utils/useBranchFocus';
import useGraphActions from './utils/useGraphActions';
import useAICanvas from './utils/useAICanvas';
import useBulkActions from './utils/useBulkActions';
import useIdeaActions from './utils/useIdeaActions';
import useIdeaGroups from './utils/useIdeaGroups';
import useSelectionActions from './utils/useSelectionActions';
import { ALIGN_ACTIONS } from './utils/alignActions';
import { branchesOf } from './utils/ideaSelection.mjs';
import useFormatting from './utils/useFormatting';
import useIdeaClipboard from './utils/useIdeaClipboard';
import useHistoryController from './utils/useHistoryController';
import useKeyboardShortcuts from './utils/useKeyboardShortcuts';
import useMapController from './utils/useMapController';
import useTemplateActions from './utils/useTemplateActions';
import useOfflineCopy from './utils/useOfflineCopy';
import useSession from './utils/useSession';
import useWorkspaceState from './utils/useWorkspaceState';
import useWorkspaceUi from './utils/useWorkspaceUi';
import { clearAssetUrlCache } from './utils/assetUrls';
import useMapCamera from './utils/useMapCamera';
import { createSaveRecovery } from './utils/saveRecovery';
import { createTourEditing } from './utils/tourEditing';

// The notes editor (CodeMirror) loads only when someone opens a project's notes.
const NotesWorkspace = lazy(() => import('./components/notes/NotesWorkspace'));

const EMPTY_ROWS = Object.freeze([]);
const EMPTY_SET = new Set();

// App is the composition root. Shared state, durable saves, project
// navigation, graph edits, history, keyboard commands, the camera and
// transient UI state live in their own hooks. Each hook receives the results
// of the hooks it builds on whole (workspace, persistence, ui, dialogs, undo,
// camera, focus, graphActions, ...), so this component only chooses what to
// render and how those parts connect.
export default function App() {
  const { theme, selectTheme, preferenceSaved } = useTheme();
  const { uiSettings, uiSettingsSaved, updateUiSettings, applyPreset, resetUiSettings } = useUiSettings(theme);
  const toast = useToast();
  const { toastMessage, toastCanUndo, toastTidyIds, showToast } = toast;
  const undo = useUndoStacks();
  const { writeUndoStacks, dropUndoEntries } = undo;
  const dialogs = useWorkspaceDialogs();
  const {
    pendingDeleteNodeId, setPendingDeleteNodeId,
    pendingDeleteIds, setPendingDeleteIds,
    movingIds, setMovingIds,
    pendingDeleteMap, setPendingDeleteMap,
    historyMap, setHistoryMap,
    projectTransfer, setProjectTransfer,
    templateDialog, setTemplateDialog,
    visualExport, setVisualExport,
    tourMapId, setTourMapId,
    presentingMapId, setPresentingMapId,
    tasksMapId, setTasksMapId,
    cmdPaletteOpen, setCmdPaletteOpen,
    showShortcutsModal, setShowShortcutsModal,
    aiSetupRequest, setAISetupRequest,
    resetDialogs
  } = dialogs;
  const workspace = useWorkspaceState();
  const {
    user, accountIdRef, authChecked, allowSignups,
    mapRecords, setMaps, mapsRef, currentMap, setCurrentMap, currentMapIdRef, mapRequestRef,
    selectedNodeId, setSelectedNodeId, selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches, workspaceError, setWorkspaceError,
    containerRef, workspaceRef, focusWorkspace
  } = workspace;

  useKeyboardInset();
  const [lenaOpen, setLenaOpen] = useState(false);
  // The canvas's action for linking an idea to the next one tapped.
  const startLinkRef = useRef(null);
  // Asks the top bar to open its project switcher ({ mode: 'find' | 'create' }).
  const [projectMenuRequest, setProjectMenuRequest] = useState(null);

  const persistence = useWorkspacePersistence({ workspace, showToast, dropUndoEntries });
  const {
    hierarchySaveRef, workspaceGraphs, structuralSaveStates, nodeSaveStates, nodeSaveQueueRef, editingGroupsRef,
    draftCreationsRef, getSaveLifecycle, retrySaving, reloadAfterSaving, reloadFromServer, prepareVersionHistory,
    retainedDrafts, recoveryError, newBuildId
  } = persistence;

  const maps = useMemo(() => mapRecords.map((map) => {
    const graph = workspaceGraphs.graphs.get(map.id);
    return graph?.nodes.length ? { ...map, node_count: graph.nodes.length,
      edge_count: graph.edges.length, starred_count: graph.nodes.filter((node) => node.is_starred).length,
      last_edited_node_label: graph.nodes.find((node) => node.id === map.last_edited_node_id)?.label,
      root_node_label: graph.nodes.find((node) => node.id === map.root_node_id)?.label } : map;
  }), [mapRecords, workspaceGraphs]);
  // Only the open finder searches every loaded idea; edits and drags elsewhere
  // must not copy the whole workspace on each render.
  const allNodes = useMemo(() => cmdPaletteOpen ? maps.flatMap((map) =>
    (workspaceGraphs.graphs.get(map.id)?.nodes || []).map((node) => ({ ...node, map_title: map.title }))) : EMPTY_ROWS,
  [cmdPaletteOpen, maps, workspaceGraphs]);
  const graph = workspaceGraphs.graphs.get(currentMap?.id);
  const nodes = graph?.nodes || EMPTY_ROWS;
  const edges = graph?.edges || EMPTY_ROWS;
  const setNodes = useCallback((update) => hierarchySaveRef.current.editNodes(currentMapIdRef.current, update), [hierarchySaveRef, currentMapIdRef]);
  const setEdges = useCallback((update) => hierarchySaveRef.current.editEdges(currentMapIdRef.current, update), [hierarchySaveRef, currentMapIdRef]);
  // Graph changes accompany every draft and queued structural edit, so these
  // derived lists only need rebuilding when their dialog is open.
  const tourNodes = useMemo(() => currentMap?.id && [tourMapId, presentingMapId].includes(currentMap.id)
    ? nodes.filter((node) => !draftCreationsRef.current.has(node.id)) : EMPTY_ROWS,
  [tourMapId, presentingMapId, currentMap?.id, nodes, draftCreationsRef]);
  const pendingNodeIds = useMemo(() => {
    // The queues behind these refs report through these states.
    void structuralSaveStates;
    void workspaceGraphs;
    return cmdPaletteOpen ? new Set([...Object.keys(nodeSaveStates), ...draftCreationsRef.current.keys(),
    ...hierarchySaveRef.current.records().flatMap((record) => record.operations.flatMap((operation) => operation.resources
      .filter((resource) => resource.startsWith('node:')).map((resource) => resource.slice(5))))]) : EMPTY_SET;
  }, [cmdPaletteOpen, nodeSaveStates, structuralSaveStates, workspaceGraphs, draftCreationsRef, hierarchySaveRef]);

  const ui = useWorkspaceUi({ user, focusWorkspace });
  const {
    showThumbnails, toggleThumbnails,
    editingNodeId, setEditingNodeId,
    detailNodeId, setDetailNodeId,
    formatPanelOpen, setFormatPanelOpen,
    attachmentFocus, setAttachmentFocus,
    isDetailMaximized, setIsDetailMaximized,
    detailPanelSize, resizeDetailPanel,
    pulsingNodeId,
    starredOnlyFilter, setStarredOnlyFilter,
    routingStyle, setRoutingStyle,
    focusEdgeId, setFocusEdgeId,
    selectMode,
    workspaceView, notesOpen,
    mindMapViewRef,
    handleWorkspaceViewChange,
    detailCloseFocusRef
  } = ui;

  // The ideas shown on the map, which fitting the view frames by default.
  const visibleNodesRef = useRef(EMPTY_ROWS);
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const camera = useMapCamera({ workspace, ui, visibleNodesRef, edgesRef });
  const { cameraStore, setCamera, switchCameraView, centerOnWorldPoint, fitMapOverview } = camera;

  const focus = useBranchFocus({ workspace, ui, camera, nodes, edges, showToast });
  const {
    pendingNavigation, setPendingNavigation,
    visibility,
    navigationRequestRef, lastEditedNode, handleJumpToLastEdited, handleCenterRoot, handleFocusNode
  } = focus;
  visibleNodesRef.current = visibility.nodes;
  const aiCanvas = useAICanvas({ workspace, ui, camera, focus });

  const toggleBranch = useCallback((nodeId) => {
    setCollapsedBranches((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, [setCollapsedBranches]);
  const setScopeCollapsed = useCallback((collapsed) => {
    setCollapsedBranches((current) => new Set([
      ...[...current].filter((id) => !visibility.scopeIds.has(id)), ...collapsed
    ]));
  }, [setCollapsedBranches, visibility.scopeIds]);

  // Called on every keystroke; keep the same records while nothing they show
  // changes, so the project list and its subscribers do not re-render.
  const markMapLastEdited = useCallback((nodeId, labelText) => {
    setCurrentMap((prev) =>
      prev && prev.last_edited_node_id !== nodeId ? { ...prev, last_edited_node_id: nodeId } : prev
    );
    setMaps((prev) => {
      let changed = false;
      const next = prev.map((m) => {
        const label = labelText || m.last_edited_node_label;
        if (m.id !== currentMap?.id || (m.last_edited_node_id === nodeId && m.last_edited_node_label === label)) return m;
        changed = true;
        return { ...m, last_edited_node_id: nodeId, last_edited_node_label: label };
      });
      return changed ? next : prev;
    });
  }, [currentMap?.id, setCurrentMap, setMaps]);

  // Notes takes the place of the map while a project is open.
  const showNotes = notesOpen && Boolean(currentMap);

  const graphActions = useGraphActions({ workspace, persistence, ui, dialogs, undo, camera, focus,
    nodes, edges, setNodes, setEdges, showToast, markMapLastEdited });
  const {
    handleAddChildNode, handleAddSiblingNode, handleUpdateNode, handleAttachImage,
    handleAttachFile, handleMoveBranch, handleCommitInlineEdit, handleCancelInlineEdit, handleToggleStar,
    handleResizeNodeLive, handleCommitNodeResize, handleCommitMovedNodes, handleCreateOrReparentEdge,
    handleDeleteEdge, handleUpdateEdgeLabel, handleEditEdgeLabel, handleDeleteNode, handleExecuteConfirmedDelete,
    handleAutoLayout
  } = graphActions;

  const bulkActions = useBulkActions({ workspace, persistence, ui, undo, graphActions, showToast, markMapLastEdited });
  const clipboard = useIdeaClipboard({ workspace, persistence, ui, undo, camera, bulkActions, showToast });

  const formatting = useFormatting({ workspace, bulkActions, nodes, theme, showToast });
  const { withPreview } = formatting;
  const shownNodes = useMemo(() => withPreview(visibility.nodes), [withPreview, visibility.nodes]);
  const selectedNodes = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return selectedNodeIds.map((id) => byId.get(id)).filter(Boolean);
  }, [nodes, selectedNodeIds]);

  useNoteDraftRecovery({ workspace, persistence, addIdea: handleAddChildNode, showToast });

  useEffect(() => {
    mapsRef.current = maps;
  }, [maps, mapsRef]);

  useEffect(() => {
    editingGroupsRef.current.clear();
  }, [selectedNodeId, detailNodeId, currentMap?.id, editingGroupsRef]);

  useEffect(() => {
    // A loaded navigation request owns selection until its ancestor path is
    // revealed with the destination project's preferences.
    if (pendingNavigation?.mapId === currentMap?.id) return;
    // Notes lists every idea, whatever is collapsed on the map.
    const shownInNotes = showNotes && nodes.some((node) => node.id === selectedNodeId);
    const shownIds = selectedNodeIds.filter((id) => visibility.visibleIds.has(id));
    if (selectedNodeId && !visibility.visibleIds.has(selectedNodeId) && !shownInNotes && shownIds.length) {
      setSelection(shownIds, shownIds.at(-1));
    } else if (selectedNodeId && !visibility.visibleIds.has(selectedNodeId) && !shownInNotes) {
      const fallbackId = nearestVisibleAncestor(selectedNodeId, visibility.parents, visibility.visibleIds)
        || visibility.nodes.find((node) => node.id === currentMap?.root_node_id)?.id
        || visibility.nodes[0]?.id || null;
      setSelectedNodeId(fallbackId);
      if (!nodes.some((node) => node.id === selectedNodeId)) {
        const fallback = visibility.nodes.find((node) => node.id === fallbackId);
        if (fallback) centerOnWorldPoint(fallback.x, fallback.y);
      }
    }
    else if (shownIds.length < selectedNodeIds.length && !shownInNotes) setSelection(shownIds, selectedNodeId);
    if (editingNodeId && !visibility.visibleIds.has(editingNodeId)) setEditingNodeId(null);
    if (detailNodeId && !visibility.visibleIds.has(detailNodeId)) {
      setDetailNodeId(nearestVisibleAncestor(detailNodeId, visibility.parents, visibility.visibleIds));
    }
  }, [visibility, nodes, selectedNodeId, selectedNodeIds, setSelection, editingNodeId, detailNodeId, currentMap?.id, currentMap?.root_node_id, pendingNavigation, showNotes, centerOnWorldPoint, setSelectedNodeId, setDetailNodeId, setEditingNodeId]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const detailNode = useMemo(
    () => nodes.find((n) => n.id === detailNodeId) || null,
    [nodes, detailNodeId]
  );

  // Notes takes the place of the map; the map's panels stay closed.
  const shownDetailNode = showNotes ? null : detailNode;
  // Opens an idea's place on the mind map, from its note.
  const showIdeaInView = (nodeId, view, options) => {
    const node = nodes.find((item) => item.id === nodeId);
    if (node) {
      setSelectedNodeId(nodeId);
      setCollapsedBranches((current) => revealAncestors(current, visibility.parents.get(nodeId), visibility.parents));
      centerOnWorldPoint(node.x, node.y, null, false);
    }
    handleWorkspaceViewChange(view, options);
  };
  // Every view shows the selected idea, so leaving Notes shows the open note's.
  const changeWorkspaceView = (view, options) => {
    if (showNotes && view !== 'notes') showIdeaInView(selectedNodeId, view, options);
    else handleWorkspaceViewChange(view, options);
  };

  // Keep the open description/detail window synced when clicking or selecting another node
  useEffect(() => {
    if (selectedNodeId) {
      setDetailNodeId((prev) => (prev ? selectedNodeId : null));
    }
  }, [selectedNodeId, setDetailNodeId]);

  const history = useHistoryController({ workspace, persistence, ui, undo, graphActions, bulkActions, showToast });
  const { mapUndoStack, mapRedoStack, handleUndo, handleRedo } = history;

  const selection = useSelectionActions({ workspace, ui, dialogs, focus, graphActions, bulkActions, nodes, edges, showToast });

  useKeyboardShortcuts({
    enabled: !notesOpen, workspace, ui, dialogs, camera, focus, graphActions, selection, history, formatting, clipboard, nodes,
    openProjects: () => setProjectMenuRequest({ mode: 'find' }), toggleBranch
  });

  // The menu of the selected ideas, opened by a right click, the menu key or the
  // selection toolbar: { x, y }, with align for the choices of Align….
  const [ideaMenu, setIdeaMenu] = useState(null);
  const ideaGroups = useIdeaGroups({ workspace, bulkActions, nodes, edges, showToast });
  const openAlignMenu = () => setIdeaMenu({ x: window.innerWidth / 2 - 110, y: window.innerHeight / 4, ...ideaMenu, align: true });
  const openIdeaMenu = (id, x, y) => {
    if (selectedNodeIds.includes(id)) setSelection(selectedNodeIds, id);
    else setSelectedNodeId(id);
    setIdeaMenu({ x, y });
  };

  const pendingDeleteNode = useMemo(
    () => nodes.find((n) => n.id === pendingDeleteNodeId) || null,
    [nodes, pendingDeleteNodeId]
  );
  const pendingDeletion = useMemo(() => {
    if (!pendingDeleteNodeId) return null;
    const branch = new Set(descendants(edges, pendingDeleteNodeId));
    return {
      edgeCount: edges.filter((e) => e.source_node_id === pendingDeleteNodeId || e.target_node_id === pendingDeleteNodeId).length,
      insideCount: branch.size - 1,
      // Whether undo can bring back the idea alone, and with its branch.
      undoable: canRestoreIdeas(nodes.filter((node) => node.id === pendingDeleteNodeId)),
      branchUndoable: canRestoreIdeas(nodes.filter((node) => branch.has(node.id)))
    };
  }, [nodes, edges, pendingDeleteNodeId]);
  const pendingBulkDeletion = useMemo(() => {
    if (!pendingDeleteIds) return null;
    const wanted = new Set(pendingDeleteIds);
    const chosen = nodes.filter((node) => wanted.has(node.id) && !node.is_root && node.id !== currentMap?.root_node_id);
    if (!chosen.length) return null;
    const branch = new Set(branchesOf(edges, chosen.map((node) => node.id)));
    return { node: chosen[0], labels: chosen.map((node) => node.label), rootKept: chosen.length < pendingDeleteIds.length,
      insideCount: branch.size - chosen.length, undoable: canRestoreIdeas(chosen),
      branchUndoable: canRestoreIdeas(nodes.filter((node) => branch.has(node.id))) };
  }, [nodes, edges, pendingDeleteIds, currentMap?.root_node_id]);

  const offlineCopy = useOfflineCopy({ workspace, persistence });
  const { offline } = offlineCopy;
  const mapController = useMapController({ workspace, persistence, offlineCopy, ui, dialogs, focus, camera, undo, toast, graphActions });
  const {
    loadMap, refreshMapsList, handleCreateMap, handleRenameMap, handleDeleteMap,
    handleRestoreVersion, handleRetryLoading, handleImportProject, handleExportProject
  } = mapController;

  const { canGoBack, goBack } = useNavigationHistory({ workspace, ui, camera, focus, nodes, loadMap, showToast });

  const templateActions = useTemplateActions({ workspace, persistence, ui, dialogs, camera, bulkActions, mapController, nodes, edges, showToast });
  const ideaActions = useIdeaActions({ workspace, ui, dialogs, focus, graphActions, selection, openAlignMenu, clipboard, formatting, ideaGroups, templateActions, nodes });
  const menuSections = ideaMenu?.align ? ALIGN_ACTIONS.map((section) => section.map((action) => ({ ...action,
    disabled: action.id === 'tidy' ? !selection.hasBranches : selectedNodeIds.length < action.needs,
    onSelect: () => (action.id === 'tidy' ? selection.tidy() : selection.arrange(action.id)) }))) : ideaActions;

  const tour = createTourEditing({ workspace, persistence, undo });
  const hasTour = tour.stops.length > 0;
  // Full screen must be asked for right in the click or key press that starts
  // it. Without it, as on an iPhone, the presentation fills the window.
  const presentTour = useCallback(() => {
    document.documentElement.requestFullscreen?.().catch(() => {});
    setTourMapId(null);
    setPresentingMapId(currentMap.id);
  }, [currentMap?.id, setTourMapId, setPresentingMapId]);

  const drawNoteLinksRef = useRef(null);
  drawNoteLinksRef.current = graphActions.handleDrawNoteLinks;

  // What Find offers by name: the menu of the selected ideas and the actions on
  // the map. An action in both lists has the same id and appears once.
  const paletteActions = useMemo(() => {
    if (!cmdPaletteOpen) return [];
    const layouts = currentMap && !notesOpen ? LAYOUT_MODES.map(({ id, label }) => ({ id: `layout-${id}`, label: `Arrange map: ${label}`,
      keywords: 'layout', icon: LayoutGrid, onSelect: () => handleAutoLayout(id) })) : [];
    const text = currentMap && !notesOpen ? [{ id: 'paste-text', label: 'Paste text as branches…', icon: ListTree, onSelect: () => clipboard.openTextDialog() }] : [];
    const back = canGoBack() ? [{ id: 'go-back', label: 'Back to the previous idea', keywords: 'return history last', icon: ArrowLeft, shortcut: 'Alt+←', onSelect: goBack }] : [];
    const tasks = currentMap ? [{ id: 'tasks', label: 'Show tasks', keywords: 'todo due late deadline person', icon: ListChecks, onSelect: () => setTasksMapId(currentMap.id) }] : [];
    const present = currentMap && hasTour ? [{ id: 'present-tour', label: 'Present tour', keywords: 'presentation slideshow full screen', icon: Play, onSelect: presentTour }] : [];
    const picture = currentMap ? [{ id: 'visual-export', label: 'Export image or PDF…', keywords: 'print png svg picture', icon: ImageDown, onSelect: () => setVisualExport({ scope: 'project' }) }] : [];
    const noteLinks = currentMap && nodes.some((node) => node.description?.includes('[[')) ? [{ id: 'draw-note-links', label: 'Draw links between notes on the map', keywords: 'wikilinks connections graph cross-link', icon: Link2, onSelect: () => drawNoteLinksRef.current() }] : [];
    const all = [...back, ...(notesOpen ? [] : ideaActions.flat()), ...text, ...tasks, ...noteLinks, ...present, ...picture, ...templateActions.paletteActions, ...layouts];
    return [...new Map(all.map((action) => [action.id, action])).values()];
  }, [cmdPaletteOpen, currentMap, notesOpen, handleAutoLayout, clipboard, ideaActions, templateActions, setVisualExport, setTasksMapId, nodes, hasTour, presentTour, canGoBack, goBack]);

  useEffect(() => { if (cmdPaletteOpen) refreshMapsList(); }, [cmdPaletteOpen, refreshMapsList]);

  const resetUiState = useCallback(() => {
    clearAssetUrlCache();
    switchCameraView(null, null);
    accountIdRef.current = null;
    resetDialogs();
    mapRequestRef.current += 1;
    navigationRequestRef.current += 1;
    setPendingNavigation(null);
    setWorkspaceError('');
    mapsRef.current = [];
    setMaps([]);
    setCurrentMap(null);
    setSelectedNodeId(null);
    setEditingNodeId(null);
    setDetailNodeId(null);
    writeUndoStacks([], []);
  }, [resetDialogs, setPendingNavigation, setWorkspaceError, setMaps, setCurrentMap,
    setSelectedNodeId, writeUndoStacks, accountIdRef, mapRequestRef, mapsRef, navigationRequestRef, setEditingNodeId,
    setDetailNodeId, switchCameraView]);

  const { sessionUnavailable, openStoredSession, reconnect, handleAuthenticated, handleLogout, handleToggleAllowSignups } = useSession({
    workspace, persistence, offlineCopy, mapController, resetUiState, showToast
  });

  const recovery = createSaveRecovery({ workspace, persistence, undo, loadMap, showToast });
  // The open project's overall save status, shown by the map and details.
  const projectSaveStatus = getSaveLifecycle().status(currentMap?.id);
  // Without the list, an account with projects looks like a new one.
  const projectsUnavailable = Boolean(workspaceError) && !currentMap && maps.length === 0;

  if (!authChecked) {
    return <div className="workspace-loading" role="status">Opening your workspace…</div>;
  }

  if (sessionUnavailable) return <SessionUnavailable onRetry={openStoredSession} />;

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        theme={theme}
        onSelectTheme={selectTheme}
        preferenceSaved={preferenceSaved}
        uiSettings={uiSettings}
        uiSettingsSaved={uiSettingsSaved}
        onUpdateUiSettings={updateUiSettings}
        onApplyUiPreset={applyPreset}
        onResetUiSettings={resetUiSettings}
      />
    );
  }

  return (
    <ImageWorkspace key={user.id} onAttach={handleAttachImage} onAttachFile={handleAttachFile}>
    <div className="turbo-app-shell" style={detailPanelStyle(detailPanelSize)}>
      <ImageUploadNotice onOpen={async (job) => {
        if (showNotes) handleWorkspaceViewChange('mindmap');
        if (job.mapId !== currentMap?.id) {
          if (!await loadMap(job.mapId, { focusNodeId: job.nodeId, openDetails: true })) return;
        } else if (!handleFocusNode(job.nodeId, true)) return;
        setAttachmentFocus({ nodeId: job.nodeId, kind: job.kind });
      }} />
      <TopBar
        lenaOpen={lenaOpen}
        saveStatus={projectSaveStatus}
        user={user}
        maps={maps}
        currentMap={currentMap}
        nodes={nodes}
        lastEditedNode={lastEditedNode}
        selectedNode={selectedNode}
        projectMenuRequest={projectMenuRequest}
        // The switcher returns focus to its button when it closes.
        onSelectMap={(mapId) => loadMap(mapId, { keepFocus: true })}
        onCreateMap={handleCreateMap}
        onJumpToLastEdited={handleJumpToLastEdited}
        onFocusNode={(nodeId) => handleFocusNode(nodeId, false)}
        starredOnlyFilter={starredOnlyFilter}
        setStarredOnlyFilter={setStarredOnlyFilter}
        allowSignups={allowSignups}
        onToggleAllowSignups={handleToggleAllowSignups}
        theme={theme}
        onSelectTheme={selectTheme}
        preferenceSaved={preferenceSaved}
        uiSettings={uiSettings}
        uiSettingsSaved={uiSettingsSaved}
        onUpdateUiSettings={updateUiSettings}
        onApplyUiPreset={applyPreset}
        onResetUiSettings={resetUiSettings}
        onOpenCommandPalette={() => setCmdPaletteOpen(true)}
        showShortcutsModal={showShortcutsModal}
        setShowShortcutsModal={setShowShortcutsModal}
        onRenameMap={handleRenameMap}
        workspaceView={workspaceView}
        mindMapViewRef={mindMapViewRef}
        onWorkspaceViewChange={changeWorkspaceView}
        viewShortcutEnabled={!editingNodeId}
        onOpenVersionHistory={() => setHistoryMap(currentMap)}
        onOpenTour={() => setTourMapId(currentMap.id)}
        onPresentTour={hasTour && presentTour}
        onOpenTasks={() => setTasksMapId(currentMap.id)}
        onOpenTemplates={templateActions.openGallery}
        onSaveTemplate={templateActions.saveProject}
        onImportProject={() => setProjectTransfer({ mode: 'import' })}
        onExportProject={() => setProjectTransfer({ mode: 'export', map: currentMap })}
        onExportImage={() => setVisualExport({ scope: 'project' })}
        onDeleteProject={() => setPendingDeleteMap(currentMap)}
        aiSetupRequest={aiSetupRequest}
        onReloadAfterSaving={reloadAfterSaving}
        newBuildAvailable={Boolean(newBuildId)}
        onLogout={handleLogout}
      />

      <WorkspaceDialogs
        historyMap={historyMap}
        prepareVersionHistory={prepareVersionHistory}
        onRestoreVersion={handleRestoreVersion}
        onRestoreChosen={async (then, chosen) => {
          await graphActions.handleRestoreChosen(then, chosen);
          // The dialog keeps the focus while it is open and gives it back to its button
          // when it closes. Close it first; the restored idea needs the focus, as for Undo.
          flushSync(() => setHistoryMap(null));
          containerRef.current?.focus({ preventScroll: true });
        }}
        onCloseHistory={() => setHistoryMap(null)}
        projectTransfer={projectTransfer}
        onCloseTransfer={() => setProjectTransfer(null)}
        onExportProject={handleExportProject}
        onImportProject={handleImportProject}
        templateDialog={templateDialog}
        templateActions={templateActions}
        onCloseTemplates={() => setTemplateDialog(null)}
        nodes={nodes}
        visualExport={visualExport && currentMap && { map: currentMap, nodes, edges, selectedNodeIds, collapsedBranches, initialScope: visualExport.scope,
          showThumbnails, routingStyle, theme, uiSettings, onClose: () => setVisualExport(null) }}
        currentMap={currentMap}
        tourMapId={tourMapId}
        tourNodes={tourNodes}
        edges={edges}
        selectedNodeId={selectedNodeId}
        tourStops={tour.stops}
        onUpdateTour={tour.update}
        onCloseTour={() => setTourMapId(null)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={mapUndoStack.length > 0}
        canRedo={mapRedoStack.length > 0}
        tourSaveState={tour.saveState}
        onRetryTour={retrySaving}
        onReloadTour={tour.reload}
        onReloadAfterSaving={reloadAfterSaving}
        newBuildId={newBuildId}
        clipboard={clipboard}
        onPresentTour={presentTour}
        presentation={currentMap && presentingMapId === currentMap.id && { stops: tour.stops, nodes: tourNodes, edges, onClose: () => setPresentingMapId(null) }}
        tasks={currentMap && tasksMapId === currentMap.id && { map: currentMap, nodes, edges, onUpdateNode: handleUpdateNode, onClose: () => setTasksMapId(null),
          onOpenIdea: (id) => { setTasksMapId(null); handleFocusNode(id, false); } }}
        onCloseAll={() => { clipboard.closeTextDialog(); setTasksMapId(null); setPresentingMapId(null); setHistoryMap(null); setProjectTransfer(null); setTemplateDialog(null); setVisualExport(null); setTourMapId(null); }}
      />

      <main
        ref={workspaceRef}
        className={`turbo-workspace ${
          shownDetailNode && !isDetailMaximized ? 'detail-drawer-open' : ''
        }`}
      >

        {showNotes && <div className="notes-panel">
          <Suspense fallback={<div className="workspace-loading" role="status">Opening notes…</div>}>
            <NotesWorkspace key={`${user.id}:${currentMap.id}`} user={user} map={currentMap} uiSettings={uiSettings} nodes={nodes} edges={edges}
              selectedNodeId={selectedNodeId} nodeSaveStates={nodeSaveStates} structuralSaveStates={structuralSaveStates}
              onSelect={setSelectedNodeId} onCreateNote={(parentId, title) => handleAddChildNode(parentId, title, false)}
              onUpdateNode={handleUpdateNode} onFlushNode={(id) => nodeSaveQueueRef.current.flushNode(id)} onRetrySaving={retrySaving}
              onMoveNote={handleMoveBranch} onDeleteNote={handleDeleteNode}
              onShowOnMap={(id) => showIdeaInView(id, 'mindmap', { focus: true })}
              onUndo={handleUndo} onRedo={handleRedo} onSetUpAI={(slot) => setAISetupRequest({ slot })} />
          </Suspense>
        </div>}

        {projectsUnavailable && (
          <div className="workspace-empty-state" role="alert">
            <h1>Your projects could not be loaded</h1>
            <p>{brand.name} keeps trying and opens your workspace as soon as the server answers.</p>
            <div className="workspace-empty-actions">
              <button type="button" className="btn-primary-sm" onClick={handleRetryLoading}>Try again</button>
            </div>
          </div>
        )}

        {!currentMap && maps.length === 0 && !projectsUnavailable && (
          <div className="workspace-empty-state">
            <h1>Room for your next idea.</h1>
            <p>Start a project for your map, or bring one in from a file.</p>
            <div className="workspace-empty-actions">
              <button type="button" className="btn-primary-sm" onClick={() => setProjectMenuRequest({ mode: 'create' })}>
                <Plus size={14} aria-hidden="true" /><span>New project</span></button>
              <button type="button" className="workspace-empty-secondary" onClick={templateActions.openGallery}>
                Start from a template</button>
              <button type="button" className="workspace-empty-secondary" onClick={() => setProjectTransfer({ mode: 'import' })}>
                Import a project</button>
            </div>
          </div>
        )}

        {(workspaceView === 'mindmap' || !currentMap) && <MindMapCanvas
          nodes={nodes}
          edges={edges}
          visibleNodes={shownNodes}
          visibleEdges={visibility.edges}
          showThumbnails={showThumbnails}
          mapId={currentMap?.id}
          collapsedBranches={collapsedBranches}
          descendantCounts={visibility.descendantCounts}
          onToggleBranch={toggleBranch}
          rootNodeId={currentMap?.root_node_id}
          lastEditedNodeId={currentMap?.last_edited_node_id}
          selectedNodeId={selectedNodeId}
          selectedNodeIds={selectedNodeIds}
          editingNodeId={editingNodeId}
          detailNodeId={detailNodeId}
          starredOnlyFilter={starredOnlyFilter}
          saveStatus={projectSaveStatus}
          workspaceError={offline ? 'offline' : workspaceError}
          routingStyle={routingStyle}
          cameraStore={cameraStore}
          setCamera={setCamera}
          containerRef={containerRef}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
            setDetailNodeId((prev) => (prev ? id : null));
          }}
          onSelectNodes={setSelection}
          selectMode={selectMode}
          onStartInlineEdit={(id) => {
            setSelectedNodeId(id);
            setEditingNodeId(id);
            setDetailNodeId((prev) => (prev ? id : null));
          }}
          onCommitInlineEdit={handleCommitInlineEdit}
          onCancelInlineEdit={handleCancelInlineEdit}
          onOpenDetailView={(id) => {
            setFocusEdgeId(null);
            setAttachmentFocus(null);
            setSelectedNodeId(id);
            setDetailNodeId(id);
          }}
          onOpenAttachments={(id) => {
            setFocusEdgeId(null);
            setSelectedNodeId(id);
            setDetailNodeId(id);
            setAttachmentFocus({ nodeId: id });
          }}
          onToggleStar={handleToggleStar}
          onAddChildNode={handleAddChildNode}
          onAddSiblingNode={handleAddSiblingNode}
          onCommitMovedNodes={handleCommitMovedNodes}
          onResizeNodeLive={handleResizeNodeLive}
          onCommitNodeResize={handleCommitNodeResize}
          onCreateOrReparentEdge={handleCreateOrReparentEdge}
          onReconnectBranch={handleMoveBranch}
          onReconnectBranches={bulkActions.moveIdeas}
          onFindTarget={() => setCmdPaletteOpen(true)}
          onDeleteEdge={handleDeleteEdge}
          onEditEdgeLabel={handleEditEdgeLabel}
          pulsingNodeId={pulsingNodeId}
          startLinkRef={startLinkRef}
          clipboard={clipboard}
          onOpenMenu={openIdeaMenu}
          ideaGroups={ideaGroups}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />}

        {shownDetailNode && (
          <NodeDetailPanel
            node={shownDetailNode}
            onDrawNoteLinks={graphActions.handleDrawNoteLinks}
            nodes={nodes}
            edges={edges}
            userId={user.id}
            uiSettings={uiSettings}
            isMaximized={isDetailMaximized}
            onToggleMaximize={setIsDetailMaximized}
            panelSize={detailPanelSize}
            onResizePanel={resizeDetailPanel}
            onClose={() => {
              detailCloseFocusRef.current = true;
              setDetailNodeId(null);
              setFocusEdgeId(null);
              setAttachmentFocus(null);
              setIsDetailMaximized(false);
            }}
            onUpdateNode={handleUpdateNode}
            formatting={formatting}
            onFormatOnMap={() => {
              setDetailNodeId(null);
              setIsDetailMaximized(false);
              setSelectedNodeId(shownDetailNode.id);
              setFormatPanelOpen(true);
            }}
            onFlushNode={(id) => nodeSaveQueueRef.current.flushNode(id)}
            onUpdateEdge={handleUpdateEdgeLabel}
            focusEdgeId={focusEdgeId}
            attachmentFocus={attachmentFocus?.nodeId === shownDetailNode.id ? attachmentFocus : null}
            onToggleStar={handleToggleStar}
            onAddChildNode={handleAddChildNode}
            onCreateLinkedIdea={(parentId, label) => handleAddChildNode(parentId, label, false, { openDetails: true })}
            onDeleteNode={handleDeleteNode}
            onFocusNode={handleFocusNode}
            onOpenInNotes={() => handleWorkspaceViewChange('notes')}
            onOpenTasks={() => setTasksMapId(currentMap.id)}
            saveStatus={projectSaveStatus}
            onRetrySave={retrySaving}
            onSetUpAI={(slot) => setAISetupRequest({ slot })}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        )}

        {formatPanelOpen && currentMap && !showNotes && <FormatWindow nodes={selectedNodes} allNodes={nodes} edges={edges} formatting={formatting}
          containerRef={containerRef} setCamera={setCamera} onUndo={handleUndo} onRedo={handleRedo}
          onClose={() => { setFormatPanelOpen(false); focusWorkspace(); }} />}

        {currentMap && workspaceView === 'mindmap' && <CanvasControls
          key={currentMap.id}
          nodes={visibility.nodes}
          showThumbnails={showThumbnails}
          onToggleThumbnails={toggleThumbnails}
          edges={visibility.edges}
          branchVisibility={visibility}
          collapsedBranches={collapsedBranches}
          onCollapseAll={() => setScopeCollapsed(visibility.scopeBranchIds)}
          onExpandAll={() => setScopeCollapsed(new Set())}
          onShowLevels={(levels) => setScopeCollapsed(collapseAtLevel(visibility.viewDepths, visibility.scopeBranchIds, levels))}
          rootNodeId={currentMap?.root_node_id}
          lastEditedNodeId={currentMap?.last_edited_node_id}
          selectedNodeId={selectedNodeId}
          cameraStore={cameraStore}
          setCamera={setCamera}
          containerRef={containerRef}
          routingStyle={routingStyle}
          setRoutingStyle={setRoutingStyle}
          onFitView={() => fitMapOverview()}
          onCenterRoot={handleCenterRoot}
          onAutoLayout={handleAutoLayout}
          onAddChildNode={handleAddChildNode}
          onAddSiblingNode={handleAddSiblingNode}
          onOpenDetailView={(id) => setDetailNodeId(id)}
          onRename={setEditingNodeId}
          onStartLink={(id) => startLinkRef.current?.(id)}
          onOpenMenu={openIdeaMenu}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={mapUndoStack.length > 0}
          canRedo={mapRedoStack.length > 0}
          onOpenCommandLegend={() => setShowShortcutsModal(true)}
          selectMode={selectMode}
          onToggleSelectMode={() => (selectMode ? selection.collapse() : selection.startSelectMode())}
        >
          <SelectionToolbar count={selectedNodeIds.length} selectMode={selectMode} onFormat={() => setFormatPanelOpen(true)}
            onStar={selection.toggleStar} onMove={selection.requestMove} onDelete={selection.requestDelete}
            onAlign={(x, y) => setIdeaMenu({ x, y, align: true })} onMore={(x, y) => setIdeaMenu({ x, y })}
            onClear={() => { selection.collapse(); focusWorkspace(); }} />
        </CanvasControls>}
      </main>

      <ImageViewer />
      {currentMap && <LenaPanel key={user.id + ':' + currentMap.id} open={lenaOpen} onOpen={() => setLenaOpen(true)} onClose={() => setLenaOpen(false)}
        map={currentMap} nodes={nodes} edges={edges} selected={selectedNodeId} view={workspaceView} canvas={aiCanvas}
        // Selecting an idea in Notes would close the note being written.
        onApply={(proposal) => graphActions.handleApplyProposal(proposal, { select: workspaceView !== 'notes' })} onSetup={() => setAISetupRequest({ slot: 'simple' })} />}

      {ideaMenu && !showNotes && ideaActions.length > 0 && <IdeaMenu key={ideaMenu.align ? 'align' : 'ideas'} x={ideaMenu.x} y={ideaMenu.y}
        label={ideaMenu.align ? 'Align and distribute' : selectedNodeIds.length > 1 ? `Actions for ${selectedNodeIds.length} ideas` : `Actions for ${selectedNode?.label || 'the selected idea'}`}
        sections={menuSections} onClose={({ focus: refocus }) => {
          setIdeaMenu(null);
          if (refocus) focusWorkspace();
        }} />}

      <CommandPalette
        isOpen={cmdPaletteOpen}
        onClose={() => setCmdPaletteOpen(false)}
        actions={showNotes ? EMPTY_ROWS : [...ideaActions.flat(), { id: 'select-all', label: 'Select all visible ideas', onSelect: selection.selectAll }]}
        maps={maps}
        allNodes={allNodes}
        pendingNodeIds={pendingNodeIds}
        currentMapId={currentMap?.id}
        onSelectMap={(mapId) => loadMap(mapId)}
        onSelectMapAndJumpLastEdited={(mapId, lastNodeId) =>
          loadMap(mapId, { focusNodeId: lastNodeId })
        }
        onSelectNodeInMap={(mapId, nodeId) => {
          if (mapId === currentMap?.id) {
            handleFocusNode(nodeId, false);
          } else {
            loadMap(mapId, { focusNodeId: nodeId });
          }
        }}
        onCreateMap={handleCreateMap}
        onDeleteMap={setPendingDeleteMap}
        actions={paletteActions}
      />

      {pendingDeleteMap && (
        <DeleteProjectDialog project={pendingDeleteMap} onDelete={handleDeleteMap}
          onClose={(deleted) => {
            // Closed first, because the dialog keeps the focus while it is open.
            flushSync(() => setPendingDeleteMap(null));
            if (deleted) document.querySelector('.project-menu-trigger')?.focus();
          }} />
      )}

      {pendingDeleteNode && (
        <DeleteNodeDialog
          node={pendingDeleteNode}
          inNotes={showNotes}
          {...pendingDeletion}
          onConfirm={handleExecuteConfirmedDelete}
          onClose={() => setPendingDeleteNodeId(null)}
        />
      )}

      {pendingBulkDeletion && (
        <DeleteNodeDialog {...pendingBulkDeletion} edgeCount={0}
          onConfirm={(_, options) => selection.confirmDelete(pendingDeleteIds, options)}
          onClose={() => setPendingDeleteIds(null)} />
      )}

      {movingIds?.length > 0 && currentMap && (
        <MoveIdeasDialog ids={movingIds} nodes={nodes} edges={edges} rootId={currentMap.root_node_id}
          onMove={selection.moveInto} onClose={() => setMovingIds(null)} />
      )}

      <SaveNotices
        retainedDrafts={retainedDrafts}
        structuralDrafts={recovery.structuralDrafts}
        missingDrafts={recovery.missingDrafts}
        refusedDrafts={recovery.refusedDrafts}
        tourDrafts={recovery.tourDrafts}
        conflicts={recovery.conflicts}
        newBuildId={newBuildId}
        recoveryError={recoveryError}
        showSaveError={recovery.showSaveError}
        canReloadFromServer={recovery.canReloadFromServer}
        workspaceError={projectsUnavailable ? '' : workspaceError}
        offline={offline}
        onDiscardRetained={recovery.discardRetained}
        onDiscardStructural={recovery.discardStructuralDraft}
        onDiscardMissing={recovery.discardMissingNode}
        onDiscardRefused={recovery.discardRefused}
        onDiscardTour={recovery.discardTour}
        onKeepMine={recovery.keepMine}
        onTakeTheirs={recovery.takeTheirs}
        onReloadAfterSaving={reloadAfterSaving}
        onReloadFromServer={reloadFromServer}
        onRetrySaving={retrySaving}
        onRetryLoading={handleRetryLoading}
        onReconnect={() => reconnect().catch(() => showToast('The server still cannot be reached.'))}
      />

      {toastMessage && (
        <div className="turbo-toast" role="status">
          <span>{toastMessage}</span>
          {toastTidyIds && workspaceView !== 'notes' && <button type="button" className="toast-undo-btn" onClick={() => { selection.tidy(toastTidyIds); focusWorkspace(); }}>Tidy up</button>}
          {toastCanUndo && mapUndoStack.length > 0 && (
            <button
              type="button"
              data-testid="toast-undo-btn"
              className="toast-undo-btn"
              onClick={handleUndo}
            >
              Undo<span className="shortcut-hint"> (⌘Z)</span>
            </button>
          )}
        </div>
      )}
    </div>
    </ImageWorkspace>
  );
}
