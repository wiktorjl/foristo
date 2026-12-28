// Look-and-feel preferences remembered per browser in localStorage.
// Applied via a managed <style> tag and root data attributes so palette tokens
// in src/themes.mjs keep exclusive ownership of documentElement.style.
import { browserStorage } from './preferences.mjs';

export const UI_SETTINGS_STORAGE_KEY = 'turbo_ui_settings';
export const UI_SETTINGS_STYLE_ID = 'turbo-ui-settings';
export const UI_SETTINGS_EVENT = 'turbo:ui-settings';

export const FONT_FAMILIES = Object.freeze([
  Object.freeze({
    id: 'inter',
    name: 'Inter',
    description: 'Clean geometric sans-serif (bundled)',
    stack: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    canvasStack: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
  }),
  Object.freeze({
    id: 'system',
    name: 'System UI',
    description: 'Native font from your operating system',
    stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    canvasStack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  }),
  Object.freeze({
    id: 'serif',
    name: 'Serif',
    description: 'Classic editorial serif for relaxed reading',
    stack: "Charter, 'Iowan Old Style', Georgia, 'Liberation Serif', 'Times New Roman', serif",
    canvasStack: "Charter, 'Iowan Old Style', Georgia, 'Liberation Serif', 'Times New Roman', serif",
  }),
  Object.freeze({
    id: 'mono',
    name: 'JetBrains Mono',
    description: 'Crisp fixed-width type (bundled)',
    stack: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    canvasStack: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  }),
]);

export const NOTE_FONT_FAMILIES = Object.freeze([
  Object.freeze({ id: 'inherit', name: 'Match UI', stack: 'inherit' }),
  Object.freeze({ id: 'inter', name: 'Inter', stack: FONT_FAMILIES[0].stack }),
  Object.freeze({ id: 'serif', name: 'Serif', stack: FONT_FAMILIES[2].stack }),
  Object.freeze({ id: 'mono', name: 'Mono', stack: FONT_FAMILIES[3].stack }),
]);

export const CANVAS_GRIDS = Object.freeze([
  Object.freeze({ id: 'dots', name: 'Dots', description: 'Subtle dot matrix' }),
  Object.freeze({ id: 'lines', name: 'Grid', description: 'Fine graph paper lines' }),
  Object.freeze({ id: 'none', name: 'Plain', description: 'Clean solid backdrop' }),
]);

// The view notes open in, on the map and in Notes (see nodeViewMode.mjs).
export const NEW_NOTE_VIEWS = Object.freeze([
  Object.freeze({ id: 'source', name: 'Source', description: 'Plain Markdown, every character visible' }),
  Object.freeze({ id: 'live', name: 'Live preview', description: 'Rendered as you write' }),
]);
export const NOTE_VIEWS = Object.freeze([
  Object.freeze({ id: 'reading', name: 'Reading', description: 'Rendered; double-click or Ctrl/⌘+E to edit' }),
  Object.freeze({ id: 'live', name: 'Live preview', description: 'Rendered, and ready to edit' }),
  Object.freeze({ id: 'source', name: 'Source', description: 'Plain Markdown, ready to edit' }),
  Object.freeze({ id: 'last', name: 'Last used', description: 'The view you last chose for each note' }),
]);

// Curated accent overrides with distinct dark-mode and light-mode shades so
// text contrast remains readable regardless of the active theme.
export const ACCENT_OVERRIDES = Object.freeze([
  Object.freeze({ id: 'theme', name: 'Theme default', swatch: null }),
  Object.freeze({ id: 'indigo', name: 'Indigo', swatch: '#6366f1', dark: { accent: '#818cf8', hover: '#a5b4fc' }, light: { accent: '#4f46e5', hover: '#4338ca' } }),
  Object.freeze({ id: 'blue', name: 'Ocean Blue', swatch: '#2563eb', dark: { accent: '#60a5fa', hover: '#93c5fd' }, light: { accent: '#2563eb', hover: '#1d4ed8' } }),
  Object.freeze({ id: 'teal', name: 'Teal', swatch: '#0d9488', dark: { accent: '#2dd4bf', hover: '#5eead4' }, light: { accent: '#0f766e', hover: '#115e59' } }),
  Object.freeze({ id: 'emerald', name: 'Emerald', swatch: '#059669', dark: { accent: '#34d399', hover: '#6ee7b7' }, light: { accent: '#047857', hover: '#065f46' } }),
  Object.freeze({ id: 'amber', name: 'Amber', swatch: '#d97706', dark: { accent: '#fbbf24', hover: '#fcd34d' }, light: { accent: '#b45309', hover: '#92400e' } }),
  Object.freeze({ id: 'orange', name: 'Tangerine', swatch: '#ea580c', dark: { accent: '#fb923c', hover: '#fdba74' }, light: { accent: '#c2410c', hover: '#9a3412' } }),
  Object.freeze({ id: 'rose', name: 'Rose', swatch: '#e11d48', dark: { accent: '#fb7185', hover: '#fda4af' }, light: { accent: '#be123c', hover: '#9f1239' } }),
  Object.freeze({ id: 'violet', name: 'Violet', swatch: '#7c3aed', dark: { accent: '#a78bfa', hover: '#c4b5fd' }, light: { accent: '#6d28d9', hover: '#5b21b6' } }),
]);

export const UI_SETTING_LIMITS = Object.freeze({
  textSize: Object.freeze({ min: 85, max: 130, step: 5, default: 100 }),
  noteTextSize: Object.freeze({ min: 13, max: 22, step: 0.5, default: 15.5 }),
  lineHeight: Object.freeze({ min: 1.25, max: 2.0, step: 0.05, default: 1.65 }),
  letterSpacing: Object.freeze({ min: -0.02, max: 0.06, step: 0.005, default: 0 }),
  spacing: Object.freeze({ min: 80, max: 130, step: 5, default: 100 }),
  cornerRadius: Object.freeze({ min: 0, max: 160, step: 10, default: 100 }),
  noteWidth: Object.freeze({ min: 560, max: 1100, step: 20, default: 760 }),
  outlineIndent: Object.freeze({ min: 8, max: 28, step: 2, default: 10 }),
  gridSize: Object.freeze({ min: 16, max: 48, step: 4, default: 28 }),
  edgeWidth: Object.freeze({ min: 1, max: 4, step: 0.5, default: 2 }),
});

export const DEFAULT_UI_SETTINGS = Object.freeze({
  fontFamily: 'inter',
  noteFontFamily: 'inherit',
  textSize: UI_SETTING_LIMITS.textSize.default,
  noteTextSize: UI_SETTING_LIMITS.noteTextSize.default,
  lineHeight: UI_SETTING_LIMITS.lineHeight.default,
  letterSpacing: UI_SETTING_LIMITS.letterSpacing.default,
  spacing: UI_SETTING_LIMITS.spacing.default,
  cornerRadius: UI_SETTING_LIMITS.cornerRadius.default,
  noteWidth: UI_SETTING_LIMITS.noteWidth.default,
  outlineIndent: UI_SETTING_LIMITS.outlineIndent.default,
  canvasGrid: 'dots',
  gridSize: UI_SETTING_LIMITS.gridSize.default,
  edgeWidth: UI_SETTING_LIMITS.edgeWidth.default,
  highContrast: false,
  reduceMotion: false,
  accentOverride: 'theme',
  newNoteView: 'live',
  noteView: 'reading',
});

// What notes do rather than how things look: presets leave these alone.
export const BEHAVIOR_SETTING_KEYS = Object.freeze(['newNoteView', 'noteView']);
const LOOK_SETTING_KEYS = Object.keys(DEFAULT_UI_SETTINGS).filter((key) => !BEHAVIOR_SETTING_KEYS.includes(key));

export const UI_PRESETS = Object.freeze([
  Object.freeze({
    id: 'default',
    name: 'Default',
    description: 'Balanced Inter typography and spacing',
    values: DEFAULT_UI_SETTINGS,
  }),
  Object.freeze({
    id: 'compact',
    name: 'Compact',
    description: 'Tighter spacing and smaller text to fit more on screen',
    values: Object.freeze({
      ...DEFAULT_UI_SETTINGS,
      textSize: 90,
      noteTextSize: 14,
      lineHeight: 1.45,
      spacing: 85,
      cornerRadius: 70,
      outlineIndent: 8,
      gridSize: 20,
    }),
  }),
  Object.freeze({
    id: 'comfortable',
    name: 'Comfortable',
    description: 'Airier padding, larger type, and softer corners',
    values: Object.freeze({
      ...DEFAULT_UI_SETTINGS,
      textSize: 110,
      noteTextSize: 17,
      lineHeight: 1.75,
      spacing: 115,
      cornerRadius: 130,
      noteWidth: 820,
      outlineIndent: 14,
    }),
  }),
  Object.freeze({
    id: 'editorial',
    name: 'Editorial',
    description: 'Serif reading type with generous line height',
    values: Object.freeze({
      ...DEFAULT_UI_SETTINGS,
      noteFontFamily: 'serif',
      noteTextSize: 18,
      lineHeight: 1.85,
      letterSpacing: 0.005,
      spacing: 110,
      noteWidth: 720,
      canvasGrid: 'none',
    }),
  }),
  Object.freeze({
    id: 'readable',
    name: 'High Readability',
    description: 'Larger type, stronger borders, and reduced motion',
    values: Object.freeze({
      ...DEFAULT_UI_SETTINGS,
      textSize: 120,
      noteTextSize: 19,
      lineHeight: 1.8,
      letterSpacing: 0.02,
      spacing: 115,
      edgeWidth: 3,
      highContrast: true,
      reduceMotion: true,
    }),
  }),
]);

const fontIds = new Set(FONT_FAMILIES.map((item) => item.id));
const noteFontIds = new Set(NOTE_FONT_FAMILIES.map((item) => item.id));
const gridIds = new Set(CANVAS_GRIDS.map((item) => item.id));
const newNoteViewIds = new Set(NEW_NOTE_VIEWS.map((item) => item.id));
const noteViewIds = new Set(NOTE_VIEWS.map((item) => item.id));
const accentIds = new Set(ACCENT_OVERRIDES.map((item) => item.id));

const fontById = new Map(FONT_FAMILIES.map((item) => [item.id, item]));
const noteFontById = new Map(NOTE_FONT_FAMILIES.map((item) => [item.id, item]));
const accentById = new Map(ACCENT_OVERRIDES.map((item) => [item.id, item]));

function clampStepped(value, { min, max, step, default: fallback }) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  const steps = Math.round((clamped - min) / step);
  const precision = (String(step).split('.')[1] || '').length;
  const snapped = Number((min + steps * step).toFixed(precision));
  return Math.min(max, Math.max(min, snapped));
}

export function normalizeUiSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    fontFamily: fontIds.has(input.fontFamily) ? input.fontFamily : DEFAULT_UI_SETTINGS.fontFamily,
    noteFontFamily: noteFontIds.has(input.noteFontFamily) ? input.noteFontFamily : DEFAULT_UI_SETTINGS.noteFontFamily,
    textSize: clampStepped(input.textSize, UI_SETTING_LIMITS.textSize),
    noteTextSize: clampStepped(input.noteTextSize, UI_SETTING_LIMITS.noteTextSize),
    lineHeight: clampStepped(input.lineHeight, UI_SETTING_LIMITS.lineHeight),
    letterSpacing: clampStepped(input.letterSpacing, UI_SETTING_LIMITS.letterSpacing),
    spacing: clampStepped(input.spacing, UI_SETTING_LIMITS.spacing),
    cornerRadius: clampStepped(input.cornerRadius, UI_SETTING_LIMITS.cornerRadius),
    noteWidth: clampStepped(input.noteWidth, UI_SETTING_LIMITS.noteWidth),
    outlineIndent: clampStepped(input.outlineIndent, UI_SETTING_LIMITS.outlineIndent),
    canvasGrid: gridIds.has(input.canvasGrid) ? input.canvasGrid : DEFAULT_UI_SETTINGS.canvasGrid,
    gridSize: clampStepped(input.gridSize, UI_SETTING_LIMITS.gridSize),
    edgeWidth: clampStepped(input.edgeWidth, UI_SETTING_LIMITS.edgeWidth),
    highContrast: typeof input.highContrast === 'boolean' ? input.highContrast : DEFAULT_UI_SETTINGS.highContrast,
    reduceMotion: typeof input.reduceMotion === 'boolean' ? input.reduceMotion : DEFAULT_UI_SETTINGS.reduceMotion,
    accentOverride: accentIds.has(input.accentOverride) ? input.accentOverride : DEFAULT_UI_SETTINGS.accentOverride,
    newNoteView: newNoteViewIds.has(input.newNoteView) ? input.newNoteView : DEFAULT_UI_SETTINGS.newNoteView,
    noteView: noteViewIds.has(input.noteView) ? input.noteView : DEFAULT_UI_SETTINGS.noteView,
  };
}

export function readUiSettings(storage) {
  try {
    const store = storage || browserStorage();
    const raw = store?.getItem(UI_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_SETTINGS };
    return normalizeUiSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function saveUiSettings(settings, storage) {
  const normalized = normalizeUiSettings(settings);
  try {
    const store = storage || browserStorage();
    if (!store) return false;
    if (isDefaultUiSettings(normalized)) store.removeItem(UI_SETTINGS_STORAGE_KEY);
    else store.setItem(UI_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function isDefaultUiSettings(settings) {
  const normalized = normalizeUiSettings(settings);
  return Object.keys(DEFAULT_UI_SETTINGS).every((key) => normalized[key] === DEFAULT_UI_SETTINGS[key]);
}

export function countModifiedUiSettings(settings, keys = Object.keys(DEFAULT_UI_SETTINGS)) {
  const normalized = normalizeUiSettings(settings);
  return keys.filter((key) => normalized[key] !== DEFAULT_UI_SETTINGS[key]).length;
}

export function activePresetId(settings) {
  const normalized = normalizeUiSettings(settings);
  for (const preset of UI_PRESETS) {
    if (LOOK_SETTING_KEYS.every((key) => normalized[key] === preset.values[key])) {
      return preset.id;
    }
  }
  return null;
}

// The preset the look still mostly follows after some of its values were
// changed by hand, or null when it is no longer recognizable.
export function adjustedPresetId(settings) {
  const normalized = normalizeUiSettings(settings);
  if (activePresetId(normalized)) return null;
  let best = { id: null, share: 0.5 };
  for (const { id, values } of UI_PRESETS) {
    const own = LOOK_SETTING_KEYS.filter((key) => values[key] !== DEFAULT_UI_SETTINGS[key]);
    const share = own.filter((key) => normalized[key] === values[key]).length / (own.length || Infinity);
    if (share > best.share) best = { id, share };
  }
  return best.id;
}

export function presetSettings(presetId, current) {
  const preset = UI_PRESETS.find((item) => item.id === presetId);
  if (!preset) return null;
  const kept = Object.fromEntries(BEHAVIOR_SETTING_KEYS.map((key) => [key, current[key]]));
  return normalizeUiSettings({ ...preset.values, ...kept });
}

export function getFontFamily(id) {
  return fontById.get(id) || FONT_FAMILIES[0];
}

export function getUiTypographyMetrics(settings) {
  const normalized = normalizeUiSettings(settings);
  const font = getFontFamily(normalized.fontFamily);
  return {
    fontId: font.id,
    fontStack: font.canvasStack,
    textScale: normalized.textSize / 100,
    spacingScale: normalized.spacing / 100,
    lineHeightScale: Number((normalized.lineHeight / DEFAULT_UI_SETTINGS.lineHeight).toFixed(4)),
    letterSpacingEm: normalized.letterSpacing,
  };
}

// Color utilities matching src/themes.mjs for accessible accent overrides.
const channels = (hex) => hex.slice(1).match(/../g).map((value) => parseInt(value, 16));
const alpha = (hex, opacity) => `rgba(${channels(hex).join(', ')}, ${opacity})`;
const luminance = (hex) => channels(hex).map((value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
const onColor = (...colors) => {
  const contrast = (foreground, background) => {
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  return ['#ffffff', '#101218'].sort((a, b) =>
    Math.min(...colors.map((color) => contrast(b, color))) - Math.min(...colors.map((color) => contrast(a, color))))[0];
};

export function uiSettingsCss(settings, theme = null) {
  const s = normalizeUiSettings(settings);
  const font = getFontFamily(s.fontFamily);
  const noteFont = noteFontById.get(s.noteFontFamily) || NOTE_FONT_FAMILIES[0];
  const textScale = Number((s.textSize / 100).toFixed(4));
  const spacingScale = Number((s.spacing / 100).toFixed(4));
  const radiusScale = Number((s.cornerRadius / 100).toFixed(4));
  const lineHeightScale = Number((s.lineHeight / DEFAULT_UI_SETTINGS.lineHeight).toFixed(4));

  const rootLines = [
    `  --ui-font-family: ${font.stack};`,
    `  --ui-note-font-family: ${noteFont.stack};`,
    `  --ui-mono-font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;`,
    `  --ui-text-scale: ${textScale};`,
    `  --ui-note-text-size: ${s.noteTextSize}px;`,
    `  --ui-line-height: ${s.lineHeight};`,
    `  --ui-line-height-scale: ${lineHeightScale};`,
    `  --ui-letter-spacing: ${s.letterSpacing}em;`,
    `  --ui-spacing-scale: ${spacingScale};`,
    `  --ui-radius-scale: ${radiusScale};`,
    `  --ui-note-width: ${s.noteWidth}px;`,
    `  --ui-outline-indent: ${s.outlineIndent}px;`,
    `  --ui-grid-size: ${s.gridSize}px;`,
    `  --ui-edge-width: ${s.edgeWidth}px;`,
  ];

  // Accent and high-contrast token overrides live on `body` so they win over
  // theme tokens set on `document.documentElement.style` without modifying
  // `document.documentElement.style` itself.
  const bodyLines = [];
  if (s.accentOverride !== 'theme') {
    const entry = accentById.get(s.accentOverride);
    if (entry) {
      const pair = theme?.mode === 'light' ? entry.light : entry.dark;
      bodyLines.push(
        `  --accent-primary: ${pair.accent};`,
        `  --accent-primary-hover: ${pair.hover};`,
        `  --accent-primary-soft: ${alpha(pair.accent, 0.12)};`,
        `  --border-focus: ${pair.accent};`,
        `  --edge-active: ${pair.hover};`,
        `  --text-on-accent: ${onColor(pair.accent, pair.hover)};`
      );
    }
  }
  if (s.highContrast) {
    const light = theme?.mode === 'light';
    bodyLines.push(
      `  --border-subtle: color-mix(in srgb, var(--text-primary) ${light ? '32%' : '28%'}, var(--bg-surface));`,
      `  --border-strong: color-mix(in srgb, var(--text-primary) ${light ? '52%' : '48%'}, var(--bg-surface));`
    );
  }

  let css = `:root {\n${rootLines.join('\n')}\n}`;
  if (bodyLines.length) css += `\nbody {\n${bodyLines.join('\n')}\n}`;
  return css;
}

export function applyUiSettings(settings, { theme = null, doc = typeof document !== 'undefined' ? document : null } = {}) {
  const normalized = normalizeUiSettings(settings);
  if (!doc?.documentElement) return normalized;
  const root = doc.documentElement;
  root.dataset.uiFont = normalized.fontFamily;
  root.dataset.uiCanvasGrid = normalized.canvasGrid;
  root.dataset.uiReduceMotion = String(normalized.reduceMotion);
  root.dataset.uiHighContrast = String(normalized.highContrast);

  if (doc.head) {
    let styleEl = doc.getElementById(UI_SETTINGS_STYLE_ID);
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = UI_SETTINGS_STYLE_ID;
      doc.head.appendChild(styleEl);
    }
    const nextCss = uiSettingsCss(normalized, theme);
    if (styleEl.textContent !== nextCss) styleEl.textContent = nextCss;
  }

  if (typeof window !== 'undefined' && doc === document) {
    window.dispatchEvent(new CustomEvent(UI_SETTINGS_EVENT, { detail: normalized }));
  }
  return normalized;
}
