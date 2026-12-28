import { browserStorage } from './preferences.mjs';

// What this browser keeps for the notes view: the note last open in each
// project, and text typed before every idea became a note that had not reached
// the server when the app was updated.

const NOTE_PREFERENCE_PREFIXES = ['turbo_note_drafts:', 'turbo_note_last:', 'turbo_note_mode:', 'turbo_note_folders_open:', 'turbo_app_mode:'];
const retiredAccounts = new Set();
const retiredProjects = new Set();

// After an account is deleted, remove its local note drafts and preferences and
// stop any still-mounted workspace from writing them back while it unmounts.
export function deleteLocalNoteData(accountId, storage = browserStorage()) {
  retiredAccounts.add(accountId);
  for (const prefix of NOTE_PREFERENCE_PREFIXES) {
    try { storage?.removeItem(`${prefix}${accountId}`); } catch { /* Storage may be unavailable. */ }
  }
}

// After a project is deleted, the same for its notes: their drafts and the
// remembered open note go, and a closing workspace cannot write them back.
export function deleteLocalProjectNotes(accountId, mapId, storage = browserStorage()) {
  retiredProjects.add(mapId);
  for (const draft of readNoteDrafts(storage, accountId)) if (draft.mapId === mapId) removeNoteDraft(storage, accountId, draft);
  writeLastNote(storage, accountId, mapId, null);
}

// The note last open in each project, in one entry per account. Before notes
// belonged to projects the entry was a single note id; it is still offered,
// and a project that holds that note opens it.
const lastNoteKey = (accountId) => `turbo_note_last:${accountId}`;
function readLastNotes(storage, accountId) {
  let value;
  try { value = storage?.getItem(lastNoteKey(accountId)); } catch { return {}; }
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* An id from before notes belonged to projects. */ }
  return { legacy: value };
}
export function readLastNote(storage, accountId, mapId) {
  const entries = readLastNotes(storage, accountId);
  const byProject = entries.projects?.[mapId];
  return typeof byProject === 'string' ? byProject : typeof entries.legacy === 'string' ? entries.legacy : null;
}
export function writeLastNote(storage, accountId, mapId, noteId) {
  if (retiredAccounts.has(accountId) || (noteId && retiredProjects.has(mapId))) return;
  const projects = { ...readLastNotes(storage, accountId).projects };
  if (noteId) projects[mapId] = noteId; else delete projects[mapId];
  try {
    if (Object.keys(projects).length) storage?.setItem(lastNoteKey(accountId), JSON.stringify({ projects }));
    else storage?.removeItem(lastNoteKey(accountId));
  } catch { /* Preferences are optional. */ }
}

// Notes used to be separate from ideas and kept their unsaved text in one
// entry per account, keyed by note id: { title, content, baseRevision, mapId,
// draftId }, with the drafts of other tabs in `others`. Each of those notes is
// now the idea with the same id and revision.
const draftsKey = (accountId) => `turbo_note_drafts:${accountId}`;
function readDraftEntries(storage, accountId) {
  try {
    const value = JSON.parse(storage?.getItem(draftsKey(accountId)) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const draftsOf = (entry) => {
  if (!entry || typeof entry !== 'object') return [];
  const { others, ...first } = entry;
  return [first, ...(Array.isArray(others) ? others : [])].filter((draft) => draft && typeof draft === 'object');
};

export function readNoteDrafts(storage, accountId) {
  return Object.entries(readDraftEntries(storage, accountId)).flatMap(([noteId, entry]) =>
    draftsOf(entry).map((draft) => ({ ...draft, noteId, draftId: draft.draftId ?? 'legacy' })));
}

export function removeNoteDraft(storage, accountId, { noteId, draftId }) {
  const entries = readDraftEntries(storage, accountId);
  const [first, ...others] = draftsOf(entries[noteId]).filter((draft) => (draft.draftId ?? 'legacy') !== draftId);
  if (first) entries[noteId] = others.length ? { ...first, others } : first;
  else delete entries[noteId];
  try {
    if (Object.keys(entries).length) storage?.setItem(draftsKey(accountId), JSON.stringify(entries));
    else storage?.removeItem(draftsKey(accountId));
  } catch { /* It is offered again next time. */ }
}

// How to bring a draft into the project holding these ideas:
// { patch, expectedRevision } edits the idea its note became, as if it had just
// been typed, so a newer saved version asks which to keep; { create } adds an
// idea, when that one is gone or `taken` by another draft; {} means nothing is
// left to save; null means the draft belongs to another project.
export function noteDraftRecovery(draft, { mapId, rootId, nodes, taken = false }) {
  const node = nodes.find((entry) => entry.id === draft.noteId);
  if (draft.mapId ? draft.mapId !== mapId : !node) return null;
  // Titles are kept as the notes server saved them.
  const label = typeof draft.title === 'string' ? draft.title.trim() || 'Untitled' : node?.label ?? 'Untitled';
  const description = typeof draft.content === 'string' ? draft.content : node?.description ?? '';
  if (node && node.label === label && (node.description || '') === description) return {};
  if (node && !taken) {
    return { expectedRevision: Number.isSafeInteger(draft.baseRevision) && draft.baseRevision >= 0 ? draft.baseRevision : 0,
      patch: { ...(node.label === label ? {} : { label }), ...((node.description || '') === description ? {} : { description }) } };
  }
  return { create: { parentId: node?.id ?? rootId, label, description } };
}
