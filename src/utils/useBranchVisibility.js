import { useCallback, useEffect, useMemo, useState } from 'react';
import { branchPreferenceKey, readBranchPreference } from './branchVisibility.mjs';
import { browserStorage, writePreference } from './preferences.mjs';

export default function useBranchVisibility(accountId, mapId) {
  const key = branchPreferenceKey(accountId, mapId);
  const [preferences, setPreferences] = useState({});
  // Resolve storage with its own account/map key during render so switching
  // maps cannot briefly render or save the previous map's preferences.
  const collapsed = useMemo(() => preferences[key] || readBranchPreference(browserStorage(), key), [key, preferences]);
  const setCollapsed = useCallback((update) => {
    if (!key) return;
    setPreferences((current) => ({
      ...current,
      [key]: typeof update === 'function' ? update(current[key] || collapsed) : update
    }));
  }, [key, collapsed]);
  useEffect(() => { writePreference(key, JSON.stringify([...collapsed])); }, [key, collapsed]);
  return [collapsed, setCollapsed];
}
