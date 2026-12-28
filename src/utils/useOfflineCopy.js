import { useCallback, useEffect, useRef, useState } from 'react';
import { getStoredToken } from './api';
import { clearOfflineCopy, offlineSupported, openOfflineCopy } from './offlineCopy.mjs';

const SAVE_DELAY_MS = 2000;
const ignore = () => {};

// The browser fetches the worker again when the image's build changes.
function registerServiceWorker() {
  const build = document.querySelector('meta[name="turbo-build-id"]')?.getAttribute('content');
  navigator.serviceWorker.register(new URL(`sw.js${build ? `?build=${encodeURIComponent(build)}` : ''}`, document.baseURI)).catch(ignore);
}

// Keeps this browser's copy of the workspace up to date, for opening the app
// while the server cannot be reached. `offline` says that the workspace shows
// that copy, which the server has not confirmed since; useSession ends it.
// Keeping a copy is best effort: a failure never disturbs the workspace.
export default function useOfflineCopy({ workspace, persistence }) {
  const { user, mapRecords, currentMap } = workspace;
  const { workspaceGraphs, draftCreationsRef } = persistence;
  const [offline, setOfflineState] = useState(false);
  const offlineRef = useRef(false);
  const setOffline = useCallback((value) => { offlineRef.current = value; setOfflineState(value); }, []);
  const copyRef = useRef(null);

  // The copy of the stored session. It exists only where the app can open offline.
  const open = useCallback(async () => {
    const token = getStoredToken();
    if (!token || !import.meta.env.PROD || !offlineSupported()) return null;
    if (copyRef.current?.token === token) return copyRef.current;
    const copy = { token, ...await openOfflineCopy(token) };
    if (getStoredToken() !== token) { copy.close(); return null; }
    copyRef.current?.close();
    copyRef.current = copy;
    return copy;
  }, []);
  // Called once the server has confirmed the session.
  const begin = useCallback(async ({ user: account, allowSignups }) => {
    try {
      const copy = await open();
      if (!copy) return;
      await copy.begin(account, Boolean(allowSignups));
      registerServiceWorker();
    } catch { /* See above. */ }
  }, [open]);
  const readSession = useCallback(async () => {
    try { return await (await open())?.readSession() ?? null; } catch { return null; }
  }, [open]);
  const readProject = useCallback(async (mapId) => {
    try { return await (await open())?.readProject(mapId) ?? null; } catch { return null; }
  }, [open]);
  // At sign-out. The page then keeps nothing more until a session begins.
  const forget = useCallback(() => {
    copyRef.current?.close();
    copyRef.current = null;
    setOffline(false);
    if (import.meta.env.PROD && offlineSupported()) clearOfflineCopy().catch(ignore);
  }, [setOffline]);

  const savesRef = useRef(new Map());
  const later = useCallback((name, save) => {
    clearTimeout(savesRef.current.get(name)?.timer);
    const run = (options) => {
      clearTimeout(savesRef.current.get(name)?.timer);
      savesRef.current.delete(name);
      const copy = copyRef.current;
      // Another tab may have signed out, and deleted the copy.
      if (copy && getStoredToken() === copy.token) save(copy, options).catch(ignore);
    };
    savesRef.current.set(name, { run, timer: setTimeout(run, SAVE_DELAY_MS, {}) });
  }, []);
  useEffect(() => {
    if (user && mapRecords.length) later('maps', (copy, options) => copy.saveMaps(mapRecords, options));
  }, [user, mapRecords, later]);
  const openedRef = useRef({ id: null, at: 0 });
  const graph = workspaceGraphs.graphs.get(currentMap?.id);
  useEffect(() => {
    if (!user || !currentMap || !graph?.nodes.length) return;
    if (openedRef.current.id !== currentMap.id) openedRef.current = { id: currentMap.id, at: Date.now() };
    const { at } = openedRef.current;
    // An idea that is still being named exists nowhere else yet.
    const draft = (id) => draftCreationsRef.current.has(id);
    later(`map:${currentMap.id}`, (copy, options) => copy.saveProject({ map: currentMap,
      nodes: graph.nodes.filter((node) => !draft(node.id)),
      edges: graph.edges.filter((edge) => !draft(edge.source_node_id) && !draft(edge.target_node_id)) }, at, options));
  }, [user, currentMap, graph, later, draftCreationsRef]);
  // What was saved on the server a moment ago is in no journal any more, so it
  // must be in the copy before the page goes.
  useEffect(() => {
    const saves = savesRef.current;
    const flush = () => { for (const { run } of [...saves.values()]) run({ closing: true }); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', flush); };
  }, []);

  return { offline, offlineRef, setOffline, begin, readSession, readProject, forget };
}
