import { useCallback, useEffect, useRef, useState } from 'react';
import { api, TOKEN_KEY, getStoredToken, setStoredToken } from './api';
import { initialMapId } from './mapViewPreference.mjs';
import { browserStorage } from './preferences.mjs';
import useSaveRetry from './useSaveRetry';

// How long to wait for the server before opening the kept copy, and for unsaved
// edits to be tried again before showing it.
const OFFLINE_AFTER_MS = 4000;
const OFFLINE_RESTORE_MS = 8000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Authentication owns the account boundary. Persistence and workspace UI are
// reset as one transaction so no request or draft can cross sessions.
export default function useSession({ workspace, persistence, offlineCopy, mapController, resetUiState, showToast }) {
  const { user, setUser, authChecked, setAuthChecked, allowSignups, setAllowSignups, accountIdRef, setMaps, mapsRef, currentMapIdRef } = workspace;
  const { accountEpochRef, restorePendingEdits, resetPersistence, refreshGraph, mapSaveRef, flushAllSavesRef } = persistence;
  const { offline, setOffline, begin: beginOfflineCopy, readSession, forget: forgetOfflineCopy } = offlineCopy;
  const { refreshMapsList, loadMap } = mapController;

  const initAuthRanRef = useRef(false);
  const openingRef = useRef(false);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);

  const resetSessionState = useCallback(() => {
    resetPersistence();
    resetUiState();
    setUser(null);
  }, [resetPersistence, resetUiState, setUser]);
  // Another tab that ends the session deletes the kept copy itself.
  const endSession = useCallback(() => {
    forgetOfflineCopy();
    resetSessionState();
  }, [forgetOfflineCopy, resetSessionState]);

  // Opens this browser's copy of the workspace, with the unsaved edits kept
  // beside it. Returns false when there is none.
  const openOfflineCopy = useCallback(async (currentSession) => {
    const kept = await readSession();
    if (!kept || !currentSession()) return false;
    setOffline(true);
    setSessionUnavailable(false);
    setUser(kept.user);
    accountIdRef.current = kept.user.id;
    setAllowSignups(kept.allowSignups);
    // Restoring also tries to save, which can take long on a poor connection.
    await Promise.race([restorePendingEdits(kept.user.id), wait(OFFLINE_RESTORE_MS)]);
    if (!currentSession()) return true;
    const maps = kept.maps.map((map) => mapSaveRef.current.overlay(map));
    setMaps(maps);
    mapsRef.current = maps;
    const mapId = initialMapId(maps.filter((map) => kept.projects.includes(map.id)), kept.user.id);
    if (mapId) await loadMap(mapId);
    return true;
  }, [accountIdRef, loadMap, mapSaveRef, mapsRef, readSession, restorePendingEdits, setAllowSignups, setMaps, setOffline, setUser]);

  // Opens the workspace of the stored session. Only the server's 401 ends a
  // session (see api.js); any other failure says nothing about it, so the token
  // is kept and the check repeated.
  const openStoredSession = useCallback(async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    const token = getStoredToken();
    const epoch = accountEpochRef.current;
    const currentSession = () => accountEpochRef.current === epoch && getStoredToken() === token;
    try {
      if (!token) return;
      let res;
      try {
        // Without an answer, a kept copy opens soon; there may be none.
        const asked = api.getMe();
        asked.catch(() => {});
        res = await Promise.race([asked, wait(OFFLINE_AFTER_MS)]) || (await readSession() ? null : await asked);
        if (!res?.user) throw new Error('The server did not say whose session this is.');
      } catch {
        if (currentSession()) {
          if (!await openOfflineCopy(currentSession) && currentSession()) setSessionUnavailable(true);
          return;
        }
      }
      setSessionUnavailable(false);
      if (!res || !currentSession()) return;
      setUser(res.user);
      accountIdRef.current = res.user.id;
      setAllowSignups(Boolean(res.allowSignups));
      beginOfflineCopy(res);
      await restorePendingEdits(res.user.id);
      if (!currentSession()) return;
      const listData = await refreshMapsList();
      const mapId = initialMapId(listData.maps, res.user.id);
      if (mapId) await loadMap(mapId);
      flushAllSavesRef.current().catch(() => {});
    } finally {
      openingRef.current = false;
      setAuthChecked(true);
    }
  }, [accountEpochRef, accountIdRef, beginOfflineCopy, flushAllSavesRef, loadMap, openOfflineCopy, readSession, refreshMapsList, restorePendingEdits, setAllowSignups, setAuthChecked, setUser]);

  // Ends working on the kept copy once the server answers: shows what it has,
  // except where there are unsaved edits, and saves those. Throws until then. A
  // session that ended meanwhile signs out as usual (see api.js).
  const reconnect = async () => {
    const token = getStoredToken();
    const epoch = accountEpochRef.current;
    const currentSession = () => accountEpochRef.current === epoch && getStoredToken() === token;
    const res = await api.getMe();
    if (!currentSession()) return;
    setAllowSignups(Boolean(res.allowSignups));
    await beginOfflineCopy(res);
    const refresh = async () => {
      const mapId = currentMapIdRef.current;
      try { if (mapId) await refreshGraph(mapId); } catch (error) {
        if (error.status !== 404) throw error;
        showToast('This project was deleted elsewhere.');
      }
    };
    await refresh();
    if (!currentSession()) return;
    setOffline(false);
    const { maps } = await refreshMapsList();
    const mapId = !currentMapIdRef.current && initialMapId(maps, accountIdRef.current);
    if (mapId) await loadMap(mapId);
    // Unsaved edits hold back the server's copy, so read it again after them.
    if (await flushAllSavesRef.current() && currentSession()) await refresh();
  };
  useSaveRetry({ waiting: offline, pending: offline, retry: reconnect });

  // Initial Auth Session Check (runs once on mount)
  useEffect(() => {
    if (initAuthRanRef.current) return;
    initAuthRanRef.current = true;
    openStoredSession();
  }, [openStoredSession]);
  useSaveRetry({ waiting: sessionUnavailable, pending: sessionUnavailable, retry: openStoredSession });

  const handleAuthenticated = async (authRes) => {
    setStoredToken(authRes.token);
    setUser(authRes.user);
    accountIdRef.current = authRes.user.id;
    setAllowSignups(Boolean(authRes.allowSignups));
    beginOfflineCopy(authRes);
    await restorePendingEdits(authRes.user.id);
    const listData = await refreshMapsList();
    const mapId = initialMapId(listData.maps, authRes.user.id);
    if (mapId) await loadMap(mapId);
    flushAllSavesRef.current().catch(() => {});
  };

  const handleLogout = async () => {
    const token = getStoredToken();
    const epoch = accountEpochRef.current;
    const currentSession = () => accountEpochRef.current === epoch && getStoredToken() === token;
    if (!(await flushAllSavesRef.current())) {
      showToast('Your changes are not saved yet. Retry saving before signing out.');
      return;
    }
    if (!currentSession()) return;
    try {
      await api.logout();
    } catch (_) {}
    if (!currentSession()) return;
    setStoredToken('');
    endSession();
  };

  const handleToggleAllowSignups = async (nextAllowed) => {
    try {
      const res = await api.updateAuthConfig(nextAllowed);
      setAllowSignups(Boolean(res.allowSignups));
      showToast(
        res.allowSignups
          ? 'Account registration enabled'
          : 'Account registration disabled'
      );
    } catch (err) {
      showToast(err.message || 'Could not update account registration.');
    }
  };

  useEffect(() => {
    window.addEventListener('turbo:unauthorized', endSession);
    return () => window.removeEventListener('turbo:unauthorized', endSession);
  }, [endSession]);

  useEffect(() => {
    const synchronizeSession = (event) => {
      if (event.storageArea !== browserStorage() || (event.key !== TOKEN_KEY && event.key !== null)) return;
      // Other tabs share the token but not React state. Reset before reloading so
      // an old workspace cannot issue new requests as the replacement account.
      resetSessionState();
      setAuthChecked(false);
      window.location.reload();
    };
    window.addEventListener('storage', synchronizeSession);
    return () => window.removeEventListener('storage', synchronizeSession);
  }, [resetSessionState, setAuthChecked]);

  return {
    user,
    authChecked,
    sessionUnavailable,
    openStoredSession,
    allowSignups,
    handleAuthenticated,
    handleLogout,
    handleToggleAllowSignups,
    reconnect
  };
}
