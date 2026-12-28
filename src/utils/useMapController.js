import { useCallback, useEffect } from 'react';
import { api } from './api';
import { mapRevision } from './mapRevision.mjs';
import { initialMapId, readCameraPreference, writeLastMapId } from './mapViewPreference.mjs';
import { deleteLocalProjectNotes, readLastNote } from './noteLocalData.mjs';
import { clientId } from './randomId.mjs';
import { branchPreferenceKey } from './branchVisibility.mjs';
import { browserStorage, writePreference } from './preferences.mjs';
import useSaveRetry from './useSaveRetry';
import { lostFiles } from './templateGraphs.mjs';

// Project navigation and lifecycle form one boundary: loading a graph, keeping
// its cached copy in sync, and creating, renaming, deleting, restoring,
// importing and exporting projects.
export default function useMapController({
  workspace, persistence, offlineCopy, ui, dialogs, focus, camera, undo, toast, graphActions
}) {
  const {
    user, accountIdRef, currentMap, setCurrentMap, currentMapIdRef, mapRequestRef, setMaps, mapsRef,
    mapsListRequestRef, setSelectedNodeId, workspaceError, setWorkspaceError, focusWorkspace, workspaceRef
  } = workspace;
  const {
    accountEpochRef, nodeSaveStates, hierarchySaveRef, mapSaveRef, tourSaveRef, positionSaveRef,
    nodeSaveQueueRef, uncommittedNewNodeIdRef, overlayPendingPositions, overlayResizePreview,
    acceptSavedMap, acceptWriteResponse, discardDrafts, prepareVersionHistory
  } = persistence;
  const { offlineRef, setOffline, readProject } = offlineCopy;
  const { setEditingNodeId, setDetailNodeId, setFocusEdgeId, setIsDetailMaximized, setStarredOnlyFilter, notesOpenRef } = ui;
  const { historyMap, setHistoryMap, tourMapId, setTourMapId, setPendingDeleteNodeId } = dialogs;
  const { setPendingNavigation, navigationRequestRef } = focus;
  const { setCamera, switchCameraView, fitMapOverview } = camera;
  const { dropUndoEntries } = undo;
  const { showToast, setToastCanUndo } = toast;
  const { discardPendingNode } = graphActions;

  const applyLoadedMapState = useCallback(
    (mapObj, mapNodes, mapEdges, options = {}) => {
      const navigatingWithinMap = options.focusNodeId && currentMapIdRef.current === mapObj.id;
      if (currentMapIdRef.current && currentMapIdRef.current !== mapObj.id) discardDrafts(currentMapIdRef.current);
      switchCameraView(accountIdRef.current, mapObj.id);
      if (accountIdRef.current) writeLastMapId(browserStorage(), accountIdRef.current, mapObj.id);
      const restoredCamera = !navigatingWithinMap && !options.focusNodeId
        ? readCameraPreference(browserStorage(), accountIdRef.current, mapObj.id) : null;
      setCurrentMap(mapObj);
      hierarchySaveRef.current.receive(mapObj.id, { map: mapObj, nodes: mapNodes, edges: mapEdges });
      setEditingNodeId(null);
      setFocusEdgeId(null);
      if (restoredCamera) setCamera(restoredCamera);
      if (!navigatingWithinMap) {
        setDetailNodeId(null);
        setIsDetailMaximized(false);
      }
      const generation = hierarchySaveRef.current.generation(mapObj.id);
      const navigationRequest = navigationRequestRef.current;
      // keepFocus: the caller, such as a closing dialog, decides where focus goes.
      if (!options.keepFocus) {
        setTimeout(() => {
          if (currentMapIdRef.current !== mapObj.id || hierarchySaveRef.current.generation(mapObj.id) !== generation
            || navigationRequestRef.current !== navigationRequest) return;
          // A later load callback cannot take focus back from a field entered
          // while the map was becoming ready.
          const active = document.activeElement;
          if (active?.matches('input, textarea, select, .node-resize-handle') || active?.isContentEditable || active?.closest?.('.detail-drawer')) return;
          focusWorkspace();
        }, 30);
      }

      // Notes reopens the note last open in this project; the map starts from
      // the last edited idea.
      const lastNote = notesOpenRef.current && accountIdRef.current
        ? readLastNote(browserStorage(), accountIdRef.current, mapObj.id) : null;
      const defaultSel = [lastNote, mapObj.last_edited_node_id, mapObj.root_node_id, mapNodes[0]?.id]
        .find((id) => id && mapNodes.some((node) => node.id === id)) || null;
      if (!navigatingWithinMap) setSelectedNodeId(defaultSel);
      if (options.focusNodeId) {
        setPendingNavigation({ mapId: mapObj.id, nodeId: options.focusNodeId, zoom: 1.02,
          openDetails: options.openDetails });
        return;
      }
      if (restoredCamera) return;
      const showOpeningView = () => {
        if (currentMapIdRef.current !== mapObj.id || hierarchySaveRef.current.generation(mapObj.id) !== generation
          || navigationRequestRef.current !== navigationRequest) return;
        // Signing in can load the map before the workspace is on the page.
        if (workspaceRef.current) fitMapOverview(undefined, { focusId: defaultSel });
        else setTimeout(showOpeningView, 20);
      };
      setTimeout(showOpeningView, 20);
    },
    [fitMapOverview, focusWorkspace, setCamera, setCurrentMap, setSelectedNodeId, switchCameraView, accountIdRef, discardDrafts, hierarchySaveRef, navigationRequestRef, setFocusEdgeId, setDetailNodeId, setIsDetailMaximized, setEditingNodeId, setPendingNavigation, currentMapIdRef, notesOpenRef, workspaceRef]
  );

  const loadMap = useCallback(
    async (mapId, options = {}) => {
      if (!mapId) return;
      if (currentMapIdRef.current && currentMapIdRef.current !== mapId) nodeSaveQueueRef.current.flushAll();
      const requestId = ++mapRequestRef.current;
      navigationRequestRef.current += 1;
      setPendingNavigation(null);
      const navigation = Boolean(options.focusNodeId);

      // 1. Instantaneous 0ms optimistic switch if cached in memory
      const cachedMap = (mapsRef.current || []).find((m) => m.id === mapId);
      const cachedGraph = hierarchySaveRef.current.graph(mapId);
      const generation = hierarchySaveRef.current.generation(mapId);
      const appliedFromCache = Boolean(
        !navigation && cachedMap && cachedGraph && cachedGraph.nodes?.length > 0
      );
      if (appliedFromCache) {
        applyLoadedMapState(
          cachedMap,
          cachedGraph.nodes,
          cachedGraph.edges || [],
          options
        );
      }

      const positionReadEpoch = positionSaveRef.current.epoch(mapId);
      const metadataReadEpoch = mapSaveRef.current.epoch(mapId);
      const show = (data) => {
        data.map = mapSaveRef.current.overlay(data.map, metadataReadEpoch);
        tourSaveRef.current.receive(data.map);
        data.nodes = overlayPendingPositions(mapId, data.nodes || [], positionReadEpoch).map(overlayResizePreview);
        const intended = hierarchySaveRef.current.receive(mapId, data, generation);
        if (options.focusNodeId && !intended.nodes.some((node) => node.id === options.focusNodeId)) {
          showToast('This idea is no longer available.');
          return false;
        }
        if (!appliedFromCache) {
          applyLoadedMapState(
            data.map,
            intended.nodes,
            intended.edges,
            options
          );
        }
        return true;
      };
      // The copy this browser keeps, for when the server cannot be reached.
      const showKept = async () => {
        const kept = appliedFromCache ? null : await readProject(mapId);
        if (!kept || requestId !== mapRequestRef.current) return null;
        setOffline(true);
        return show(kept);
      };
      if (offlineRef.current) {
        const shown = appliedFromCache || await showKept();
        if (shown !== null) return shown;
      }

      // 2. Sync authoritative state from SQLite backend
      try {
        const data = await api.getMap(mapId);
        if (requestId !== mapRequestRef.current) return;
        return show(data);
      } catch (err) {
        if (!err.status || err.status >= 500) {
          const shown = await showKept();
          if (shown !== null) return shown;
        }
        if (requestId === mapRequestRef.current && !appliedFromCache) {
          showToast(offlineRef.current && !err.status ? 'This project is not on this device yet. It opens once the server can be reached.' : navigation && err.status === 404 ? 'This project is no longer available.' : err.message || 'Could not load map');
        }
        return false;
      }
    },
    [applyLoadedMapState, overlayPendingPositions, overlayResizePreview, showToast, nodeSaveQueueRef, mapRequestRef, navigationRequestRef, setPendingNavigation, hierarchySaveRef, positionSaveRef, mapSaveRef, tourSaveRef, currentMapIdRef, mapsRef, offlineRef, setOffline, readProject]
  );

  // Project metadata is refreshed on explicit discovery, never after a save.
  const refreshMapsList = useCallback(async () => {
    const epoch = accountEpochRef.current;
    const metadataReadEpochs = mapSaveRef.current.readEpochs();
    const requestId = ++mapsListRequestRef.current;
    try {
      const data = await api.getMaps();
      if (accountEpochRef.current !== epoch) return { maps: [], allNodes: [] };
      if (requestId !== mapsListRequestRef.current) return { maps: mapsRef.current, allNodes: [] };
      setWorkspaceError('');
      const freshMaps = (data.maps || []).map((map) => mapSaveRef.current.overlay(
        hierarchySaveRef.current.revision(map.id) > mapRevision(map)
          ? { ...map, version: hierarchySaveRef.current.version(map.id), revision: hierarchySaveRef.current.revision(map.id) } : map,
        metadataReadEpochs.get(map.id) || 0));
      for (const map of data.maps || []) tourSaveRef.current.receive(map);
      setMaps(freshMaps);
      mapsRef.current = freshMaps;
      setCurrentMap((current) => {
        const fresh = freshMaps.find((map) => map.id === current?.id);
        return fresh ? { ...current, title: fresh.title, description: fresh.description,
          ...(mapRevision(fresh) > mapRevision(current) ? { version: fresh.version, revision: fresh.revision } : {}) } : current;
      });
      return data;
    } catch (error) {
      if (accountEpochRef.current !== epoch) return { maps: [], allNodes: [] };
      if (requestId !== mapsListRequestRef.current) return { maps: mapsRef.current, allNodes: [] };
      setWorkspaceError(error.message || 'Could not load your projects.');
      return { maps: mapsRef.current || [], allNodes: [] };
    }
  }, [setCurrentMap, setMaps, accountEpochRef, mapSaveRef, mapsListRequestRef, hierarchySaveRef, tourSaveRef, setWorkspaceError, mapsRef]);

  // Refresh when the tab regains attention so edits from another device arrive
  // before the next structural edit; receive() preserves pending local work.
  useEffect(() => {
    if (!user) return undefined;
    let refreshedAt = 0;
    let disposed = false;
    const refresh = async () => {
      const mapId = currentMapIdRef.current;
      // Session restoration chooses the initial project from the list. A focus
      // refresh must not supersede that request or choose a different project.
      if (!mapId) return;
      if (document.visibilityState !== 'visible' || Date.now() - refreshedAt < 15_000) return;
      refreshedAt = Date.now();
      const epoch = accountEpochRef.current;
      const requestId = mapRequestRef.current;
      const store = hierarchySaveRef.current;
      const generation = store.generation(mapId);
      const positionReadEpoch = positionSaveRef.current.epoch(mapId);
      const metadataReadEpoch = mapSaveRef.current.epoch(mapId);
      try {
        const data = await api.getMap(mapId);
        if (disposed || accountEpochRef.current !== epoch || currentMapIdRef.current !== mapId
          || mapRequestRef.current !== requestId || store.generation(mapId) !== generation
          || store.revision(mapId) > mapRevision(data.map)) return;
        tourSaveRef.current.receive(data.map);
        data.map = mapSaveRef.current.overlay(data.map, metadataReadEpoch);
        data.nodes = overlayPendingPositions(mapId, data.nodes, positionReadEpoch).map(overlayResizePreview);
        store.receive(mapId, data, generation);
        setCurrentMap(data.map);
        setMaps((current) => current.map((map) => map.id === mapId ? { ...map, ...data.map } : map));
      } catch (_) {
        // Attention refresh is opportunistic; explicit loads and saves report
        // failures, and the next focus can try again.
      }
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [user, overlayPendingPositions, overlayResizePreview, setCurrentMap, setMaps, accountEpochRef, currentMapIdRef, mapRequestRef, hierarchySaveRef, positionSaveRef, mapSaveRef, tourSaveRef]);

  // A template also brings the ids, ideas and connections of the new project.
  const handleCreateMap = async ({ title, description = '', rootLabel, ...template }) => {
    const cleanTitle =
      String(title || '').trim() || `Mind Map #${(mapsRef.current?.length || 0) + 1}`;
    const cleanRoot = String(rootLabel || cleanTitle).trim() || cleanTitle;
    showToast(`Creating "${cleanTitle}"…`);
    try {
      const res = await api.createMap({
        id: clientId('map'),
        rootNodeId: clientId('node'),
        ...template,
        title: cleanTitle,
        description,
        rootLabel: cleanRoot
      });
      acceptSavedMap(res.map);
      mapsRef.current = [...mapsRef.current, res.map];
      await loadMap(res.map.id);
      showToast(`Created "${cleanTitle}"${lostFiles(res.missingFiles || [])}`);
      return true;
    } catch (err) {
      showToast(`Project was not created. ${err.message}`);
      return false;
    }
  };

  const handleRenameMap = async (newTitle) => {
    if (!currentMap) return;
    const mapId = currentMap.id;
    const title = newTitle.trim();
    if (!title || title === currentMap?.title) return;
    mapSaveRef.current.edit(mapId, { title });
    setCurrentMap((prev) => prev?.id === mapId ? { ...prev, title } : prev);
    const nextMaps = mapsRef.current.map((map) => map.id === mapId ? { ...map, title } : map);
    mapsRef.current = nextMaps;
    setMaps(nextMaps);
  };

  const handleDeleteMap = async (mapId, title) => {
    const epoch = accountEpochRef.current;
    await api.deleteMap(mapId);
    // Forget what this browser kept for the project's notes.
    if (user) deleteLocalProjectNotes(user.id, mapId);
    if (accountEpochRef.current !== epoch) return;

    // Remove local edits and history as well as the server's cascading deletion.
    discardDrafts(mapId);
    for (const [nodeId, state] of Object.entries(nodeSaveStates)) {
      if (state.mapId === mapId) discardPendingNode(nodeId, mapId);
    }
    if (accountEpochRef.current !== epoch) return;
    // Older list responses must not put a deleted project back in the list.
    mapsListRequestRef.current += 1;
    hierarchySaveRef.current.forget(mapId);
    mapSaveRef.current.discard(mapId);
    tourSaveRef.current.forget(mapId);
    if (tourMapId === mapId) setTourMapId(null);
    positionSaveRef.current.forget(mapId);
    const remainingMaps = mapsRef.current.filter((map) => map.id !== mapId);
    mapsRef.current = remainingMaps;
    setMaps(remainingMaps);
    dropUndoEntries((entry) => entry.mapId === mapId);
    setToastCanUndo(false);

    if (currentMap?.id === mapId) {
      mapRequestRef.current += 1;
      uncommittedNewNodeIdRef.current = null;
      setCurrentMap(null);
      setSelectedNodeId(null);
      setEditingNodeId(null);
      setDetailNodeId(null);
      setIsDetailMaximized(false);
      setPendingDeleteNodeId(null);
      setStarredOnlyFilter(false);
      // The delete dialog returns focus to the project menu when it closes.
      if (remainingMaps.length) await loadMap(remainingMaps[0].id, { keepFocus: true });
    }
    await acceptWriteResponse();
    showToast(`Deleted "${title}"`);
  };

  const handleRestoreVersion = async (version, expectedVersion, expectedRevision) => {
    const mapId = historyMap.id;
    const epoch = accountEpochRef.current;
    await prepareVersionHistory();
    const data = await api.rollbackMap(mapId, version, expectedVersion, expectedRevision);
    if (accountEpochRef.current !== epoch) return;
    // Invalidate older loads so they cannot reintroduce content from before the restore.
    mapRequestRef.current += 1;
    mapsListRequestRef.current += 1;
    discardDrafts(mapId);
    hierarchySaveRef.current.reset(mapId, data);
    tourSaveRef.current.reset(data.map);
    uncommittedNewNodeIdRef.current = null;
    dropUndoEntries((entry) => entry.mapId === mapId);
    setToastCanUndo(false);
    setPendingDeleteNodeId(null);
    setCurrentMap(data.map);
    setEditingNodeId(null);
    setDetailNodeId(null);
    setIsDetailMaximized(false);
    setSelectedNodeId(data.map.last_edited_node_id || data.map.root_node_id);
    await acceptWriteResponse();
    setHistoryMap(null);
    showToast(`Restored version ${version} as version ${data.map.version}`);
  };

  const handleRetryLoading = async () => {
    const requestId = mapRequestRef.current;
    const data = await refreshMapsList();
    // A project created, imported or opened meanwhile stays open.
    if (currentMapIdRef.current || mapRequestRef.current !== requestId) return;
    const mapId = initialMapId(data.maps, accountIdRef.current);
    if (mapId) await loadMap(mapId);
  };
  // Only a failed project list sets workspaceError, so this repeats just that.
  const listFailed = Boolean(user && workspaceError);
  useSaveRetry({ waiting: listFailed, pending: listFailed, retry: handleRetryLoading });

  // Opens an imported project as the current one. Returns notices about
  // anything the import had to leave out or adjust. folded: the places, in
  // outline order, of the ideas whose branches the other app showed collapsed.
  const handleImportProject = async (file, importId, folded = []) => {
    const epoch = accountEpochRef.current;
    const data = await api.importProject(file, importId);
    if (accountEpochRef.current !== epoch) return [];
    mapRequestRef.current += 1;
    navigationRequestRef.current += 1;
    setPendingNavigation(null);
    if (folded.length) {
      // Imported ideas are dated in outline order.
      const inOrder = [...data.nodes].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
      writePreference(branchPreferenceKey(accountIdRef.current, data.map.id), JSON.stringify(folded.map((index) => inOrder[index].id)));
    }
    tourSaveRef.current.receive(data.map);
    acceptSavedMap(data.map);
    applyLoadedMapState(data.map, data.nodes, data.edges);
    acceptWriteResponse();
    showToast(`Imported “${data.map.title}”`);
    return data.notices ?? [];
  };

  // Saves pending edits first, so the file holds everything shown.
  const handleExportProject = async (mapId, format) => {
    const epoch = accountEpochRef.current;
    await prepareVersionHistory();
    if (accountEpochRef.current !== epoch) throw new Error('Your session changed. Please try again.');
    return api.exportProject(mapId, format);
  };

  return {
    applyLoadedMapState,
    loadMap,
    refreshMapsList,
    handleCreateMap,
    handleRenameMap,
    handleDeleteMap,
    handleRestoreVersion,
    handleRetryLoading,
    handleImportProject,
    handleExportProject
  };
}
