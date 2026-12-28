import { api } from './api';

// The open project's presentation tour: its stops and save state, edits that
// undo restores, and reloading the server's copy after a save failed.
export function createTourEditing({ workspace, persistence, undo }) {
  const { currentMap, currentMapIdRef } = workspace;
  const { tourSaveRef, tourSaveStates, acceptSavedMap, accountEpochRef } = persistence;
  const { pushUndoAction, dropUndoEntries } = undo;
  return {
    stops: currentMap ? tourSaveRef.current.stops(currentMap.id) : [],
    saveState: currentMap ? tourSaveStates[currentMap.id] : undefined,

    update(stops, group) {
      if (!currentMap) return;
      const before = tourSaveRef.current.stops(currentMap.id);
      if (JSON.stringify(before) === JSON.stringify(stops)) return;
      tourSaveRef.current.edit(currentMap.id, stops);
      pushUndoAction({ type: 'UPDATE_TOUR', mapId: currentMap.id, nodeId: 'tour', group,
        beforePatch: { stops: before }, afterPatch: { stops } });
    },

    async reload() {
      const mapId = currentMap.id;
      const epoch = accountEpochRef.current;
      await tourSaveRef.current.flushAll();
      const data = await api.getMap(mapId);
      if (accountEpochRef.current !== epoch || currentMapIdRef.current !== mapId) return;
      tourSaveRef.current.reset(data.map);
      acceptSavedMap(data.map);
      dropUndoEntries((entry) => entry.type === 'UPDATE_TOUR' && entry.mapId === mapId);
    }
  };
}
