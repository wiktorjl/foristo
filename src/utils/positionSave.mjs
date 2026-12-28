// Layout is independent of content history, but remains an ordered per-project
// lane so a retry never rewinds a newer drag or overtakes a node's creation.
export function createPositionSaveCoordinator({ save, graph, generation, beforeSave = async () => {}, onChange = () => {} }) {
  const states = new Map();
  let scope = 0;
  let persist = null;
  let persistence = Promise.resolve();
  // known holds each idea's last position from the server, moved where it was
  // there before the first unsaved move, and restored what the journal brought
  // back from an earlier visit.
  const stateFor = (id) => {
    if (!states.has(id)) states.set(id, { epoch: 0, dirty: new Set(), touched: new Set(), known: new Map(), moved: new Map(), restored: new Map(),
      tail: Promise.resolve(), pending: false, error: null });
    return states.get(id);
  };
  const notify = () => onChange(Object.fromEntries([...states].filter(([, state]) => state.error)
    .map(([id, state]) => [id, { status: 'error', mapId: id, message: state.error.message, httpStatus: state.error.status }])));
  const intendedPositions = (mapId, state, patches = new Map()) => [
    ...(graph(mapId)?.nodes || []).filter((node) => state.dirty.has(node.id) && !state.restored.has(node.id))
      .map(({ id, x, y }) => patches.get(id) || { id, x, y }),
    ...state.restored.values()];
  const records = () => [...states].filter(([, state]) => state.pending).map(([mapId, state]) => ({ id: mapId, mapId,
    positions: intendedPositions(mapId, state).map((position) => ({ from: state.moved.get(position.id), ...position })) }));
  const checkpoint = () => {
    if (!persist) return persistence;
    const writer = persist, saved = records();
    persistence = persistence.catch(() => {}).then(() => writer(saved));
    persistence.catch(() => {});
    return persistence;
  };
  const settle = (state) => {
    state.pending = false;
    state.error = null;
    for (const settled of [state.dirty, state.moved, state.restored]) settled.clear();
    checkpoint();
    notify();
  };
  const write = (mapId, positions) => {
    const state = stateFor(mapId);
    const context = scope;
    const graphGeneration = generation(mapId);
    const patches = new Map(positions.map((position) => [position.id, position]));
    for (const id of patches.keys()) {
      const from = state.restored.has(id) ? state.restored.get(id).from : !state.dirty.has(id) && state.known.get(id);
      if (from) state.moved.set(id, from);
      state.dirty.add(id);
      state.touched.add(id);
      state.restored.delete(id);
    }
    state.epoch++;
    const payload = intendedPositions(mapId, state, patches);
    const token = Symbol();
    state.token = token;
    state.pending = true;
    checkpoint();
    const sameContext = () => scope === context && states.get(mapId) === state && generation(mapId) === graphGeneration;
    const active = () => sameContext() && state.token === token;
    const task = state.tail.catch(() => {}).then(async () => {
      if (!sameContext()) return;
      try {
        await beforeSave(mapId, payload);
        if (!sameContext()) return;
        await save(mapId, payload);
        if (sameContext()) {
          state.epoch++;
          for (const { id, x, y } of payload) state.known.set(id, { x, y });
        }
        if (active()) settle(state);
      } catch (error) {
        // Positions of a project deleted elsewhere have nothing left to arrange.
        if (active() && error.status === 404) settle(state);
        else if (active()) { state.error = error; notify(); }
        throw error;
      }
    });
    state.tail = task;
    return task;
  };
  return {
    save: write,
    epoch: (id) => states.get(id)?.epoch || 0,
    readEpochs: () => new Map([...states].map(([id, state]) => [id, state.epoch])),
    overlay(mapId, incoming, readEpoch) {
      const state = stateFor(mapId);
      const stale = readEpoch !== undefined && readEpoch !== state.epoch;
      for (const { id, x, y } of incoming) if (!stale || !state.touched.has(id)) state.known.set(id, { x, y });
      if (!state.pending && !stale) return incoming;
      const ids = stale ? state.touched : state.dirty;
      const intended = new Map((graph(mapId)?.nodes || []).filter((node) => ids.has(node.id)).map((node) => [node.id, node]));
      for (const [id, position] of state.restored) intended.set(id, position);
      return incoming.map((node) => intended.has(node.id) ? { ...node, x: intended.get(node.id).x, y: intended.get(node.id).y } : node);
    },
    setPersistence(writer) { persist = writer; },
    checkpoint,
    records,
    // Send what an earlier visit could not. Each move carries the position it
    // started from, so the server skips an idea moved on another device since.
    restore: (records) => Promise.allSettled(records.map(({ mapId, positions }) => {
      const state = stateFor(mapId);
      for (const position of positions) {
        state.dirty.add(position.id);
        state.touched.add(position.id);
        state.restored.set(position.id, position);
      }
      return write(mapId, []);
    })),
    hasPending: () => [...states.values()].some((state) => state.pending),
    status(mapId) {
      const pending = [...states].filter(([id, state]) => state.pending && (!mapId || mapId === id));
      return pending.some(([, state]) => state.error) ? 'error' : pending.length ? 'saving' : 'saved';
    },
    async flushAll() {
      await Promise.allSettled([...states.values()].map((state) => state.tail));
      await Promise.allSettled([...states].filter(([, state]) => state.pending).map(([mapId, state]) => write(mapId,
        (graph(mapId)?.nodes || []).filter((node) => state.dirty.has(node.id) && !state.restored.has(node.id)).map(({ id, x, y }) => ({ id, x, y })))));
      return ![...states.values()].some((state) => state.pending);
    },
    forget(id) { states.delete(id); checkpoint(); notify(); },
    clear() { scope++; states.clear(); checkpoint(); notify(); }
  };
}

// Two closed tabs moved ideas of one project: the later move of each wins.
export const mergePositionRecords = (older, newer) => ({ ...newer,
  positions: [...new Map([...older.positions, ...newer.positions].map((position) => [position.id, position])).values()] });
