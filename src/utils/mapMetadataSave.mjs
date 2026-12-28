import { createNodeSaveQueue } from './nodeSaveQueue.mjs';

// Metadata does not advance content history revisions. Give reads their own
// epoch so a project list requested before a rename cannot rewind its title.
export function createMapMetadataSaveCoordinator({ save, onChange, onSaved, delay = 180 }) {
  const intended = new Map();
  const epochs = new Map();
  const advance = (id) => epochs.set(id, (epochs.get(id) || 0) + 1);
  const queue = createNodeSaveQueue({
    delay, onChange, onSaved,
    save: async (mapId, id, patch) => {
      const current = intended.get(id);
      const result = await save(mapId, patch);
      if (intended.get(id) === current) advance(id);
      return result;
    }
  });
  return {
    edit(mapId, patch) {
      const current = intended.get(mapId) || {};
      Object.assign(current, patch);
      intended.set(mapId, current);
      advance(mapId);
      queue.enqueue(mapId, mapId, patch);
    },
    readEpochs: () => new Map(epochs),
    epoch: (mapId) => epochs.get(mapId) || 0,
    overlay(map, readEpoch = epochs.get(map.id) || 0) {
      const stale = readEpoch !== (epochs.get(map.id) || 0);
      return queue.overlay(stale ? { ...map, ...intended.get(map.id) } : map);
    },
    setPersistence: queue.setPersistence,
    checkpoint: queue.checkpoint,
    records: queue.snapshot,
    restore(records) {
      queue.restore(records.map((record) => ({ ...record, batch: null, patch: { ...record.batch?.patch, ...record.patch } })));
      for (const { id } of records) { intended.set(id, queue.overlay({ id })); advance(id); }
    },
    flushAll: queue.flushAll,
    hasPending: queue.hasPending,
    status: queue.status,
    discard(mapId) {
      intended.delete(mapId);
      epochs.delete(mapId);
      return queue.discard(mapId);
    },
    clear() { intended.clear(); epochs.clear(); queue.clear(); }
  };
}
