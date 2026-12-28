import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCENT_OVERRIDES,
  activePresetId,
  adjustedPresetId,
  applyUiSettings,
  CANVAS_GRIDS,
  countModifiedUiSettings,
  DEFAULT_UI_SETTINGS,
  FONT_FAMILIES,
  getUiTypographyMetrics,
  isDefaultUiSettings,
  normalizeUiSettings,
  NOTE_FONT_FAMILIES,
  presetSettings,
  readUiSettings,
  saveUiSettings,
  UI_PRESETS,
  UI_SETTING_LIMITS,
  UI_SETTINGS_STORAGE_KEY,
  UI_SETTINGS_STYLE_ID,
  uiSettingsCss,
} from '../src/utils/uiSettings.mjs';
import { getTheme } from '../src/themes.mjs';
import { getNodeDimensions, setNodeTypographyMetrics } from '../src/utils/edgeRouter.js';

const channels = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16));
const luminance = (color) => channels(color).map((part) => part / 255)
  .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05)
  / (Math.min(luminance(a), luminance(b)) + 0.05);

test('defaults, options, presets, and limits are complete and internally consistent', () => {
  assert.ok(FONT_FAMILIES.length >= 4);
  assert.ok(NOTE_FONT_FAMILIES.length >= 4);
  assert.ok(CANVAS_GRIDS.length === 3);
  assert.ok(ACCENT_OVERRIDES.length >= 8);
  assert.ok(UI_PRESETS.length >= 4);

  assert.equal(isDefaultUiSettings(DEFAULT_UI_SETTINGS), true);
  assert.equal(countModifiedUiSettings(DEFAULT_UI_SETTINGS), 0);
  assert.equal(activePresetId(DEFAULT_UI_SETTINGS), 'default');

  for (const preset of UI_PRESETS) {
    assert.deepEqual(normalizeUiSettings(preset.values), preset.values, `preset ${preset.id} is already normalized`);
    assert.equal(activePresetId(preset.values), preset.id);
  }

  for (const [key, limit] of Object.entries(UI_SETTING_LIMITS)) {
    assert.ok(limit.min < limit.max, key);
    assert.ok(limit.step > 0, key);
    assert.ok(limit.default >= limit.min && limit.default <= limit.max, key);
    assert.equal(DEFAULT_UI_SETTINGS[key], limit.default, key);
  }
});

test('accent overrides meet 4.5:1 button label contrast in both light and dark modes', () => {
  for (const entry of ACCENT_OVERRIDES) {
    if (entry.id === 'theme') continue;
    for (const mode of ['dark', 'light']) {
      const theme = getTheme(mode);
      const css = uiSettingsCss({ ...DEFAULT_UI_SETTINGS, accentOverride: entry.id }, theme);
      const primary = css.match(/--accent-primary:\s*(#[0-9a-f]{6})/i)?.[1];
      const hover = css.match(/--accent-primary-hover:\s*(#[0-9a-f]{6})/i)?.[1];
      const onAccent = css.match(/--text-on-accent:\s*(#[0-9a-f]{6})/i)?.[1];
      assert.ok(primary && hover && onAccent, `${entry.id} (${mode})`);
      assert.ok(contrast(onAccent, primary) >= 4.5, `${entry.id} (${mode}) primary contrast`);
      assert.ok(contrast(onAccent, hover) >= 4.5, `${entry.id} (${mode}) hover contrast`);
    }
  }
});

test('normalizeUiSettings clamps out-of-range numbers, snaps steps, and rejects invalid values', () => {
  assert.deepEqual(normalizeUiSettings(null), DEFAULT_UI_SETTINGS);
  assert.deepEqual(normalizeUiSettings('corrupt'), DEFAULT_UI_SETTINGS);

  const normalized = normalizeUiSettings({
    fontFamily: 'comic-sans',
    noteFontFamily: '__proto__',
    textSize: 999,
    noteTextSize: 5,
    lineHeight: 1.72,
    letterSpacing: -5,
    spacing: 83,
    cornerRadius: 155,
    noteWidth: 777,
    outlineIndent: 11,
    canvasGrid: 'stars',
    gridSize: 22,
    edgeWidth: 3.3,
    highContrast: 'yes',
    reduceMotion: true,
    accentOverride: 'neon-green',
  });

  assert.equal(normalized.fontFamily, 'inter');
  assert.equal(normalized.noteFontFamily, 'inherit');
  assert.equal(normalized.textSize, 130);
  assert.equal(normalized.noteTextSize, 13);
  assert.equal(normalized.lineHeight, 1.7);
  assert.equal(normalized.letterSpacing, -0.02);
  assert.equal(normalized.spacing, 85);
  assert.equal(normalized.cornerRadius, 160);
  assert.equal(normalized.noteWidth, 780);
  assert.equal(normalized.outlineIndent, 12);
  assert.equal(normalized.canvasGrid, 'dots');
  assert.equal(normalized.gridSize, 24);
  assert.equal(normalized.edgeWidth, 3.5);
  assert.equal(normalized.highContrast, false);
  assert.equal(normalized.reduceMotion, true);
  assert.equal(normalized.accentOverride, 'theme');
});

test('storage persistence reads, writes, cleans defaults, and survives blocked storage', () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };

  assert.deepEqual(readUiSettings(storage), DEFAULT_UI_SETTINGS);

  const custom = { ...DEFAULT_UI_SETTINGS, fontFamily: 'serif', textSize: 115, spacing: 110 };
  assert.equal(saveUiSettings(custom, storage), true);
  assert.ok(store.has(UI_SETTINGS_STORAGE_KEY));
  assert.deepEqual(readUiSettings(storage), custom);

  // Saving defaults removes the key cleanly.
  assert.equal(saveUiSettings(DEFAULT_UI_SETTINGS, storage), true);
  assert.equal(store.has(UI_SETTINGS_STORAGE_KEY), false);

  // Corrupted JSON falls back cleanly.
  store.set(UI_SETTINGS_STORAGE_KEY, '{not-json');
  assert.deepEqual(readUiSettings(storage), DEFAULT_UI_SETTINGS);

  // Blocked storage never throws and reports saved = false.
  const denied = {
    getItem() { throw new Error('Storage blocked'); },
    setItem() { throw new Error('Quota exceeded'); },
    removeItem() { throw new Error('Storage blocked'); },
  };
  assert.deepEqual(readUiSettings(denied), DEFAULT_UI_SETTINGS);
  assert.equal(saveUiSettings(custom, denied), false);
});

test('applyUiSettings writes a managed <style> tag and root data attributes without touching root.style', () => {
  let styleEl = null;
  const rootStyleTouched = [];
  const doc = {
    documentElement: {
      dataset: {},
      style: {
        setProperty: (k, v) => rootStyleTouched.push([k, v]),
      },
    },
    head: {
      appendChild: (el) => { styleEl = el; },
    },
    getElementById: (id) => (styleEl && styleEl.id === id ? styleEl : null),
    createElement: (tag) => ({ tagName: tag.toUpperCase(), id: '', textContent: '' }),
  };

  const applied = applyUiSettings(
    {
      ...DEFAULT_UI_SETTINGS,
      fontFamily: 'mono',
      textSize: 120,
      spacing: 115,
      canvasGrid: 'lines',
      highContrast: true,
      reduceMotion: true,
      accentOverride: 'teal',
    },
    { theme: getTheme('dark'), doc }
  );

  assert.equal(applied.fontFamily, 'mono');
  assert.equal(rootStyleTouched.length, 0, 'applyUiSettings must not touch documentElement.style');
  assert.equal(doc.documentElement.dataset.uiFont, 'mono');
  assert.equal(doc.documentElement.dataset.uiCanvasGrid, 'lines');
  assert.equal(doc.documentElement.dataset.uiHighContrast, 'true');
  assert.equal(doc.documentElement.dataset.uiReduceMotion, 'true');
  assert.equal(styleEl.id, UI_SETTINGS_STYLE_ID);
  assert.match(styleEl.textContent, /--ui-text-scale:\s*1\.2;/);
  assert.match(styleEl.textContent, /--ui-spacing-scale:\s*1\.15;/);
  assert.match(styleEl.textContent, /body\s*\{[\s\S]*--accent-primary:\s*#2dd4bf;/);
  assert.match(styleEl.textContent, /body\s*\{[\s\S]*--border-strong:/);
});

test('mind map node measurements scale with typography and spacing settings', () => {
  const shortNode = {
    id: 'n1',
    label: 'Roadmap',
    is_root: false,
    emphasis: 'default',
    color: 'default',
    icon: 'none',
    width: 0,
    height: 0,
  };
  const longNode = {
    ...shortNode,
    id: 'n2',
    label: 'Quarterly architecture roadmap',
  };

  try {
    setNodeTypographyMetrics(getUiTypographyMetrics(DEFAULT_UI_SETTINGS));
    const baseShort = getNodeDimensions(shortNode, true, 0);
    const baseLong = getNodeDimensions(longNode, true, 0);

    setNodeTypographyMetrics(getUiTypographyMetrics({ ...DEFAULT_UI_SETTINGS, textSize: 125, spacing: 125, lineHeight: 1.9 }));
    const largerShort = getNodeDimensions(shortNode, true, 0);
    const largerLong = getNodeDimensions(longNode, true, 0);

    setNodeTypographyMetrics(getUiTypographyMetrics({ ...DEFAULT_UI_SETTINGS, textSize: 85, spacing: 80 }));
    const smallerShort = getNodeDimensions(shortNode, true, 0);

    assert.ok(largerShort.height > baseShort.height, 'larger text/spacing/line-height grows card height');
    assert.ok(largerLong.width > baseLong.width, 'larger text allows wider cards before wrapping');
    assert.ok(smallerShort.height < baseShort.height, 'smaller spacing shrinks card height');
  } finally {
    setNodeTypographyMetrics(getUiTypographyMetrics(DEFAULT_UI_SETTINGS));
  }
});

test('a preset changed by hand is still recognized, until little of it is left', () => {
  const preset = UI_PRESETS.find(({ values }) => Object.keys(values).filter((key) => values[key] !== DEFAULT_UI_SETTINGS[key]).length > 3);
  const settings = presetSettings(preset.id, DEFAULT_UI_SETTINGS);
  assert.equal(adjustedPresetId(settings), null, 'an unchanged preset is simply active');
  const [key] = Object.keys(preset.values).filter((name) => settings[name] !== DEFAULT_UI_SETTINGS[name]);
  assert.equal(adjustedPresetId({ ...settings, [key]: DEFAULT_UI_SETTINGS[key] }), preset.id);
  assert.equal(adjustedPresetId(DEFAULT_UI_SETTINGS), null);
});
