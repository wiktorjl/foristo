import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  applyUiSettings,
  DEFAULT_UI_SETTINGS,
  normalizeUiSettings,
  readUiSettings,
  presetSettings,
  saveUiSettings,
  UI_SETTINGS_STORAGE_KEY
} from './uiSettings.mjs';

export default function useUiSettings(theme) {
  const [uiSettings, setUiSettings] = useState(readUiSettings);
  const [uiSettingsSaved, setUiSettingsSaved] = useState(true);

  useLayoutEffect(() => {
    applyUiSettings(uiSettings, { theme });
  }, [uiSettings, theme]);

  const updateUiSettings = useCallback((patch) => {
    setUiSettings((current) => {
      const next = normalizeUiSettings({ ...current, ...patch });
      setUiSettingsSaved(saveUiSettings(next));
      return next;
    });
  }, []);

  const applyPreset = useCallback((presetId) => {
    setUiSettings((current) => {
      const next = presetSettings(presetId, current);
      if (!next) return current;
      setUiSettingsSaved(saveUiSettings(next));
      return next;
    });
  }, []);

  const resetUiSettings = useCallback((keys = null) => {
    setUiSettings((current) => {
      let next;
      if (Array.isArray(keys) && keys.length > 0) {
        const patch = {};
        for (const key of keys) {
          if (Object.hasOwn(DEFAULT_UI_SETTINGS, key)) patch[key] = DEFAULT_UI_SETTINGS[key];
        }
        next = normalizeUiSettings({ ...current, ...patch });
      } else {
        next = { ...DEFAULT_UI_SETTINGS };
      }
      setUiSettingsSaved(saveUiSettings(next));
      return next;
    });
  }, []);

  useEffect(() => {
    const sync = (event) => {
      if (event.key !== null && event.key !== UI_SETTINGS_STORAGE_KEY) return;
      try { if (event.storageArea && event.storageArea !== window.localStorage) return; } catch { return; }
      if (!event.newValue) {
        setUiSettings({ ...DEFAULT_UI_SETTINGS });
      } else {
        try {
          setUiSettings(normalizeUiSettings(JSON.parse(event.newValue)));
        } catch {
          setUiSettings({ ...DEFAULT_UI_SETTINGS });
        }
      }
      setUiSettingsSaved(true);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  return { uiSettings, uiSettingsSaved, updateUiSettings, applyPreset, resetUiSettings };
}
