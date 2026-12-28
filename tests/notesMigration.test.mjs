import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
process.env.TURBO_DB_PATH = ':memory:';
process.env.TURBO_SEED_DEMO = '0';
const { createDatabase } = require('../server/db');
const notes = require('../server/noteMigrations');
const history = require('../server/history');
const { validateHierarchy } = require('../shared/hierarchy.mjs');

const at = (minute) => `2026-12-06T10:${String(minute).padStart(2, '0')}:00.000Z`;

// Opens a new database in a temporary directory; reopen() upgrades it again.
function testDatabase(t) {
  const directory = mkdtempSync(join(tmpdir(), 'turbo-notes-migration-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, 'turbo.db');
  const env = { TURBO_SEED_DEMO: '0', TURBO_ASSET_DIR: join(directory, 'uploads') };
  const open = () => createDatabase(filename, { env, release: {} });
  const db = open();
  const user = db.prepare('INSERT INTO users(id, username, password_hash, created_at) VALUES (?, ?, ?, ?)');
  for (const id of ['alice', 'bob', 'carol']) user.run(id, id, 'test', at(0));
  return { filename, db, reopen: () => { const next = open(); t.after(() => next.close()); return next; } };
}

function addProject(db, id, userId, title) {
  db.prepare('INSERT INTO maps(id, user_id, title, root_node_id, last_edited_node_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, title, `${id}_root`, `${id}_root`, at(1), at(1));
  db.prepare('INSERT INTO nodes(id, map_id, label, is_root, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
    .run(`${id}_root`, id, title, at(1), at(1));
}

// The tree of ideas under a project's root: [label, children] in sibling order.
function outline(db, mapId) {
  const map = db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
  const children = db.prepare(`SELECT n.* FROM edges e JOIN nodes n ON n.id = e.target_node_id
    WHERE e.source_node_id = ? AND e.kind = 'hierarchy' ORDER BY e.sort_order`);
  const walk = (id) => children.all(id).map((node) => [node.label, ...(children.all(node.id).length ? [walk(node.id)] : [])]);
  return walk(map.root_node_id);
}

const consistent = (db, mapId) => {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const map = db.prepare('SELECT * FROM maps WHERE id = ?').get(mapId);
  const nodes = db.prepare('SELECT * FROM nodes WHERE map_id = ?').all(mapId);
  const edges = db.prepare('SELECT * FROM edges WHERE map_id = ?').all(mapId);
  validateHierarchy(nodes, edges, map.root_node_id);
  assert.equal(map.content_fingerprint, history.recomputeFingerprint(db, mapId));
  const spots = nodes.map((node) => `${node.x},${node.y}`);
  assert.equal(new Set(spots).size, spots.length, 'No two ideas share a position');
};

test('account-wide notes end up as the ideas of a new "Notes" project, keeping folders, ids, revisions and timestamps', (t) => {
  const { filename, db: old, reopen } = testDatabase(t);
  addProject(old, 'existing', 'alice', 'Existing project');
  history.ensureBaseline(old, 'existing');
  notes.initialize(old);
  const folder = old.prepare('INSERT INTO note_folders(id, user_id, parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const note = old.prepare(`INSERT INTO notes(id, user_id, folder_id, title, content, revision, last_operation_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // A child stored before its parent, as a moved folder can be.
  old.exec('PRAGMA foreign_keys = OFF');
  folder.run('folder_child', 'alice', 'folder_root', 'Drafts', at(3), at(4));
  folder.run('folder_root', 'alice', null, 'Work', at(2), at(2));
  old.exec('PRAGMA foreign_keys = ON');
  note.run('note_top', 'alice', null, 'Ideas', '# Ideas\n\n- one', 3, 'op-7', at(5), at(9));
  note.run('note_nested', 'alice', 'folder_child', 'Draft', 'Draft text', 1, null, at(6), at(6));
  note.run('note_bob', 'bob', null, 'Bob', 'Mine', 2, null, at(7), at(8));
  old.exec('PRAGMA user_version = 6');
  old.close();

  const db = reopen();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 10);
  assert.ok(existsSync(`${filename}.backups`), 'The upgrade keeps a snapshot from before it');
  const projectsOf = (userId) => db.prepare('SELECT * FROM maps WHERE user_id = ? ORDER BY created_at, id').all(userId);
  const [existing, alicesNotes] = projectsOf('alice');
  assert.equal(existing.id, 'existing');
  assert.deepEqual(outline(db, 'existing'), [], 'Nothing is filed into a project it was not written for');
  assert.equal(alicesNotes.title, notes.NOTES_PROJECT.title);
  assert.equal(alicesNotes.import_state, 'ready');
  consistent(db, alicesNotes.id);
  // The project was made for these notes, so they sit directly under its root.
  assert.deepEqual(outline(db, alicesNotes.id), [['Work', [['Drafts', [['Draft']]]]], ['Ideas']]);

  const idea = (id) => db.prepare('SELECT id, map_id, label, description, content_revision, created_at, updated_at FROM nodes WHERE id = ?').get(id);
  assert.deepEqual({ ...idea('note_top') }, { id: 'note_top', map_id: alicesNotes.id, label: 'Ideas', description: '# Ideas\n\n- one',
    content_revision: 3, created_at: at(5), updated_at: at(9) });
  assert.deepEqual({ ...idea('folder_child') }, { id: 'folder_child', map_id: alicesNotes.id, label: 'Drafts', description: '',
    content_revision: 1, created_at: at(3), updated_at: at(4) });
  assert.equal(idea('note_nested').content_revision, 1);

  const [bobsNotes] = projectsOf('bob');
  assert.deepEqual(outline(db, bobsNotes.id), [['Bob']]);
  assert.deepEqual(projectsOf('carol'), [], 'Accounts without notes get no new project');
  assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name IN ('notes', 'note_folders')").get().count, 0);
});

// Schema 7 kept notes per project, beside the map.
function projectNotes(db) {
  notes.initialize(db);
  notes.attachToProjects(db);
  const folder = db.prepare('INSERT INTO note_folders(id, map_id, parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const note = db.prepare(`INSERT INTO notes(id, map_id, folder_id, title, content, revision, last_operation_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`);
  return {
    folder: (id, mapId, parentId, name) => folder.run(id, mapId, parentId, name, at(2), at(3)),
    note: (id, mapId, folderId, title, content = '', revision = 1) => note.run(id, mapId, folderId, title, content, revision, at(4), at(5)),
    close() { db.exec('PRAGMA user_version = 7'); db.close(); }
  };
}

test("a project's notes join its mind map under one new idea, as one version that can be undone", (t) => {
  const { db: old, reopen } = testDatabase(t);
  addProject(old, 'plan', 'alice', 'Launch');
  const node = old.prepare('INSERT INTO nodes(id, map_id, label, x, y, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const edge = old.prepare(`INSERT INTO edges(id, map_id, source_node_id, target_node_id, kind, sort_order, created_at)
    VALUES (?, 'plan', 'plan_root', ?, 'hierarchy', ?, ?)`);
  node.run('idea_one', 'plan', 'Budget', 320, 400, at(1), at(1));
  edge.run('edge_one', 'idea_one', 0, at(1));
  // An idea that already has the id of a note keeps it.
  node.run('shared_id', 'plan', 'Team', 320, -400, at(1), at(1));
  edge.run('edge_two', 'shared_id', 1, at(1));
  history.ensureBaseline(old, 'plan');
  addProject(old, 'untouched', 'alice', 'No notes here');
  history.ensureBaseline(old, 'untouched');
  const legacy = projectNotes(old);
  legacy.folder('folder_b', 'plan', null, 'research');
  legacy.folder('folder_a', 'plan', null, 'Archive');
  legacy.folder('folder_empty', 'plan', 'folder_b', 'Empty');
  legacy.note('note_b', 'plan', 'folder_b', 'Sources', '# Sources', 12);
  legacy.note('note_a', 'plan', 'folder_b', 'Interviews', 'Text');
  legacy.note('shared_id', 'plan', null, 'Same id', 'Kept too', 4);
  legacy.close();

  const db = reopen();
  consistent(db, 'plan');
  assert.deepEqual(outline(db, 'plan'), [['Budget'], ['Team'],
    ['Notes', [['Archive'], ['research', [['Empty'], ['Interviews'], ['Sources']]], ['Same id']]]],
  'Folders come before notes, each by name, after the ideas already there');
  assert.equal(db.prepare("SELECT label FROM nodes WHERE id = 'shared_id'").get().label, 'Team');
  const moved = db.prepare("SELECT * FROM nodes WHERE label = 'Same id'").get();
  assert.equal(moved.description, 'Kept too');
  assert.equal(moved.content_revision, 4);
  const sources = db.prepare("SELECT * FROM nodes WHERE id = 'note_b'").get();
  assert.deepEqual([sources.description, sources.content_revision, sources.updated_at], ['# Sources', 12, at(5)]);
  const lowest = Math.max(...db.prepare("SELECT y FROM nodes WHERE id IN ('plan_root', 'idea_one', 'shared_id')").all().map((row) => row.y));
  assert.ok(db.prepare("SELECT y FROM nodes WHERE map_id = 'plan' AND id NOT IN ('plan_root', 'idea_one', 'shared_id')").all()
    .every((row) => row.y > lowest), 'New ideas are placed clear of the existing ones');

  const map = db.prepare("SELECT * FROM maps WHERE id = 'plan'").get();
  assert.equal(map.updated_at, at(1), 'The project keeps its place in the list');
  assert.equal(map.last_edited_node_id, 'plan_root');
  assert.deepEqual(db.prepare("SELECT version, summary FROM map_versions WHERE map_id = 'plan' ORDER BY version").all().map((row) => ({ ...row })),
    [{ version: 1, summary: 'Initial version' }, { version: 2, summary: notes.MERGE_SUMMARY }]);
  history.rollback(db, 'plan', 1, 2);
  assert.deepEqual(outline(db, 'plan'), [['Budget'], ['Team']]);
  history.rollback(db, 'plan', 2, 3);
  assert.equal(db.prepare("SELECT description FROM nodes WHERE id = 'note_b'").get().description, '# Sources', 'Version history holds the notes');

  const untouched = db.prepare("SELECT * FROM maps WHERE id = 'untouched'").get();
  assert.equal(untouched.version, 1, 'A project without notes gets no new version');
});

test('damaged folders and a missing root lose no notes', (t) => {
  const { db: old, reopen } = testDatabase(t);
  old.prepare(`INSERT INTO maps(id, user_id, title, created_at, updated_at) VALUES ('rootless', 'alice', 'Rootless', ?, ?)`).run(at(1), at(1));
  const legacy = projectNotes(old);
  legacy.folder('loop_a', 'rootless', null, 'Loop A');
  legacy.folder('loop_b', 'rootless', 'loop_a', 'Loop B');
  old.exec("UPDATE note_folders SET parent_id = 'loop_b' WHERE id = 'loop_a'");
  legacy.note('note_loop', 'rootless', 'loop_b', 'Inside', 'Still here');
  legacy.close();

  const db = reopen();
  consistent(db, 'rootless');
  assert.equal(db.prepare("SELECT n.label FROM maps m JOIN nodes n ON n.id = m.root_node_id WHERE m.id = 'rootless'").get().label, 'Rootless');
  assert.deepEqual(outline(db, 'rootless'), [['Loop A', [['Loop B', [['Inside']]]]]]);
  assert.equal(db.prepare("SELECT description FROM nodes WHERE id = 'note_loop'").get().description, 'Still here');
});
