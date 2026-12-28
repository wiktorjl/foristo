import { createNodeSaveQueue } from './nodeSaveQueue.mjs';
import { mapRevision } from './mapRevision.mjs';

export function readTour(map) {
  return Array.isArray(map?.tour_stops) ? map.tour_stops : JSON.parse(map?.tour_stops || '[]');
}

// Retain each project's intended tour across refreshes, switches, failed writes
// and, through the journal, closed tabs and ended sessions. The shared queue
// serializes full tour replacements and explicit retry: a save whose reply was
// lost is repeated as it was, so the tour it may have stored is not mistaken for
// another tab's.
export function createTourSaveCoordinator({ save, beforeSave, onChange, onSaved = () => {}, delay = 180 }) {
  const bases = new Map();
  let states = {};
  const notify = () => onChange(Object.fromEntries(Object.entries(states).map(([id, state]) => [
    id, { ...state, error: bases.get(id)?.error || '' }
  ])));
  const receive = (map) => {
    const base = bases.get(map.id);
    if (!base) bases.set(map.id, { id: map.id, stops: readTour(map), revision: mapRevision(map) });
    else if (mapRevision(map) >= base.revision) {
      base.stops = readTour(map);
      base.revision = mapRevision(map);
    }
    notify();
  };
  const queue = createNodeSaveQueue({
    delay, preserveFailed: true,
    // A draft keeps the tour it was based on, so a newer one is never replaced.
    describe: (id) => ({ expectedStops: bases.get(id)?.expected }),
    ready: beforeSave && (async (mapId) => {
      const base = bases.get(mapId);
      try { await beforeSave(mapId, queue.overlay({ id: mapId, stops: [] }).stops); }
      catch (error) {
        const message = 'Save pending ideas before saving the tour.';
        if (bases.get(mapId) === base) base.error = message;
        throw new Error(message, { cause: error });
      }
    }),
    save: async (mapId, id, { stops }, { reuseVersion = false } = {}) => {
      const base = bases.get(mapId);
      try {
        const result = await save(mapId, { stops, expectedStops: base.expected, reuseVersion });
        if (bases.get(mapId) !== base) return;
        base.expected = readTour(result.map);
        base.error = '';
        receive(result.map);
        onSaved(result.map);
      } catch (error) {
        if (bases.get(mapId) === base) base.error = error.message;
        throw error;
      }
    },
    onChange: (next) => { states = next; notify(); }
  });
  return {
    receive,
    stops: (mapId) => queue.overlay(bases.get(mapId) || { id: mapId, stops: [] }).stops,
    edit(mapId, stops, options) {
      const base = bases.get(mapId);
      if (!base) throw new Error('Load this project before editing its tour.');
      if (!states[mapId]) base.expected = base.stops;
      queue.enqueue(mapId, mapId, { stops }, options);
    },
    setPersistence: queue.setPersistence,
    checkpoint: queue.checkpoint,
    records: queue.snapshot,
    restore(records) {
      for (const { id, expectedStops } of records) {
        bases.set(id, { id, stops: [], revision: 0, ...bases.get(id), expected: expectedStops });
      }
      queue.restore(records);
    },
    flushAll: queue.flushAll,
    hasPending: queue.hasPending,
    status: queue.status,
    forget(mapId) {
      const running = queue.discard(mapId);
      bases.delete(mapId);
      return running;
    },
    reset(map) {
      queue.discard(map.id);
      bases.delete(map.id);
      receive(map);
    },
    clear() { bases.clear(); queue.clear(); }
  };
}
