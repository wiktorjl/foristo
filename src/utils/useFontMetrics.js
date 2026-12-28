import { useEffect, useState } from 'react';
import { clearNodeDimensionCache } from './edgeRouter';
import { UI_SETTINGS_EVENT } from './uiSettings.mjs';

// Fonts can finish in separate batches after the initial ready promise resolves,
// and UI typography/spacing settings can change at any time. Refresh both
// cached measurements and their consumers for every change.
export default function useFontMetrics() {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      if (!mounted) return;
      clearNodeDimensionCache();
      setRevision((current) => current + 1);
    };
    const fonts = document.fonts;
    if (fonts) {
      fonts.ready.then(refresh);
      fonts.addEventListener('loadingdone', refresh);
    }
    window.addEventListener(UI_SETTINGS_EVENT, refresh);
    return () => {
      mounted = false;
      fonts?.removeEventListener('loadingdone', refresh);
      window.removeEventListener(UI_SETTINGS_EVENT, refresh);
    };
  }, []);
  return revision;
}
