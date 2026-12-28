import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteLocalNoteData, deleteLocalProjectNotes, noteDraftRecovery, readLastNote, readNoteDrafts, removeNoteDraft,
  writeLastNote } from '../src/utils/noteLocalData.mjs';

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), values };
}
const draft = (overrides = {}) => ({ title: 'Plan', content: 'Typed offline', folder_id: null, draftId: 'd1', baseRevision: 3, mapId: 'map_a', ...overrides });

test('drafts of the separate notes are listed for every tab and forgotten one at a time', () => {
  const storage = memoryStorage({ 'turbo_note_drafts:me': { n1: { ...draft(), others: [draft({ draftId: 'd2', content: 'Other tab' })] },
    n2: { content: 'No project or id' }, broken: null } });
  const drafts = readNoteDrafts(storage, 'me');
  assert.deepEqual(drafts.map(({ noteId, draftId, content }) => [noteId, draftId, content]),
    [['n1', 'd1', 'Typed offline'], ['n1', 'd2', 'Other tab'], ['n2', 'legacy', 'No project or id']]);
  removeNoteDraft(storage, 'me', drafts[0]);
  assert.deepEqual(readNoteDrafts(storage, 'me').map((entry) => entry.draftId), ['d2', 'legacy']);
  removeNoteDraft(storage, 'me', drafts[1]);
  removeNoteDraft(storage, 'me', drafts[2]);
  assert.deepEqual(readNoteDrafts(storage, 'me'), []);
  assert.deepEqual(readNoteDrafts(memoryStorage({ 'turbo_note_drafts:me': 'not json' }), 'me'), []);
  assert.deepEqual(readNoteDrafts(null, 'me'), []);
});

test('a draft is saved to the idea its note became, on the revision it was typed on', () => {
  const nodes = [{ id: 'root', label: 'Project', description: '' }, { id: 'n1', label: 'Plan', description: 'Saved' }];
  const recover = (overrides, extra = {}) => noteDraftRecovery({ noteId: 'n1', ...draft(overrides) }, { mapId: 'map_a', rootId: 'root', nodes, ...extra });
  assert.deepEqual(recover(), { expectedRevision: 3, patch: { description: 'Typed offline' } });
  assert.deepEqual(recover({ title: ' New name ', content: 'Saved' }), { expectedRevision: 3, patch: { label: 'New name' } });
  assert.deepEqual(recover({ content: 'Saved' }), {}, 'Nothing to save');
  assert.equal(recover({ baseRevision: -1 }).expectedRevision, 0, 'An unknown revision asks which version to keep');
  assert.equal(recover({ mapId: 'map_b' }), null, 'Another project’s draft waits for it');
  assert.ok(recover({ mapId: null }).patch, 'A draft from before notes had projects goes where its note went');
  assert.equal(noteDraftRecovery({ noteId: 'n9', ...draft({ mapId: null }) }, { mapId: 'map_a', rootId: 'root', nodes }), null);
  // The note is gone, or another tab's draft already claims it.
  assert.deepEqual(recover({ title: '' }, { nodes: nodes.slice(0, 1) }), { create: { parentId: 'root', label: 'Untitled', description: 'Typed offline' } });
  assert.deepEqual(recover({}, { taken: true }), { create: { parentId: 'n1', label: 'Plan', description: 'Typed offline' } });
});

test('deleting an account removes its local note data and stops later writes', () => {
  const storage = memoryStorage({ 'turbo_note_drafts:gone': { n1: draft() }, 'turbo_note_mode:gone': 'source', 'turbo_note_mode:kept': 'source' });
  deleteLocalNoteData('gone', storage);
  writeLastNote(storage, 'gone', 'map_a', 'written while unmounting');
  assert.deepEqual([...storage.values.keys()], ['turbo_note_mode:kept']);
});

test('the last open note is kept per project; deleting a project removes only its own data', () => {
  // A bare note id was written before notes belonged to projects.
  const storage = memoryStorage({ 'turbo_note_last:me': 'old',
    'turbo_note_drafts:me': { a1: draft({ mapId: 'map_alpha' }), b1: draft({ mapId: 'map_beta' }) } });
  assert.equal(readLastNote(storage, 'me', 'map_alpha'), 'old', 'Any project may claim the note last open before projects');
  writeLastNote(storage, 'me', 'map_alpha', 'a1');
  writeLastNote(storage, 'me', 'map_beta', 'b1');
  assert.equal(readLastNote(storage, 'me', 'map_alpha'), 'a1');
  assert.equal(readLastNote(storage, 'me', 'map_gamma'), null);

  deleteLocalProjectNotes('me', 'map_alpha', storage);
  writeLastNote(storage, 'me', 'map_alpha', 'written while unmounting');
  assert.equal(readLastNote(storage, 'me', 'map_alpha'), null);
  assert.equal(readLastNote(storage, 'me', 'map_beta'), 'b1');
  assert.deepEqual(readNoteDrafts(storage, 'me').map((entry) => entry.noteId), ['b1']);
});
