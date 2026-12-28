import { MAX_IDEA_DESCRIPTION_LENGTH, MAX_IDEA_LABEL_LENGTH } from '../../shared/ideaFields.mjs';
import { api } from './api';
import { isPassingFailure } from './nodeSaveQueue.mjs';

const shortName = (label) => {
  const name = String(label || 'An idea').replace(/\s+/g, ' ').trim();
  return name.length > 60 ? `${name.slice(0, 59)}…` : name;
};

// Why the server refused an idea's change, in the words the editor uses.
function refusalReason(node, state) {
  const tooLong = (field, limit) => state.refused.includes(field) && node[field]?.length > limit;
  const count = (value) => value.toLocaleString('en-US');
  if (tooLong('label', MAX_IDEA_LABEL_LENGTH)) {
    return `Its title has ${count(node.label.length)} characters, and the limit is ${count(MAX_IDEA_LABEL_LENGTH)}.`;
  }
  if (tooLong('description', MAX_IDEA_DESCRIPTION_LENGTH)) {
    return `Its notes have ${count(node.description.length)} characters, and the limit is ${count(MAX_IDEA_DESCRIPTION_LENGTH)}.`;
  }
  return state.message;
}

// What the save notices report about edits that did not save, and the choices
// they offer: keep mine or take theirs after a conflict, and discard drafts that
// can no longer be saved because their idea or project is gone, or that were
// kept from an earlier visit. Built on each render from the save lanes' state.
export function createSaveRecovery({ workspace, persistence, undo, loadMap, showToast }) {
  const { currentMap, mapsRef } = workspace;
  const { dropUndoEntries } = undo;
  const {
    nodeSaveStates, tourSaveStates, mapSaveStates, structuralSaveStates, layoutSaveErrors,
    hierarchySaveRef, nodeSaveQueueRef, nodeRevisionsRef, nodeCreationsRef, editingGroupsRef,
    positionSaveRef, mapSaveRef, tourSaveRef, journalRef, structuralJournalRef, setRetainedDrafts, discardDrafts,
    sideJournalsRef, accountEpochRef, acceptSavedMap, retryRequested
  } = persistence;

  const contentStates = [nodeSaveStates, tourSaveStates, mapSaveStates, layoutSaveErrors].flatMap(Object.values);
  const otherSaveErrors = contentStates.some((state) => state.status === 'error');
  const structuralErrors = Object.values(structuralSaveStates).filter((state) => state.status === 'error');
  // Only claim edits are saved when the sole failures are this map's
  // reconciliations and every one of its raw writes reached the server.
  const canReloadFromServer = !otherSaveErrors && structuralErrors.length > 0 &&
    structuralErrors.every((state) => state.mapId === currentMap?.id) && hierarchySaveRef.current.canResync(currentMap?.id);

  const forgetNodeEdits = (id, mapId) => {
    editingGroupsRef.current.delete(id);
    dropUndoEntries((entry) => entry.type === 'UPDATE_NODE' && entry.mapId === mapId && entry.nodeId === id);
  };

  return {
    // Stays up while a failed save is tried again by itself. A refused change has
    // its own notice: retrying it unchanged cannot help.
    showSaveError: [...contentStates, ...Object.values(structuralSaveStates)].some((state) => (state.retrying && !state.refused && !retryRequested)
      || isPassingFailure(state) || (state.status === 'error' && !state.refused)),
    canReloadFromServer,
    // Structure the server will not take as it is: something it needs was deleted
    // elsewhere, or the change is not valid there. Retrying alone cannot save it.
    structuralDrafts: hierarchySaveRef.current.records().flatMap((record) => {
      const failed = Object.values(structuralSaveStates).filter((state) => state.mapId === record.mapId && [400, 404, 409, 413, 422].includes(state.httpStatus));
      if (!failed.length) return [];
      const missing = failed.some((state) => state.httpStatus === 404);
      return [{ ...record, message: missing
        ? 'This project or a parent idea was deleted elsewhere. Your pending project text is preserved.'
        : `A change to this project is not saved. ${failed[0].message} Your pending project text is preserved.` }];
    }),
    missingDrafts: Object.entries(nodeSaveStates)
      // The notice for an idea that could not be created already holds its text.
      .filter(([id, state]) => state.httpStatus === 404 && structuralSaveStates[`${state.mapId}:create:${id}`]?.httpStatus !== 404)
      .map(([id, state]) => ({ id, state, node: nodeSaveQueueRef.current.overlay({ id }) })),
    refusedDrafts: Object.entries(nodeSaveStates)
      .filter(([, state]) => state.refused)
      .map(([id, state]) => {
        const node = nodeSaveQueueRef.current.overlay({ id });
        const label = hierarchySaveRef.current.graph(state.mapId)?.nodes.find((row) => row.id === id)?.label ?? node.label;
        return { id, state, node, name: shortName(label), reason: refusalReason(node, state) };
      }),
    conflicts: Object.entries(nodeSaveStates).filter(([, state]) => state.conflict),

    // Tours the server will not store as they are. While the project exists, the
    // tour itself offers the same choice.
    tourDrafts: Object.entries(tourSaveStates)
      .filter(([, state]) => [400, 404, 409, 413, 422].includes(state.httpStatus))
      .map(([mapId, state]) => {
        const name = shortName(mapsRef.current.find((map) => map.id === mapId)?.title || 'a project');
        return { mapId, stops: tourSaveRef.current.stops(mapId), message: state.httpStatus === 404
          ? 'The project of a presentation tour was deleted elsewhere. Your unsaved tour is preserved.'
          : `The presentation tour of “${name}” is not saved. ${state.message} Your version is preserved.` };
      }),

    // Give up an unsaved tour and show the saved one.
    async discardTour(mapId) {
      const epoch = accountEpochRef.current;
      try {
        const { map } = await api.getMap(mapId).catch((error) => { if (error.status === 404) return {}; throw error; });
        if (accountEpochRef.current !== epoch) return;
        if (map) { tourSaveRef.current.reset(map); acceptSavedMap(map); }
        else tourSaveRef.current.forget(mapId);
        dropUndoEntries((entry) => entry.type === 'UPDATE_TOUR' && entry.mapId === mapId);
      } catch (error) {
        showToast(`The tour was not discarded. ${error.message}`);
      }
    },

    async discardRetained(key, record, kind) {
      const journal = { content: journalRef.current, structure: structuralJournalRef.current }[kind]
        || sideJournalsRef.current.find((side) => side.kind === kind).journal;
      await journal.discardRetained(key, record.id);
      setRetainedDrafts((drafts) => drafts.filter((draft) => draft.key !== key || draft.record.id !== record.id));
    },

    // A project deleted elsewhere: drop every unsaved edit kept for it.
    discardStructuralDraft(record) {
      for (const pending of nodeSaveQueueRef.current.snapshot()) if (pending.mapId === record.mapId) nodeSaveQueueRef.current.discard(pending.id);
      for (const [id, pending] of nodeCreationsRef.current) if (pending.mapId === record.mapId) nodeCreationsRef.current.delete(id);
      discardDrafts(record.mapId);
      hierarchySaveRef.current.forget(record.mapId);
      positionSaveRef.current.forget(record.mapId);
      mapSaveRef.current.discard(record.mapId);
      tourSaveRef.current.forget(record.mapId);
      if (currentMap?.id === record.mapId) loadMap(record.mapId);
    },

    // An idea deleted elsewhere: drop its unsaved text and its connections.
    discardMissingNode(id, state) {
      nodeSaveQueueRef.current.discard(id);
      hierarchySaveRef.current.editNodes(state.mapId, (rows) => rows.filter((node) => node.id !== id));
      hierarchySaveRef.current.editEdges(state.mapId, (rows) => rows.filter((edge) => edge.source_node_id !== id && edge.target_node_id !== id));
      forgetNodeEdits(id, state.mapId);
    },

    // A change the server refuses: show its copy again. Read that first, so
    // nothing is given up while the server cannot be reached.
    async discardRefused(id, state) {
      const epoch = accountEpochRef.current;
      try {
        const server = (await api.getMap(state.mapId)).nodes.find((node) => node.id === id);
        if (accountEpochRef.current !== epoch) return;
        const queue = nodeSaveQueueRef.current;
        queue.discardRefused(id);
        if (!server) return;
        if (!queue.hasNode(id)) nodeRevisionsRef.current.set(id, server.content_revision);
        hierarchySaveRef.current.editNodes(state.mapId, (rows) => rows.map((node) => node.id === id
          ? queue.overlay({ ...server, x: node.x, y: node.y }) : node));
      } catch (error) {
        showToast(`The change was not discarded. ${error.message}`);
      }
    },

    keepMine(id) {
      const server = nodeSaveQueueRef.current.resolve(id, true);
      nodeRevisionsRef.current.set(id, server.content_revision);
      nodeSaveQueueRef.current.flushNode(id);
    },

    takeTheirs(id, state) {
      const server = nodeSaveQueueRef.current.resolve(id, false);
      nodeRevisionsRef.current.set(id, server.content_revision);
      hierarchySaveRef.current.editNodes(state.mapId, (rows) => rows.map((node) => node.id === id
        ? { ...server, x: node.x, y: node.y } : node));
      forgetNodeEdits(id, state.mapId);
    }
  };
}
