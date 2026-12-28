// Projects and selection have independent snapshots so a consumer can subscribe
// to one field without rendering for every unrelated workspace change.
export function createWorkspaceStore(initial = {}) {
  let state = { maps: [], currentMap: null, selectedNodeId: null, selectedTogether: [], ...initial };
  const listeners = new Set();
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    get: (key) => state[key],
    set(key, update) {
      const value = typeof update === 'function' ? update(state[key]) : update;
      if (Object.is(value, state[key])) return;
      state = { ...state, [key]: value };
      for (const listener of listeners) listener();
    }
  };
}
