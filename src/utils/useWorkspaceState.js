import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import useBranchVisibility from './useBranchVisibility';
import { createWorkspaceStore } from './workspaceStore.mjs';

const NO_MAPS = Object.freeze([]);
const NO_IDEAS = Object.freeze([]);

// One field of the workspace store as [value, setValue], like useState.
function useWorkspaceField(store, key) {
  const snapshot = useCallback(() => store.get(key), [store, key]);
  const set = useCallback((update) => store.set(key, update), [store, key]);
  return [useSyncExternalStore(store.subscribe, snapshot), set];
}

// State the whole workspace shares: the signed-in account, its projects, the
// open project with its selection and collapsed branches, and the elements
// keyboard focus returns to. The other workspace hooks receive it as
// `workspace`. Each *RequestRef counts requests, so a newer load can tell an
// older one's reply to stand down.
export default function useWorkspaceState() {
  const [user, setUser] = useState(null);
  const accountIdRef = useRef(null);
  accountIdRef.current = user?.id ?? null;
  const [authChecked, setAuthChecked] = useState(false);
  const [allowSignups, setAllowSignups] = useState(true);

  const [workspaceStore] = useState(() => createWorkspaceStore());
  const [mapRecords, setMaps] = useWorkspaceField(workspaceStore, 'maps');
  const mapsRef = useRef(NO_MAPS);
  const mapsListRequestRef = useRef(0);
  const [currentMap, setCurrentMap] = useWorkspaceField(workspaceStore, 'currentMap');
  const currentMapIdRef = useRef(currentMap?.id);
  currentMapIdRef.current = currentMap?.id;
  const mapRequestRef = useRef(0);
  const [selectedNodeId, setPrimaryNodeId] = useWorkspaceField(workspaceStore, 'selectedNodeId');
  // Ideas selected together. selectedNodeId is the primary one: details, notes
  // and single-idea commands use it. Selecting an idea any other way, or a
  // primary outside the set, leaves only that idea selected.
  const [selectedTogether, setSelectedTogether] = useWorkspaceField(workspaceStore, 'selectedTogether');
  const setSelectedNodeId = useCallback((update) => {
    setSelectedTogether(NO_IDEAS);
    setPrimaryNodeId(update);
  }, [setPrimaryNodeId, setSelectedTogether]);
  // Selects ids, with primaryId (by default the first) as the primary one.
  const setSelection = useCallback((ids, primaryId = ids[0] ?? null) => {
    setSelectedTogether(ids.length > 1 ? Object.freeze([...new Set(ids)]) : NO_IDEAS);
    setPrimaryNodeId(primaryId);
  }, [setPrimaryNodeId, setSelectedTogether]);
  // Every selected idea, at least the primary one. App.jsx drops hidden ones.
  const selectedNodeIds = useMemo(() => selectedTogether.includes(selectedNodeId) ? selectedTogether
    : selectedNodeId ? [selectedNodeId] : NO_IDEAS, [selectedTogether, selectedNodeId]);
  const [collapsedBranches, setCollapsedBranches] = useBranchVisibility(user?.id, currentMap?.id);
  const [workspaceError, setWorkspaceError] = useState('');

  // The map canvas and the area beside the panels.
  const containerRef = useRef(null);
  const workspaceRef = useRef(null);
  const focusWorkspace = useCallback(() => {
    containerRef.current?.focus({ preventScroll: true });
  }, []);

  return {
    user, setUser, accountIdRef, authChecked, setAuthChecked, allowSignups, setAllowSignups,
    mapRecords, setMaps, mapsRef, mapsListRequestRef,
    currentMap, setCurrentMap, currentMapIdRef, mapRequestRef,
    selectedNodeId, setSelectedNodeId, selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches,
    workspaceError, setWorkspaceError,
    containerRef, workspaceRef, focusWorkspace
  };
}
