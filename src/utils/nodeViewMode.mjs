import { readPreference, writePreference } from './preferences.mjs';
import { DEFAULT_UI_SETTINGS } from './uiSettings.mjs';

// How a note opens, in Notes and in idea details alike: 'live', 'source' or
// 'reading'. A note without text opens in the editing view chosen in the
// settings (newNoteView), one with text in the view chosen for reading
// (noteView), which may be 'last': the view last chosen for that note in this
// browser. Legacy 'raw' and 'markdown' values stand for 'source' and 'reading',
// so older saved records and browser preferences keep working.
const STORAGE_KEY = 'turbo_node_view_modes';

export function normalizeNodeViewMode(mode) {
  if (mode === 'live' || mode === 'source' || mode === 'reading') return mode;
  if (mode === 'raw') return 'source';
  if (mode === 'markdown') return 'reading';
  return null;
}

function rememberedModes() {
  try { return JSON.parse(readPreference(STORAGE_KEY, '{}')) || {}; } catch { return {}; }
}

export function nodeViewMode(node, { newNoteView, noteView } = DEFAULT_UI_SETTINGS) {
  if (!node) return 'reading';
  // Empty notes always open ready to write, even if Reading was remembered.
  if (!node.description?.trim()) return newNoteView;
  if (noteView !== 'last') return noteView;
  // Older versions also saved the choice with the idea.
  return normalizeNodeViewMode(rememberedModes()[node.id]) || normalizeNodeViewMode(node.detail_view_mode) || 'reading';
}

export function rememberNodeViewMode(nodeId, mode) {
  const normalized = normalizeNodeViewMode(mode) || 'live';
  writePreference(STORAGE_KEY, JSON.stringify({ ...rememberedModes(), [nodeId]: normalized }));
}
