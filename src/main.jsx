import { createRoot } from 'react-dom/client';
import App from './App';
import AppErrorBoundary from './components/AppErrorBoundary';
// Bundled rather than loaded from Google Fonts: no third-party requests, and
// self-hosted and offline LAN deployments render the intended type.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './styles.css';
import { applyTheme, readThemePreference } from './themes.mjs';
import { applyUiSettings, readUiSettings } from './utils/uiSettings.mjs';

// Apply saved colors and display preferences before rendering any content.
const initialTheme = applyTheme(readThemePreference().id);
applyUiSettings(readUiSettings(), { theme: initialTheme });
const root = createRoot(document.getElementById('root'));
root.render(<AppErrorBoundary><App /></AppErrorBoundary>);
