import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, hasPendingMutations, subscribeToMapVersions, waitForPendingMutations } from './api';
import { createHierarchySaveCoordinator } from './hierarchySave.mjs';
import { createMapMetadataSaveCoordinator } from './mapMetadataSave.mjs';
import { createNodeSaveQueue, isPassingFailure } from './nodeSaveQueue.mjs';
import { createSaveBatcher } from './saveBatch.mjs';
import useSaveRetry from './useSaveRetry';
import { openPendingEditJournal } from './pendingEditJournal.mjs';
import { createPositionSaveCoordinator, mergePositionRecords } from './positionSave.mjs';
import { createSaveLifecycle } from './saveLifecycle.mjs';
import { createTourSaveCoordinator } from './tourSave.mjs';
import { executeGraphIntent, reviseGraphIntent } from './graphIntent.mjs';
import { mapRevision } from './mapRevision.mjs';
import { compactSiblingOrders, isHierarchy } from '../../shared/hierarchy.mjs';
import { randomId } from './randomId.mjs';

// Owns every save lane and the durable draft journals. Navigation and graph
// editing receive narrow callbacks from here instead of coordinating writes.
export default function useWorkspacePersistence({ workspace, showToast, dropUndoEntries }) {
  const { setCurrentMap, setMaps, setWorkspaceError, currentMapIdRef, mapRequestRef, mapsListRequestRef } = workspace;

  const [structuralSaveStates, setStructuralSaveStates] = useState({});
  const hierarchySaveRef = useRef(null);
  const resizePreviewsRef = useRef(new Map());
  const [nodeSaveStates, setNodeSaveStates] = useState({});
  const [mapSaveStates, setMapSaveStates] = useState({});
  const mapSaveRef = useRef(null);
  const [layoutSaveErrors, setLayoutSaveErrors] = useState({});
  const positionSaveRef = useRef(null);
  const [tourSaveStates, setTourSaveStates] = useState({});
  const tourSaveRef = useRef(null);
  const [newBuildId, setNewBuildId] = useState(null);

  const nodeSaveQueueRef = useRef(null);
  const nodeRevisionsRef = useRef(new Map());
  const editingGroupsRef = useRef(new Map());
  const journalRef = useRef(null);
  const structuralJournalRef = useRef(null);
  const sideJournalsRef = useRef([]);
  // Every lane with a restored journal, for the last write before the page goes.
  const journaledRef = useRef([]);
  const journalReadyRef = useRef(Promise.resolve());
  const [recoveryError, setRecoveryError] = useState('');
  const [retainedDrafts, setRetainedDrafts] = useState([]);
  const nodeCreationsRef = useRef(new Map());
  const draftCreationsRef = useRef(new Map());
  const uncommittedNewNodeIdRef = useRef(null);
  const accountEpochRef = useRef(0);

  const overlayResizePreview = useCallback((node) => {
    const preview = resizePreviewsRef.current.get(node.id);
    return preview ? { ...node, ...preview } : node;
  }, []);

  const sendIntent = useCallback(async (mapId, intent) => {
    const result = await executeGraphIntent(api, hierarchySaveRef.current.graph(mapId), mapId, intent);
    // Edits typed since the create build on what it stored, not on the row an
    // undone deletion had before, nor on one another device has changed since.
    for (const [id, revision] of Object.entries(result?.revisions || {})) nodeRevisionsRef.current.set(id, revision);
    return result;
  }, []);

  if (!hierarchySaveRef.current) {
    hierarchySaveRef.current = createHierarchySaveCoordinator({
      loadGraph: api.getMap,
      loadParents: api.getParentBranches,
      acceptNode: (node) => {
        // An idea with unsaved edits keeps the revision they were made on.
        if (Number.isSafeInteger(node.content_revision)
          && (!nodeSaveQueueRef.current?.hasNode(node.id) || !nodeRevisionsRef.current.has(node.id))) {
          nodeRevisionsRef.current.set(node.id, node.content_revision);
        }
        return nodeSaveQueueRef.current?.overlay(node) || node;
      },
      replay: sendIntent,
      revise: (mapId, intent) => reviseGraphIntent(hierarchySaveRef.current.graph(mapId), intent),
      reorder: api.reorderSiblings,
      onSaveChange: setStructuralSaveStates
    });
  }
  const workspaceGraphs = useSyncExternalStore(hierarchySaveRef.current.subscribe, hierarchySaveRef.current.getSnapshot);

  // Replies can arrive after a newer edit, navigation, or project rename.
  const acceptSavedMap = useCallback((map) => {
    if (!map) return;
    hierarchySaveRef.current.observeVersion(map);
    const advance = (current) => current?.id === map.id && mapRevision(current) <= mapRevision(map)
      ? mapSaveRef.current.overlay({ ...current, ...map }) : current;
    setCurrentMap(advance);
    setMaps((current) => current.some((item) => item.id === map.id)
      ? current.map(advance) : [...current, map]);
  }, [setCurrentMap, setMaps]);

  const acceptWriteResponse = useCallback((result) => {
    if (result?.map) acceptSavedMap(result.map);
    if (result?.node && !result.revisions && Number.isSafeInteger(result.node.content_revision)) nodeRevisionsRef.current.set(result.node.id, result.node.content_revision);
  }, [acceptSavedMap]);

  useEffect(() => subscribeToMapVersions(acceptSavedMap), [acceptSavedMap]);

  const persistNodeCreation = useCallback((mapId, input, reuseVersion = false) => {
    const payload = { ...input, operationId: randomId() };
    const restored = payload.restoreEdges || [];
    for (const { id } of [payload, ...(payload.restoreNodes || [])]) nodeRevisionsRef.current.delete(id);
    const created = new Set([payload, ...(payload.restoreNodes || [])].map(({ id }) => id));
    const edgeIds = [payload.parentNodeId && payload.edgeId, ...restored.map((edge) => edge.id)].filter(Boolean);
    return hierarchySaveRef.current.run(mapId, {
      key: `create:${payload.id}`,
      reuseVersion,
      resources: [...[payload, ...(payload.restoreNodes || [])].map(({ id }) => `node:${id}`), ...edgeIds.map((id) => `edge:${id}`)],
      // Connections to ideas outside this create wait until those are saved.
      reads: [payload.parentNodeId, ...restored.flatMap((edge) => [edge.source_node_id, edge.target_node_id])]
        .filter((id) => id && !created.has(id)).map((id) => `node:${id}`),
      parents: [payload.parentNodeId, ...restored.filter(isHierarchy).map((edge) => edge.source_node_id)],
      intent: { kind: 'createNode', payload, reuseVersion },
      write: (intent) => sendIntent(mapId, intent)
    });
  }, [sendIntent]);

  const watchNodeCreation = useCallback((nodeId, creation, promise) => {
    creation.promise = promise.then((result) => {
      if (nodeCreationsRef.current.get(nodeId) === creation) {
        creation.saved = true;
        nodeCreationsRef.current.delete(nodeId);
      }
      return result;
    });
    return creation.promise;
  }, []);

  const startNodeCreation = useCallback((mapId, payload) => {
    const creation = { payload, mapId, saved: false };
    nodeCreationsRef.current.set(payload.id, creation);
    watchNodeCreation(payload.id, creation, persistNodeCreation(mapId, payload));
    return creation;
  }, [persistNodeCreation, watchNodeCreation]);

  const retryNodeCreations = useCallback(() => {
    return Promise.allSettled([...nodeCreationsRef.current].map(([nodeId, creation]) =>
      watchNodeCreation(nodeId, creation, hierarchySaveRef.current.retry(creation.mapId, `create:${nodeId}`))));
  }, [watchNodeCreation]);

  const persistEdgeCreation = useCallback((mapId, payload, reuseVersion = false) => {
    return hierarchySaveRef.current.run(mapId, {
      reuseVersion,
      resources: [`edge:${payload.id}`],
      reads: [payload.source_node_id, payload.target_node_id].map((id) => `node:${id}`),
      parents: payload.kind === 'hierarchy' ? [payload.source_node_id] : [],
      intent: { kind: 'saveEdge', payload, reuseVersion },
      write: () => executeGraphIntent(api, hierarchySaveRef.current.graph(mapId), mapId, { kind: 'saveEdge', payload, reuseVersion })
    });
  }, []);

  function persistEdgeDeletion(mapId, edge, reuseVersion = false) {
    return hierarchySaveRef.current.run(mapId, {
      reuseVersion,
      resources: [`edge:${edge.id}`], removal: true,
      parents: isHierarchy(edge) ? [edge.source_node_id] : [],
      intent: { kind: 'deleteEdge', edgeId: edge.id, reuseVersion },
      write: () => api.deleteEdge(mapId, edge.id, reuseVersion)
    });
  }

  const persistBranchMove = useCallback((mapId, nodeId, beforeEdge, afterEdge, reuseVersion = false) => {
    const edge = afterEdge || beforeEdge;
    return hierarchySaveRef.current.run(mapId, {
      reuseVersion,
      resources: ['branch:structure', `edge:${edge.id}`],
      reads: [nodeId, afterEdge?.source_node_id].filter(Boolean).map((id) => `node:${id}`),
      parents: [beforeEdge?.source_node_id, afterEdge?.source_node_id],
      // Reconciliation must wait for an in-flight reparent just as it waits
      // for a disconnect: both remove membership from the former parent.
      removal: true,
      intent: { kind: 'moveBranch', edgeId: edge.id, reuseVersion },
      write: () => executeGraphIntent(api, hierarchySaveRef.current.graph(mapId), mapId, { kind: 'moveBranch', edgeId: edge.id, reuseVersion })
    });
  }, []);

  // moves are { nodeId, beforeEdge, afterEdge }, as moveBranches returns them.
  const persistBranchMoves = useCallback((mapId, moves, reuseVersion = false) => {
    const edgeOf = (move) => move.afterEdge || move.beforeEdge;
    const parents = [...new Set(moves.flatMap((move) => [move.beforeEdge?.source_node_id, move.afterEdge?.source_node_id]).filter(Boolean))];
    const intent = { kind: 'moveBranches', moves: moves.map((move) => ({ id: edgeOf(move).id, target_node_id: move.nodeId })), reuseVersion };
    return hierarchySaveRef.current.run(mapId, {
      reuseVersion,
      resources: ['branch:structure', ...moves.map((move) => `edge:${edgeOf(move).id}`)],
      reads: [...moves.map((move) => move.nodeId), ...parents].map((id) => `node:${id}`),
      parents, removal: true, intent,
      write: () => executeGraphIntent(api, hierarchySaveRef.current.graph(mapId), mapId, intent)
    });
  }, []);

  // insideIds are the ideas under this one that are deleted with it.
  function persistNodeDeletion(mapId, nodeId, incidentEdges, { insideIds = [], allowMissing = false, reuseVersion = false } = {}) {
    const intent = { kind: 'deleteNode', nodeId, ...(insideIds.length ? { insideIds } : {}), allowMissing, reuseVersion };
    return hierarchySaveRef.current.run(mapId, {
      reuseVersion,
      resources: [...[nodeId, ...insideIds].map((id) => `node:${id}`), ...incidentEdges.map((edge) => `edge:${edge.id}`)], removal: true,
      parents: incidentEdges.filter(isHierarchy).map((edge) => edge.source_node_id),
      intent,
      write: () => executeGraphIntent(api, hierarchySaveRef.current.graph(mapId), mapId, intent)
    });
  }

  if (!nodeSaveQueueRef.current) {
    const sendNodeSave = createSaveBatcher({ single: api.updateNode,
      many: (mapId, updates) => api.updateNodes(mapId, updates, updates[0].reuseVersion === true) });
    nodeSaveQueueRef.current = createNodeSaveQueue({
      // Every save carries the whole text, so a long one waits for a longer pause,
      // up to maxWait. The journal has it meanwhile.
      delay: 180, textDelay: (patch) => 1000 + (patch.description?.length || 0) / 250, maxWait: 5000,
      preserveFailed: true,
      capture: (_mapId, nodeId) => ({ expectedRevision: nodeRevisionsRef.current.get(nodeId) }),
      prepare: (_mapId, nodeId, patch, options) => {
        const textOnly = !options.reuseVersion && Object.keys(patch).every((field) => ['label', 'description', 'detail_view_mode'].includes(field));
        if (!editingGroupsRef.current.has(nodeId)) editingGroupsRef.current.set(nodeId, randomId());
        return { ...options, operationId: randomId(),
          expectedRevision: options.expectedRevision ?? nodeRevisionsRef.current.get(nodeId),
          ...(textOnly ? { editingGroup: editingGroupsRef.current.get(nodeId) } : {}) };
      },
      // An idea must exist on the server before its edits are sent.
      ready: async (mapId, nodeId) => {
        const epoch = accountEpochRef.current;
        const creation = nodeCreationsRef.current.get(nodeId);
        if (creation) {
          try {
            await creation.promise;
          } catch (error) {
            if (accountEpochRef.current !== epoch || nodeCreationsRef.current.get(nodeId) !== creation) throw new Error('Edit canceled', { cause: error });
            watchNodeCreation(nodeId, creation, hierarchySaveRef.current.retry(mapId, `create:${nodeId}`));
            await creation.promise;
          }
          if (!creation.saved || !hierarchySaveRef.current.graph(mapId)?.nodes.some((node) => node.id === nodeId)) throw new Error('Edit canceled');
        }
        if (accountEpochRef.current !== epoch) throw new Error('Session changed');
        await hierarchySaveRef.current.ensureNode(mapId, nodeId);
      },
      save: (mapId, nodeId, patch, options) => sendNodeSave(mapId, nodeId, { ...patch, markEdited: true, ...options,
        expectedRevision: options.expectedRevision ?? nodeRevisionsRef.current.get(nodeId) }),
      onChange: setNodeSaveStates,
      onSaved: (mapId, nodeId, patch, result) => {
        if (result?.node) {
          nodeRevisionsRef.current.set(nodeId, result.node.content_revision);
          // A replay can include intervening changes to fields outside the batch.
          const fields = result.replayed ? result.node : Object.fromEntries([...Object.keys(patch), 'updated_at'].map((key) => [key, result.node[key]]));
          hierarchySaveRef.current.editNodes(mapId, (rows) => rows.map((node) => node.id === nodeId
            ? nodeSaveQueueRef.current.overlay({ ...node, ...fields, x: node.x, y: node.y, content_revision: result.node.content_revision }) : node));
        }
        acceptWriteResponse(result);
      }
    });
  }

  if (!tourSaveRef.current) {
    tourSaveRef.current = createTourSaveCoordinator({
      save: api.saveTour,
      beforeSave: (mapId, stops) => Promise.all(stops.map((stop) => hierarchySaveRef.current.ensureNode(mapId, stop.node_id))),
      onChange: setTourSaveStates,
      onSaved: (map) => { acceptSavedMap(map); acceptWriteResponse(); }
    });
  }

  if (!mapSaveRef.current) {
    mapSaveRef.current = createMapMetadataSaveCoordinator({
      save: async (mapId, patch) => {
        try { return await api.updateMap(mapId, patch); }
        catch (error) {
          if (error.status !== 404) throw error;
          showToast(`“${patch.title}” was not renamed, because the project was deleted elsewhere.`);
        }
      },
      onChange: setMapSaveStates,
      onSaved: (_mapId, _id, _patch, result) => acceptWriteResponse(result)
    });
  }

  const restorePendingEdits = useCallback((accountId) => {
    const epoch = accountEpochRef.current;
    const restoring = (async () => {
      try {
        const journal = await openPendingEditJournal(accountId);
        if (accountEpochRef.current !== epoch) { await journal.close(); return; }
        const records = await journal.restore();
        if (accountEpochRef.current !== epoch) { await journal.close(); return; }
        journalRef.current = journal;
        setRetainedDrafts(journal.retained().map((draft) => ({ ...draft, kind: 'content' })));
        nodeSaveQueueRef.current.restore(records);
        // Called as a lane takes over its stored drafts, not before: its state
        // would replace them.
        const keepIn = (target, records) => {
          journaledRef.current.push({ journal: target, records });
          return async (snapshot) => {
            try { await target.save(snapshot); }
            catch (error) { if (accountEpochRef.current === epoch) setRecoveryError('Draft recovery is unavailable. Keep this tab open until your edits are saved.'); throw error; }
          };
        };
        nodeSaveQueueRef.current.setPersistence(keepIn(journal, nodeSaveQueueRef.current.snapshot));
        await nodeSaveQueueRef.current.checkpoint();
        const structural = await openPendingEditJournal(accountId, { kind: 'structure' });
        if (accountEpochRef.current !== epoch) { await structural.close(); return; }
        structuralJournalRef.current = structural;
        const operations = await structural.restore();
        setRetainedDrafts((drafts) => [...drafts, ...structural.retained().map((draft) => ({ ...draft, kind: 'structure' }))]);
        hierarchySaveRef.current.setPersistence(keepIn(structural, hierarchySaveRef.current.records));
        await hierarchySaveRef.current.restore(operations);
        // The other lanes. Two tabs' tours are kept apart for a person to choose
        // from; of two names or positions the later one stands.
        for (const { kind, lane, merge } of [
          { kind: 'tour', lane: tourSaveRef.current },
          { kind: 'metadata', lane: mapSaveRef.current, merge: (_, newer) => newer },
          { kind: 'layout', lane: positionSaveRef.current, merge: mergePositionRecords }
        ]) {
          if (accountEpochRef.current !== epoch) return;
          const side = await openPendingEditJournal(accountId, { kind });
          if (accountEpochRef.current !== epoch) { await side.close(); return; }
          sideJournalsRef.current.push({ kind, lane, journal: side });
          const drafts = await side.restore({ merge });
          if (accountEpochRef.current !== epoch) return;
          setRetainedDrafts((current) => [...current, ...side.retained().map((draft) => ({ ...draft, kind }))]);
          lane.setPersistence(keepIn(side, lane.records));
          await lane.restore(drafts);
        }
        setRecoveryError('');
      } catch (_) {
        if (accountEpochRef.current === epoch) setRecoveryError('Draft recovery is unavailable. Keep this tab open until your edits are saved.');
      }
    })();
    journalReadyRef.current = restoring;
    return restoring;
  }, []);

  const getSaveLifecycle = useCallback(() => {
    const epoch = accountEpochRef.current;
    return createSaveLifecycle({
      metadata: mapSaveRef.current, content: nodeSaveQueueRef.current,
      hierarchy: hierarchySaveRef.current, tours: tourSaveRef.current,
      creations: { flushAll: retryNodeCreations }, positions: positionSaveRef.current,
      mutations: waitForPendingMutations, mutationsPending: hasPendingMutations,
      active: () => accountEpochRef.current === epoch
    });
  }, [retryNodeCreations]);

  useEffect(() => {
    const warnBeforeLeaving = (event) => {
      if (!getSaveLifecycle().hasPending()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [getSaveLifecycle]);

  const discardDrafts = useCallback((mapId) => {
    const ids = new Set([...draftCreationsRef.current].filter(([, draft]) => draft.mapId === mapId).map(([id]) => id));
    if (!ids.size) return;
    hierarchySaveRef.current.editNodes(mapId, (rows) => rows.filter((node) => !ids.has(node.id)));
    hierarchySaveRef.current.editEdges(mapId, (rows) => compactSiblingOrders(rows.filter((edge) => !ids.has(edge.source_node_id) && !ids.has(edge.target_node_id))));
    for (const id of ids) {
      draftCreationsRef.current.delete(id);
      hierarchySaveRef.current.draft(mapId, id, false);
    }
    if (ids.has(uncommittedNewNodeIdRef.current)) uncommittedNewNodeIdRef.current = null;
  }, [draftCreationsRef, hierarchySaveRef, uncommittedNewNodeIdRef]);

  if (!positionSaveRef.current) {
    positionSaveRef.current = createPositionSaveCoordinator({
      save: api.batchUpdateNodes,
      graph: (mapId) => hierarchySaveRef.current.graph(mapId),
      generation: (mapId) => hierarchySaveRef.current.generation(mapId),
      beforeSave: (mapId, positions) => Promise.all(positions.map(({ id }) => hierarchySaveRef.current.ensureNode(mapId, id))),
      onChange: setLayoutSaveErrors
    });
  }
  const overlayPendingPositions = useCallback((mapId, incoming, readEpoch) => positionSaveRef.current.overlay(mapId, incoming, readEpoch), []);
  const savePositions = useCallback((mapId, positions) => positionSaveRef.current.save(mapId, positions), []);

  const flushAllSaves = useCallback(async () => {
    const lifecycle = getSaveLifecycle();
    await journalReadyRef.current;
    return lifecycle.flushAll();
  }, [getSaveLifecycle]);
  const flushAllSavesRef = useRef(flushAllSaves);
  flushAllSavesRef.current = flushAllSaves;
  // The notice hides while the retry a person asked for runs, as an answer to
  // the click. It stays up during automatic ones, which would make it blink.
  const [retryRequested, setRetryRequested] = useState(false);
  const retrySaving = async () => {
    setRetryRequested(true);
    try { return await flushAllSaves(); } finally { setRetryRequested(false); }
  };
  const saveStates = [nodeSaveStates, structuralSaveStates, mapSaveStates, tourSaveStates, layoutSaveErrors].flatMap(Object.values);
  useSaveRetry({ waiting: saveStates.some(isPassingFailure), pending: saveStates.length > 0, retry: flushAllSaves });

  const reloadAfterSaving = useCallback(async () => {
    if (await flushAllSaves()) { window.location.reload(); return true; }
    showToast('Save or resolve your pending changes before reloading.');
    return false;
  }, [flushAllSaves, showToast]);

  useEffect(() => {
    const flush = () => {
      for (const { journal, records } of journaledRef.current) {
        try { journal.saveNow(records()); } catch { /* The ordinary saves report a journal that fails. */ }
      }
      flushAllSavesRef.current().catch(() => {});
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    const onBuild = (event) => setNewBuildId(event.detail);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('turbo:build-changed', onBuild);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('turbo:build-changed', onBuild);
    };
  }, []);

  // Shows what the server has, except where this tab has unsaved changes.
  const refreshGraph = useCallback(async (mapId) => {
    const store = hierarchySaveRef.current;
    const generation = store.generation(mapId);
    const positionReadEpoch = positionSaveRef.current.epoch(mapId);
    const data = await api.getMap(mapId);
    data.nodes = overlayPendingPositions(mapId, data.nodes || [], positionReadEpoch).map(overlayResizePreview);
    store.receive(mapId, data, generation);
    acceptWriteResponse({ map: data.map });
    return data.map;
  }, [acceptWriteResponse, overlayPendingPositions, overlayResizePreview]);

  // Offered when Retry cannot converge: every raw write already reached the
  // server (canResync), so adopting the server's graph loses only order intent.
  const reloadFromServer = async () => {
    const mapId = currentMapIdRef.current;
    const store = hierarchySaveRef.current;
    if (!mapId || !store.canResync(mapId)) return;
    const epoch = accountEpochRef.current;
    const positionReadEpoch = positionSaveRef.current.epoch(mapId);
    try {
      const data = await api.getMap(mapId);
      if (accountEpochRef.current !== epoch || currentMapIdRef.current !== mapId || !store.canResync(mapId)) return;
      // Invalidate older loads so they cannot reapply the out-of-sync graph.
      mapRequestRef.current += 1;
      mapsListRequestRef.current += 1;
      data.nodes = overlayPendingPositions(mapId, data.nodes || [], positionReadEpoch).map(overlayResizePreview);
      store.reset(mapId, data);
      dropUndoEntries((entry) => entry.mapId === mapId);
      acceptWriteResponse();
    } catch (error) {
      showToast(error.message || 'Could not reload this project.');
    }
  };

  const resetPersistence = useCallback(() => {
    accountEpochRef.current += 1;
    for (const { lane, journal } of sideJournalsRef.current) {
      const kept = lane.checkpoint();
      lane.setPersistence(null);
      kept.catch(() => {}).then(() => journal.close());
    }
    sideJournalsRef.current = [];
    journaledRef.current = [];
    mapSaveRef.current.clear();
    const contentCheckpoint = nodeSaveQueueRef.current.checkpoint();
    const contentJournal = journalRef.current;
    nodeSaveQueueRef.current.setPersistence(null);
    nodeSaveQueueRef.current.clear();
    nodeRevisionsRef.current.clear();
    contentCheckpoint.catch(() => {}).then(() => contentJournal?.close());
    journalRef.current = null;
    setRecoveryError('');
    setRetainedDrafts([]);
    resizePreviewsRef.current.clear();
    tourSaveRef.current.clear();
    nodeCreationsRef.current.clear();
    draftCreationsRef.current.clear();
    const structureCheckpoint = hierarchySaveRef.current.checkpoint();
    const structureJournal = structuralJournalRef.current;
    hierarchySaveRef.current.setPersistence(null);
    hierarchySaveRef.current.clear();
    structureCheckpoint.catch(() => {}).then(() => structureJournal?.close());
    structuralJournalRef.current = null;
    positionSaveRef.current.clear();
    setLayoutSaveErrors({});
    uncommittedNewNodeIdRef.current = null;
    setWorkspaceError('');
  }, [setWorkspaceError]);

  const prepareVersionHistory = useCallback(async () => {
    if (!(await flushAllSavesRef.current())) throw new Error('Your changes could not be saved. Resolve conflicts or retry saving before continuing.');
  }, []);

  return {
    hierarchySaveRef,
    workspaceGraphs,
    structuralSaveStates,
    nodeSaveQueueRef,
    nodeSaveStates,
    nodeRevisionsRef,
    editingGroupsRef,
    nodeCreationsRef,
    draftCreationsRef,
    uncommittedNewNodeIdRef,
    mapSaveRef,
    mapSaveStates,
    tourSaveRef,
    tourSaveStates,
    positionSaveRef,
    layoutSaveErrors,
    resizePreviewsRef,
    overlayResizePreview,
    overlayPendingPositions,
    savePositions,
    acceptSavedMap,
    acceptWriteResponse,
    persistNodeCreation,
    startNodeCreation,
    persistEdgeCreation,
    persistEdgeDeletion,
    persistBranchMove,
    persistBranchMoves,
    persistNodeDeletion,
    retryNodeCreations,
    restorePendingEdits,
    resetPersistence,
    getSaveLifecycle,
    flushAllSaves,
    flushAllSavesRef,
    retrySaving,
    retryRequested,
    reloadAfterSaving,
    reloadFromServer,
    refreshGraph,
    prepareVersionHistory,
    discardDrafts,
    journalRef,
    structuralJournalRef,
    sideJournalsRef,
    retainedDrafts,
    setRetainedDrafts,
    recoveryError,
    newBuildId,
    accountEpochRef
  };
}
