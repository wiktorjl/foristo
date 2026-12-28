// One ordered drain for logout, history/export, navigation and explicit retry.
// Uploads can enqueue content after their bytes settle, so drain a second time.
export function createSaveLifecycle({ metadata, creations, hierarchy, content, positions, tours,
  mutations = async () => {}, mutationsPending = () => false, active = () => true }) {
  const lanes = [metadata, creations, hierarchy, content, positions, tours].filter(Boolean);
  const stateLanes = [metadata, hierarchy, content, positions, tours].filter(Boolean);
  return {
    hasPending: () => mutationsPending() || stateLanes.some((lane) => lane.hasPending()),
    status(mapId) {
      const states = stateLanes.map((lane) => lane.status?.(mapId) || (lane.hasPending() ? 'saving' : 'saved'));
      return states.includes('error') ? 'error' : states.includes('saving') ? 'saving' : 'saved';
    },
    async flushAll() {
      // One lane that cannot save does not keep the others from trying.
      let saved = true;
      for (const lane of lanes) {
        if (!active()) return false;
        if ((await lane.flushAll()) === false) saved = false;
      }
      if (!saved) return false;
      await mutations();
      if (!active()) return false;
      // Uploads can enqueue content or structural writes after their bytes land.
      for (const lane of [content, hierarchy, positions, tours].filter(Boolean)) {
        if ((await lane.flushAll()) === false || !active()) return false;
      }
      return true;
    }
  };
}
