import { brand } from '../shared/branding.mjs';

// One registry drives the app, previews, and persistence. IDs are durable browser
// preferences; `dark` and `light` retain their original meanings.
export const THEME_STORAGE_KEY = 'turbo_theme';
export const DEFAULT_THEME_ID = 'dark';
export const THEME_CATEGORIES = Object.freeze(['Light', 'Warm', 'Dark', 'Nature', 'Retro', 'Cyberpunk']);

const channels = (hex) => hex.slice(1).match(/../g).map((value) => parseInt(value, 16));
const alpha = (hex, opacity) => `rgba(${channels(hex).join(', ')}, ${opacity})`;
const mix = (base, tint, amount) => `#${channels(base).map((value, index) =>
  Math.round(value + (channels(tint)[index] - value) * amount).toString(16).padStart(2, '0')).join('')}`;
const luminance = (hex) => channels(hex).map((value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
// Choose a shared foreground for both the normal and hovered button fills.
const onColor = (...colors) => {
  const contrast = (foreground, background) => {
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  return ['#ffffff', '#101218'].sort((a, b) =>
    Math.min(...colors.map((color) => contrast(b, color))) - Math.min(...colors.map((color) => contrast(a, color))))[0];
};

function defineTheme({ id, name, category, mode, description, canvas, surface, text, secondary,
  muted = secondary, accent, hover = accent, star, success, danger, input = canvas, node = surface, root }) {
  const dark = mode === 'dark';
  const tokens = {
    '--bg-canvas': canvas,
    '--bg-surface': surface,
    '--bg-surface-hover': mix(surface, text, 0.06),
    '--bg-elevated': alpha(surface, 0.96),
    '--bg-node': node,
    '--bg-node-root': root || mix(surface, accent, dark ? 0.12 : 0.07),
    '--bg-input': input,
    '--bg-overlay': alpha(dark ? canvas : text, dark ? 0.72 : 0.32),
    '--text-primary': text,
    '--text-secondary': secondary,
    '--text-muted': muted,
    '--text-on-accent': onColor(accent, hover),
    '--text-on-success': onColor(success),
    '--text-on-danger': onColor(danger),
    '--border-subtle': mix(surface, text, dark ? 0.14 : 0.16),
    '--border-strong': mix(surface, text, dark ? 0.26 : 0.28),
    '--border-focus': accent,
    '--accent-primary': accent,
    '--accent-primary-hover': hover,
    '--accent-primary-soft': alpha(accent, 0.1),
    '--accent-star': star,
    '--accent-star-soft': alpha(star, 0.12),
    '--accent-emerald': success,
    '--accent-emerald-soft': alpha(success, 0.08),
    '--accent-danger': danger,
    '--accent-danger-soft': alpha(danger, 0.08),
    '--edge-default': mix(canvas, secondary, 0.65),
    '--edge-trunk': mix(canvas, secondary, 0.85),
    '--edge-active': hover,
    '--grid-dot': alpha(text, dark ? 0.09 : 0.12),
    '--shadow-card': `0 8px 24px -4px ${alpha(dark ? '#000000' : text, dark ? 0.45 : 0.08)}`,
    '--shadow-elevated': `0 20px 45px -10px ${alpha(dark ? '#000000' : text, dark ? 0.65 : 0.18)}`,
  };
  return Object.freeze({ id, name, category, mode, description, tokens: Object.freeze(tokens) });
}

// Familiar editor palettes adapted for readable app surfaces, rather than
// syntax highlighting. Add a definition here to extend the picker automatically.
export const THEMES = Object.freeze([
  defineTheme({ id: 'dark', name: `${brand.name} Dark`, category: 'Dark', mode: 'dark',
    description: 'The original midnight workspace, with indigo accents.',
    canvas: '#0b0d12', surface: '#131720', node: '#161b26', root: '#1e2438', input: '#0f131b',
    text: '#f1f5f9', secondary: '#a0aec0', muted: '#8493aa', accent: '#818cf8', hover: '#a5b4fc',
    star: '#fbbf24', success: '#34d399', danger: '#f87171' }),
  defineTheme({ id: 'light', name: `${brand.name} Light`, category: 'Light', mode: 'light',
    description: 'A crisp white workspace with a familiar indigo accent.',
    canvas: '#f5f7fb', surface: '#ffffff', root: '#eef2ff', input: '#f8fafc',
    text: '#0f172a', secondary: '#475569', muted: '#596b82', accent: '#4f46e5', hover: '#4338ca',
    star: '#946000', success: '#047857', danger: '#c92020' }),
  defineTheme({ id: 'github-light', name: 'GitHub Light', category: 'Light', mode: 'light',
    description: 'Clean neutrals and classic blue.',
    canvas: '#f6f8fa', surface: '#ffffff', text: '#1f2328', secondary: '#59636e',
    accent: '#0969da', hover: '#0757b8', star: '#886300', success: '#1a7f37', danger: '#cf222e' }),
  defineTheme({ id: 'catppuccin-latte', name: 'Catppuccin Latte', category: 'Light', mode: 'light',
    description: 'Soft lavender, milky whites, and a little playfulness.',
    canvas: '#eff1f5', surface: '#ffffff', text: '#4c4f69', secondary: '#626580',
    accent: '#8839ef', hover: '#7526d7', star: '#8c600a', success: '#367521', danger: '#d20f39' }),
  defineTheme({ id: 'solarized-light', name: 'Solarized Light', category: 'Warm', mode: 'light',
    description: 'Sunlit cream with carefully balanced blue and teal.',
    canvas: '#fdf6e3', surface: '#fffbef', text: '#384d54', secondary: '#586e75',
    accent: '#176e9e', hover: '#125a83', star: '#836300', success: '#526c00', danger: '#c3322f' }),
  defineTheme({ id: 'gruvbox-light', name: 'Gruvbox Light', category: 'Warm', mode: 'light',
    description: 'Warm paper, earthy ink, and olive green.',
    canvas: '#fbf1c7', surface: '#fff8dc', text: '#3c3836', secondary: '#665c54',
    accent: '#685f0a', hover: '#504907', star: '#8c5600', success: '#426b48', danger: '#b52519' }),
  defineTheme({ id: 'rose-pine-dawn', name: 'Rosé Pine Dawn', category: 'Warm', mode: 'light',
    description: 'Muted rose and a soft, early-morning glow.',
    canvas: '#faf4ed', surface: '#fffaf3', text: '#575279', secondary: '#6b657e',
    accent: '#286983', hover: '#20556b', star: '#8f5b16', success: '#356e61', danger: '#b33b61' }),
  defineTheme({ id: 'sepia', name: 'Sepia', category: 'Warm', mode: 'light',
    description: 'A quiet notebook of parchment, walnut, and terracotta.',
    canvas: '#f2e7d5', surface: '#fcf4e8', text: '#40352a', secondary: '#705c48',
    accent: '#9a442a', hover: '#803720', star: '#82600e', success: '#4c6b37', danger: '#ae3333' }),
  defineTheme({ id: 'dracula', name: 'Dracula', category: 'Dark', mode: 'dark',
    description: 'Deep charcoal with unmistakable purple and pink.',
    canvas: '#21222c', surface: '#282a36', text: '#f8f8f2', secondary: '#b8b5ce',
    accent: '#bd93f9', hover: '#d1b3ff', star: '#f1fa8c', success: '#50fa7b', danger: '#ff8585' }),
  defineTheme({ id: 'nord', name: 'Nord', category: 'Dark', mode: 'dark',
    description: 'Arctic blue, cool slate, and understated contrast.',
    canvas: '#242933', surface: '#2e3440', text: '#eceff4', secondary: '#b5c1d3',
    accent: '#88c0d0', hover: '#a0d3df', star: '#ebcb8b', success: '#a3be8c', danger: '#eea4ac' }),
  defineTheme({ id: 'one-dark', name: 'One Dark', category: 'Dark', mode: 'dark',
    description: 'Balanced charcoal with bright blue highlights.',
    canvas: '#21252b', surface: '#282c34', text: '#e6e9ef', secondary: '#abb2bf',
    accent: '#61afef', hover: '#8ec7f5', star: '#e5c07b', success: '#98c379', danger: '#e88b94' }),
  defineTheme({ id: 'catppuccin-mocha', name: 'Catppuccin Mocha', category: 'Dark', mode: 'dark',
    description: 'Pastel mauve on cozy, dark violet surfaces.',
    canvas: '#181825', surface: '#1e1e2e', text: '#cdd6f4', secondary: '#a6adc8',
    accent: '#cba6f7', hover: '#dcc0ff', star: '#f9e2af', success: '#a6e3a1', danger: '#f38ba8' }),
  defineTheme({ id: 'tokyo-night', name: 'Tokyo Night', category: 'Dark', mode: 'dark',
    description: 'Ink-blue nights with city-light accents.',
    canvas: '#16161e', surface: '#1a1b26', text: '#c0caf5', secondary: '#9ba8d3',
    accent: '#7aa2f7', hover: '#a1bfff', star: '#e0af68', success: '#9ece6a', danger: '#f7768e' }),
  defineTheme({ id: 'rose-pine', name: 'Rosé Pine', category: 'Dark', mode: 'dark',
    description: 'A hushed violet background with dusty rose highlights.',
    canvas: '#191724', surface: '#1f1d2e', text: '#e0def4', secondary: '#ada8c4',
    accent: '#ebbcba', hover: '#f5d4d2', star: '#f6c177', success: '#9ccfd8', danger: '#eb8ca7' }),
  defineTheme({ id: 'fern-glade', name: 'Fern Glade', category: 'Nature', mode: 'light',
    description: 'Morning light on pale moss, with deep fern green.',
    canvas: '#e9f0e0', surface: '#fafdf5', text: '#22332a', secondary: '#4c6152',
    accent: '#2b6a3d', hover: '#20532e', star: '#7d5700', success: '#156a66', danger: '#b02f2a' }),
  defineTheme({ id: 'rainforest', name: 'Rainforest', category: 'Nature', mode: 'dark',
    description: 'Deep jungle green under the canopy, with bright leaves and toucan orange.',
    canvas: '#07150f', surface: '#0e2219', text: '#e3f4e6', secondary: '#a0c2aa',
    accent: '#46d98a', hover: '#85ebb3', star: '#ffb347', success: '#b9e45a', danger: '#ff8f85' }),
  defineTheme({ id: 'redwood', name: 'Redwood', category: 'Nature', mode: 'dark',
    description: 'An old forest at dusk: dark bark, soft moss, and amber resin.',
    canvas: '#1c1512', surface: '#281e19', text: '#f2e8dc', secondary: '#c4b1a0',
    accent: '#b3cb6e', hover: '#cde094', star: '#f0b35a', success: '#7fcfa3', danger: '#f79a88' }),
  defineTheme({ id: 'gruvbox-dark', name: 'Gruvbox Dark', category: 'Retro', mode: 'dark',
    description: 'Earthy charcoal, old gold, and warm analog color.',
    canvas: '#1d2021', surface: '#282828', text: '#ebdbb2', secondary: '#bdae93',
    accent: '#fabd2f', hover: '#ffd066', star: '#ff8c33', success: '#b8bb26', danger: '#fb8b77' }),
  defineTheme({ id: 'monokai', name: 'Monokai', category: 'Retro', mode: 'dark',
    description: 'The classic olive-black palette with vivid pink.',
    canvas: '#20211c', surface: '#272822', text: '#f8f8f2', secondary: '#b9b9a9',
    accent: '#ff75a0', hover: '#ff9aba', star: '#e6db74', success: '#a6e22e', danger: '#ff867e' }),
  defineTheme({ id: 'solarized-dark', name: 'Solarized Dark', category: 'Retro', mode: 'dark',
    description: 'Deep blue-green, cyan, and vintage amber.',
    canvas: '#002b36', surface: '#073642', text: '#eee8d5', secondary: '#a1b5b6',
    accent: '#65b6e0', hover: '#92cce8', star: '#d6b653', success: '#a9bc50', danger: '#f59b90' }),
  defineTheme({ id: 'synthwave', name: 'Synthwave', category: 'Cyberpunk', mode: 'dark',
    description: 'Electric pink and sunset yellow on midnight purple.',
    canvas: '#21172f', surface: '#2a1d3d', text: '#f4eaff', secondary: '#c6addb',
    accent: '#ff7edb', hover: '#ffabe8', star: '#fede5d', success: '#72f1b8', danger: '#ff8b91' }),
  defineTheme({ id: 'cyberpunk', name: 'Cyberpunk', category: 'Cyberpunk', mode: 'dark',
    description: 'Neon yellow and cyan against an inky city skyline.',
    canvas: '#080f19', surface: '#101c2b', text: '#e2f5ff', secondary: '#96b7cc',
    accent: '#fcee09', hover: '#fff76c', star: '#ffb454', success: '#00e5c5', danger: '#ff708d' }),
  defineTheme({ id: 'andromeda', name: 'Andromeda', category: 'Cyberpunk', mode: 'dark',
    description: 'Luminous mint and violet with a deep-space feel.',
    canvas: '#1b1d2b', surface: '#232536', text: '#f0eaff', secondary: '#b5b1d1',
    accent: '#00e8c6', hover: '#7bf5e2', star: '#ffe66d', success: '#96e072', danger: '#ff8ca7' }),
]);

const themesById = new Map(THEMES.map((theme) => [theme.id, theme]));
export const getTheme = (id) => themesById.get(id) || themesById.get(DEFAULT_THEME_ID);

export function readThemePreference(storage) {
  try { return getTheme((storage || window.localStorage).getItem(THEME_STORAGE_KEY)); }
  catch { return getTheme(DEFAULT_THEME_ID); }
}

export function saveThemePreference(id, storage) {
  try {
    (storage || window.localStorage).setItem(THEME_STORAGE_KEY, getTheme(id).id);
    return true;
  } catch { return false; }
}

export function applyTheme(id, root = document.documentElement) {
  const theme = getTheme(id);
  for (const [property, value] of Object.entries(theme.tokens)) root.style.setProperty(property, value);
  root.dataset.theme = theme.id;
  root.style.colorScheme = theme.mode;
  // Phones color their status bar and browser toolbars to match the page.
  root.ownerDocument?.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.tokens['--bg-surface']);
  return theme;
}
