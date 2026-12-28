import assert from 'node:assert/strict';
import test from 'node:test';
import { THEMES, THEME_CATEGORIES, THEME_STORAGE_KEY, getTheme, readThemePreference,
  saveThemePreference, applyTheme } from '../src/themes.mjs';

const channels = (hex) => hex.slice(1).match(/../g).map((part) => parseInt(part, 16));
const luminance = (color) => (typeof color === 'string' ? channels(color) : color).map((part) => part / 255)
  .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05)
  / (Math.min(luminance(a), luminance(b)) + 0.05);

test('the catalog provides 23 complete, distinct palettes across every requested style', () => {
  assert.equal(THEMES.length, 23);
  assert.equal(new Set(THEMES.map((theme) => theme.id)).size, THEMES.length);
  assert.equal(new Set(THEMES.map((theme) => JSON.stringify(theme.tokens))).size, THEMES.length);
  assert.deepEqual(new Set(THEMES.map((theme) => theme.category)), new Set(THEME_CATEGORIES));
  const required = Object.keys(getTheme('dark').tokens).sort();
  for (const theme of THEMES) {
    assert.match(theme.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(theme.name && theme.description);
    assert.ok(['light', 'dark'].includes(theme.mode));
    assert.deepEqual(Object.keys(theme.tokens).sort(), required, theme.id);
    assert.ok(Object.values(theme.tokens).every((value) => typeof value === 'string' && value.length));
  }
  assert.ok(THEMES.filter((theme) => theme.mode === 'light').length >= 5);
  assert.ok(THEMES.filter((theme) => theme.mode === 'dark').length >= 5);
});

test('text and action colors meet 4.5:1 contrast on every primary surface', () => {
  for (const { id, tokens } of THEMES) {
    const check = (foreground, background) => assert.ok(contrast(tokens[foreground], tokens[background]) >= 4.5,
      `${id}: ${foreground} on ${background} = ${contrast(tokens[foreground], tokens[background]).toFixed(2)}`);
    for (const background of ['--bg-canvas', '--bg-surface', '--bg-node', '--bg-node-root', '--bg-input', '--bg-surface-hover']) {
      for (const foreground of ['--text-primary', '--text-secondary', '--text-muted', '--accent-primary',
        '--accent-primary-hover', '--accent-danger', '--accent-star', '--accent-emerald']) check(foreground, background);
    }
    check('--text-on-accent', '--accent-primary');
    check('--text-on-accent', '--accent-primary-hover');
    check('--text-on-success', '--accent-emerald');
    check('--text-on-danger', '--accent-danger');
    // Selected controls and status messages use translucent fills over a surface.
    for (const accent of ['--accent-primary', '--accent-danger', '--accent-emerald', '--accent-star']) {
      const rgba = tokens[`${accent}-soft`].match(/[\d.]+/g).map(Number);
      const composite = channels(tokens['--bg-surface']).map((channel, index) => channel + (rgba[index] - channel) * rgba[3]);
      assert.ok(contrast(tokens[accent], composite) >= 4.5, `${id}: ${accent} on its translucent fill`);
    }
  }
});

test('legacy, invalid, missing and inaccessible preferences have safe behavior', () => {
  for (const id of ['dark', 'light', 'dracula']) {
    assert.equal(readThemePreference({ getItem: (key) => { assert.equal(key, THEME_STORAGE_KEY); return id; } }).id, id);
  }
  for (const value of [null, '', 'removed-theme', '__proto__', 'constructor', '<script>']) {
    assert.equal(readThemePreference({ getItem: () => value }).id, 'dark');
  }
  const denied = { getItem() { throw new Error('Storage blocked'); }, setItem() { throw new Error('Quota exceeded'); } };
  assert.equal(readThemePreference(denied).id, 'dark');
  assert.equal(saveThemePreference('nord', denied), false);
  const saved = new Map();
  assert.equal(saveThemePreference('nord', { setItem: (key, value) => saved.set(key, value) }), true);
  assert.equal(saved.get(THEME_STORAGE_KEY), 'nord');
  saveThemePreference('unknown', { setItem: (key, value) => saved.set(key, value) });
  assert.equal(saved.get(THEME_STORAGE_KEY), 'dark');
});

test('switching replaces the full palette and native color scheme, including unknown IDs', () => {
  const properties = new Map();
  const root = { dataset: {}, style: { setProperty: (name, value) => properties.set(name, value) } };
  for (const id of ['cyberpunk', 'light', 'nord', 'missing']) {
    const result = applyTheme(id, root);
    assert.equal(root.dataset.theme, getTheme(id).id);
    assert.equal(root.style.colorScheme, getTheme(id).mode);
    assert.deepEqual(Object.fromEntries(properties), result.tokens);
  }
});
