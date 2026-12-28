import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { applyTheme, getTheme, readThemePreference, saveThemePreference, THEME_STORAGE_KEY } from '../themes.mjs';

export default function useTheme() {
  const [theme, setTheme] = useState(readThemePreference);
  const [preferenceSaved, setPreferenceSaved] = useState(true);
  useLayoutEffect(() => { applyTheme(theme.id); }, [theme]);
  const selectTheme = useCallback((id) => {
    const next = getTheme(id);
    setTheme(next);
    setPreferenceSaved(saveThemePreference(next.id));
  }, []);
  useEffect(() => {
    const sync = (event) => {
      if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
      // Ignore sessionStorage events. Access itself may throw in private contexts.
      try { if (event.storageArea && event.storageArea !== window.localStorage) return; } catch { return; }
      setTheme(getTheme(event.newValue));
      setPreferenceSaved(true);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  return { theme, selectTheme, preferenceSaved };
}
