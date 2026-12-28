const { generateId } = require('./ids');
const history = require('./history');
const { insertProject } = require('./projects');

// Every idea is a note: its label is the note's title and its description the
// note's Markdown. Notes used to be records of their own, in folders, first per
// account and then per project. These schema steps carry them into the mind map.

// Schema 6: the first, account-wide notes. Kept as it was so older databases
// reach schema 7 through the same steps as new ones.
function initialize(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS note_folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES note_folders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES note_folders(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      last_operation_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_note_folders_user ON note_folders(user_id, parent_id);
    CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, folder_id);
  `);
}

const NOTES_PROJECT = Object.freeze({
  title: 'Notes',
  description: 'Notes written before notes belonged to projects.'
});

// Schema 7: notes and folders belong to a project instead of an account. Each
// account that already has notes gets a new "Notes" project holding all of
// them, so nothing is filed into a project it was never written for. SQLite
// cannot add a required foreign key to an existing table, so both tables are
// rebuilt; ids, revisions and timestamps are kept.
function attachToProjects(db) {
  db.exec(`
    CREATE TABLE note_folders_next (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES note_folders_next(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE notes_next (
      id TEXT PRIMARY KEY,
      map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES note_folders_next(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      last_operation_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const owners = db.prepare(`SELECT user_id FROM note_folders UNION SELECT user_id FROM notes`).all()
    .map((row) => row.user_id);
  if (owners.length) {
    // One statement copies all of an account's folders. SQLite checks foreign
    // keys when a statement ends, so a child stored before its parent is fine.
    const copyFolders = db.prepare(`INSERT INTO note_folders_next (id, map_id, parent_id, name, created_at, updated_at)
      SELECT id, ?, parent_id, name, created_at, updated_at FROM note_folders WHERE user_id = ?`);
    const copyNotes = db.prepare(`INSERT INTO notes_next (id, map_id, folder_id, title, content, revision, last_operation_id, created_at, updated_at)
      SELECT id, ?, folder_id, title, content, revision, last_operation_id, created_at, updated_at FROM notes WHERE user_id = ?`);
    for (const userId of owners) {
      const mapId = createNotesProject(db, userId);
      copyFolders.run(mapId, userId);
      copyNotes.run(mapId, userId);
    }
  }
  db.exec(`
    DROP TABLE notes;
    DROP TABLE note_folders;
    ALTER TABLE note_folders_next RENAME TO note_folders;
    ALTER TABLE notes_next RENAME TO notes;
    CREATE INDEX idx_note_folders_map ON note_folders(map_id, parent_id);
    CREATE INDEX idx_note_folders_parent ON note_folders(parent_id);
    CREATE INDEX idx_notes_map ON notes(map_id, folder_id);
    CREATE INDEX idx_notes_folder ON notes(folder_id);
  `);
}

// The same project POST /api/maps creates: a map with one root idea and its
// first history version.
function createNotesProject(db, userId) {
  const mapId = generateId('map');
  insertProject(db, { id: mapId, userId, title: NOTES_PROJECT.title, description: NOTES_PROJECT.description,
    rootNodeId: generateId('node'), rootLabel: NOTES_PROJECT.title, rootDescription: NOTES_PROJECT.description,
    now: new Date().toISOString() });
  return mapId;
}

const MERGE_SUMMARY = 'Moved notes into the mind map';
const COLUMN_WIDTH = 320;
const ROW_HEIGHT = 100;

// Schema 8: notes and folders become ideas. A folder is an idea holding its
// notes as children, so the notes view shows the same tree as the map. Ids,
// timestamps and note revisions carry over, which lets a draft kept in a browser
// still find its note and notice that it changed. A project that already has
// ideas of its own gets them under one new "Notes" idea instead of among them.
function mergeIntoIdeas(db) {
  const projects = db.prepare(`SELECT * FROM maps WHERE id IN
    (SELECT map_id FROM note_folders UNION SELECT map_id FROM notes) ORDER BY id`).all();
  for (const map of projects) mergeProjectNotes(db, map);
  db.exec('DROP TABLE notes; DROP TABLE note_folders;');
}

function mergeProjectNotes(db, map) {
  // Only columns that exist at this schema version: fields added to the idea
  // registry later are not in the table yet when this step runs.
  const insertIdea = db.prepare(`INSERT INTO nodes (id, map_id, label, description, is_root, color, x, y, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertNote = db.prepare(`INSERT INTO nodes (id, map_id, label, description, x, y, created_at, updated_at)
    SELECT ?, map_id, title, content, ?, ?, created_at, updated_at FROM notes WHERE id = ?`);
  const insertEdge = db.prepare(`INSERT INTO edges (id, map_id, source_node_id, target_node_id, label, kind, sort_order, created_at)
    VALUES (?, ?, ?, ?, '', 'hierarchy', ?, ?)`);
  // Inserting an idea advances its revision clock by one.
  const startClock = db.prepare(`INSERT INTO node_revision_clock (map_id, node_id, revision) VALUES (?, ?, ?)
    ON CONFLICT(map_id, node_id) DO UPDATE SET revision = max(revision, excluded.revision)`);
  const ideaExists = db.prepare('SELECT 1 FROM nodes WHERE id = ?');
  const now = new Date().toISOString();

  history.ensureBaseline(db, map.id);
  const existing = db.prepare('SELECT id, is_root, x, y, height FROM nodes WHERE map_id = ?').all(map.id);
  history.beginRevision(db, map.id, MERGE_SUMMARY);

  let root = existing.find((node) => node.id === map.root_node_id) || existing.find((node) => node.is_root);
  if (!root) {
    root = { id: generateId('node'), x: 0, y: 0 };
    insertIdea.run(root.id, map.id, map.title, '', 1, 'indigo', root.x, root.y, now, now);
    db.prepare('UPDATE maps SET root_node_id = ? WHERE id = ?').run(root.id, map.id);
  }

  const tree = readNoteTree(db, map.id);
  const separate = existing.some((node) => node.id !== root.id);
  const top = separate
    ? [{ id: generateId('node'), label: NOTES_PROJECT.title, createdAt: now, updatedAt: now, children: tree }]
    : tree;
  // Beside the root when the project has nothing else, below everything otherwise.
  const rows = placeTree(top, root.x + COLUMN_WIDTH);
  const firstRow = separate
    ? Math.max(...existing.map((node) => node.y + Math.max(node.height || 0, ROW_HEIGHT) / 2)) + ROW_HEIGHT * 1.5
    : root.y - (rows - 1) * ROW_HEIGHT / 2;

  const add = (items, parentId, firstOrder) => items.forEach((item, index) => {
    const id = ideaExists.get(item.id) ? generateId('node') : item.id;
    const y = firstRow + item.row * ROW_HEIGHT;
    if (item.note) {
      startClock.run(map.id, id, item.revision - 1);
      insertNote.run(id, item.x, y, item.id);
    } else {
      insertIdea.run(id, map.id, item.label, '', 0, 'default', item.x, y, item.createdAt, item.updatedAt);
    }
    insertEdge.run(generateId('edge'), map.id, parentId, id, firstOrder + index, item.createdAt);
    add(item.children, id, 0);
  });
  const { next } = db.prepare(`SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM edges
    WHERE map_id = ? AND source_node_id = ? AND kind = 'hierarchy'`).get(map.id, root.id);
  add(top, root.id, next);
  history.finishRevision(db, map.id);
}

// The notes sidebar's order: each folder's subfolders, then its notes, by name.
function readNoteTree(db, mapId) {
  const folders = db.prepare('SELECT * FROM note_folders WHERE map_id = ? ORDER BY name COLLATE NOCASE, id').all(mapId);
  const notes = db.prepare(`SELECT id, folder_id, revision, created_at FROM notes
    WHERE map_id = ? ORDER BY title COLLATE NOCASE, id`).all(mapId);
  const placed = new Set();
  const childrenOf = (folderId) => [
    ...folders.filter((folder) => folder.parent_id === folderId).flatMap(folderItem),
    ...notes.filter((note) => note.folder_id === folderId)
      .map((note) => ({ id: note.id, note: true, revision: note.revision, createdAt: note.created_at, children: [] }))
  ];
  const folderItem = (folder) => {
    if (placed.has(folder.id)) return [];
    placed.add(folder.id);
    return [{ id: folder.id, label: folder.name, createdAt: folder.created_at, updatedAt: folder.updated_at,
      children: childrenOf(folder.id) }];
  };
  const top = childrenOf(null);
  // Folders damaged into a loop have no way up; keep them and their notes.
  return [...top, ...folders.flatMap(folderItem)];
}

// Gives each item a column by depth and a row: one per leaf, with a parent
// centered on its children. Returns the number of rows used.
function placeTree(items, x) {
  let rows = 0;
  const place = (item, column) => {
    item.x = column;
    if (!item.children.length) { item.row = rows++; return; }
    for (const child of item.children) place(child, column + COLUMN_WIDTH);
    item.row = (item.children[0].row + item.children.at(-1).row) / 2;
  };
  for (const item of items) place(item, x);
  return rows;
}

module.exports = { initialize, attachToProjects, mergeIntoIdeas, NOTES_PROJECT, MERGE_SUMMARY };
