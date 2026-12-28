const { createHash } = require('node:crypto');
const history = require('./history');
const opml = require('./opml');
const markdown = require('./markdownExport');
const notes = require('./notesExport');
const fingerprint = require('./historyFingerprint');
const { readAssetFile } = require('./assetFiles');
const { assertProjectBudget } = require('./requestBudget');
const { prepareImport } = require('./stagedImports');
const { readTransaction } = require('./transaction');
const { writeParts } = require('./transferFiles');
const { assertRoomForProject, projectTextBytes } = require('./textLimits');
const { IDEA_INSERT_FIELDS, publicIdea } = require('../shared/ideaFields.mjs');
const { assetLinks, formatAssetLink } = require('../shared/assetLinks.mjs');
const notices = require('./transferNotices');
const { invalid } = opml;

const EXPORT_FORMATS = {
  opml: { extension: 'opml', type: 'text/x-opml; charset=utf-8' },
  markdown: { extension: 'md', type: 'text/markdown; charset=utf-8' },
  // A Markdown file for each idea.
  notes: { extension: 'zip', type: 'application/zip' }
};

function initialize(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS project_imports (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    import_id TEXT NOT NULL, content_hash TEXT NOT NULL,
    map_id TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, import_id)
  );`);
}

// The import for a database in memory, which no worker thread can open.
function importProject(db, store, userId, bytes, importId) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  // Serialize the receipt with project creation so explicit retries, including
  // after a lost response, cannot duplicate a project across server processes.
  return store.transactionWithUploads((upload) => {
    const receipt = db.prepare('SELECT * FROM project_imports WHERE user_id = ? AND import_id = ?').get(userId, importId);
    if (receipt && receipt.content_hash !== hash) invalid('This import identifier was already used for a different file.', 409);
    const plan = prepareImport(store, [bytes], userId);
    if (receipt) return { mapId: receipt.map_id, notices: plan.notices };
    assertProjectBudget(db, userId);
    assertRoomForProject(db, userId, plan.nodes, plan);
    const { map } = plan;
    db.prepare(`INSERT INTO maps (id, user_id, title, description, root_node_id, last_edited_node_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(map.id, userId, map.title, map.description, map.root_node_id, map.last_edited_node_id, map.created_at, map.updated_at);
    for (const file of plan.files) upload(map.id, file.name, file.read(), null, file.id);
    const insertNode = db.prepare(`INSERT INTO nodes(${IDEA_INSERT_FIELDS.join(',')}) VALUES(${IDEA_INSERT_FIELDS.map(() => '?').join(',')})`);
    for (const row of plan.nodes) insertNode.run(...IDEA_INSERT_FIELDS.map((key) => row[key]));
    const insertEdge = db.prepare(`INSERT INTO edges(${fingerprint.EDGE_FIELDS.join(',')}) VALUES(${fingerprint.EDGE_FIELDS.map(() => '?').join(',')})`);
    for (const row of plan.edges) insertEdge.run(...fingerprint.EDGE_FIELDS.map((key) => row[key]));
    const insertMissing = db.prepare('INSERT INTO node_positions VALUES(?,?,0,0)');
    for (const id of plan.missing) insertMissing.run(map.id, id);
    db.prepare('UPDATE maps SET tour_stops = ? WHERE id = ?').run(plan.tour, map.id);
    history.ensureBaseline(db, map.id);
    db.prepare('INSERT INTO project_imports VALUES (?, ?, ?, ?)').run(userId, importId, hash, map.id);
    return { mapId: map.id, notices: plan.notices };
  });
}

// The project's structure, and read(id) for one whole idea at a time, so that an
// export never holds all of them.
function readForExport(db, mapId) {
  const map = db.prepare("SELECT * FROM maps WHERE id = ? AND import_state = 'ready'").get(mapId);
  const nodes = db.prepare('SELECT id, created_at FROM nodes WHERE map_id = ? ORDER BY created_at, id').all(mapId);
  const edges = db.prepare('SELECT id, source_node_id, target_node_id, kind, sort_order, label, created_at FROM edges WHERE map_id = ? ORDER BY created_at, id').all(mapId);
  const idea = db.prepare('SELECT * FROM nodes WHERE id = ?');
  return { map, nodes, edges, read: (id) => { const row = idea.get(id); return row && publicIdea(row); } };
}

// Files used by the project's ideas and tour, with every place that uses them.
// A note can link to an image uploaded in another project, when its text was
// copied from there; that image is exported too if the same account owns it.
function referencedFiles(db, map) {
  const uses = new Map();
  const use = (id, idea, name) => {
    if (!uses.has(id)) uses.set(id, []);
    uses.get(id).push({ idea, name });
  };
  const attaching = db.prepare("SELECT label, asset_ids, attachment_labels FROM nodes WHERE map_id = ? AND asset_ids <> '[]' ORDER BY created_at, id");
  for (const row of attaching.iterate(map.id)) {
    const node = publicIdea(row);
    for (const id of node.asset_ids) use(id, node.label, node.attachment_labels[id]);
  }
  const linking = db.prepare('SELECT label, description FROM nodes WHERE map_id = ? AND instr(description, ?) > 0 ORDER BY created_at, id');
  for (const node of linking.iterate(map.id, formatAssetLink(''))) {
    for (const [id, alt] of assetLinks(node.description)) use(id, node.label, alt);
  }
  for (const stop of JSON.parse(map.tour_stops || '[]')) {
    for (const [id, alt] of assetLinks(stop.notes || '')) use(id, stop.title || 'Presentation tour', alt);
  }
  const find = db.prepare(`SELECT a.* FROM assets a JOIN maps m ON m.id = a.map_id
    WHERE a.id = ? AND m.user_id = ? AND m.import_state = 'ready'`);
  return { uses, files: [...uses.keys()].map((id) => find.get(id, map.user_id)).filter(Boolean) };
}

// Writes the document to a new file and returns notices about anything it could
// not include. A file missing from storage never keeps the rest of the project
// from being exported.
function exportProject(db, store, mapId, format, target, progress) {
  if (!Object.hasOwn(EXPORT_FORMATS, format)) invalid('Choose a supported export format.');
  // A read transaction pins graph and metadata to one snapshot across processes.
  return readTransaction(db, () => {
    const graph = readForExport(db, mapId);
    const { uses, files } = referencedFiles(db, graph.map);
    if (format === 'markdown') {
      writeParts(target, markdown.encode(graph, files), progress);
      return [];
    }
    const exported = new Set();
    const altered = [];
    const readFile = (file) => {
      try {
        const bytes = readAssetFile(store.config.directory, file);
        exported.add(file.id);
        return bytes;
      } catch { return null; }
    };
    writeParts(target, format === 'notes' ? notes.encode(graph, files, readFile) : opml.encode(graph, files, readFile, altered), progress);
    const names = new Map(files.map((file) => [file.id, file.name]));
    const missing = [...uses].filter(([id]) => !exported.has(id))
      .flatMap(([id, places]) => places.map(({ idea, name }) => ({ idea, name: name || names.get(id) })));
    return [...notices.missingFromExport(missing), ...notices.replacedCharacters(altered)];
  });
}

// About how much disk space an export takes: its text, and its files as base64.
function exportBytes(db, mapId, format) {
  const files = format !== 'markdown' ? db.prepare('SELECT ifnull(SUM(size), 0) AS bytes FROM assets WHERE map_id = ?').get(mapId).bytes : 0;
  return projectTextBytes(db, mapId) + files * 4 / 3;
}

module.exports = { EXPORT_FORMATS, initialize, importProject, exportProject, exportBytes };
