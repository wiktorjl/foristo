// Personal templates: copies of projects and branches that an account keeps for
// reuse. A template belongs to the account, not to the project it came from, so
// it outlives that project and is deleted with the account.
const { readEdges } = require('./projects');
const { chosenId } = require('./ids');
const { immediateTransaction, readTransaction } = require('./transaction');
const { badRequest, conflict, httpError, notFound } = require('../shared/errors.mjs');
const { descendants, forestRoots } = require('../shared/hierarchy.mjs');
const { publicIdea } = require('../shared/ideaFields.mjs');
const { topmostIdeas } = require('../shared/ideaGroups.mjs');
const { usedFiles } = require('../shared/ideaFiles.mjs');
const { MAX_TEMPLATES, MAX_TEMPLATE_BYTES, MAX_TEMPLATE_IDEAS, templateContent, templateGraph, templateOutline,
  templateText } = require('../shared/templates.mjs');

function initialize(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL CHECK (json_valid(content)),
      outline TEXT NOT NULL CHECK (json_valid(outline)),
      idea_count INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_templates_user_id ON templates(user_id);
  `);
}

// Copies of project files that templates keep, stored like uploads.
function initializeFiles(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS template_assets (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
      name TEXT NOT NULL, media_type TEXT NOT NULL, size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_template_assets_template ON template_assets(template_id);
    CREATE TRIGGER IF NOT EXISTS template_asset_delete_queue BEFORE DELETE ON template_assets BEGIN
      INSERT OR IGNORE INTO asset_deletions(id) VALUES (OLD.id);
    END;
  `);
}

const tooLarge = () => httpError(413, `A template can hold at most ${MAX_TEMPLATE_IDEAS} ideas and ${MAX_TEMPLATE_BYTES / 1_000_000} MB of notes. Save a smaller branch.`);

function createTemplateStore({ db, store, copies, textLimits }) {
  const SUMMARY = `id, name, description, outline, idea_count, created_at, updated_at,
    (SELECT COUNT(*) FROM template_assets f WHERE f.template_id = templates.id) AS file_count`;
  const statements = {
    list: db.prepare(`SELECT ${SUMMARY} FROM templates WHERE user_id = ? ORDER BY updated_at DESC, id`),
    summary: db.prepare(`SELECT ${SUMMARY} FROM templates WHERE id = ? AND user_id = ?`),
    content: db.prepare('SELECT content FROM templates WHERE id = ? AND user_id = ?'),
    owner: db.prepare('SELECT user_id FROM templates WHERE id = ?'),
    insert: db.prepare(`INSERT INTO templates (id, user_id, name, description, content, outline, idea_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    describe: db.prepare('UPDATE templates SET name = ?, description = ?, updated_at = ? WHERE id = ?'),
    replace: db.prepare('UPDATE templates SET content = ?, outline = ?, idea_count = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM templates WHERE id = ? AND user_id = ?'),
    ideas: db.prepare('SELECT id, created_at, octet_length(label) + octet_length(description) AS bytes FROM nodes WHERE map_id = ? ORDER BY created_at, id'),
    idea: db.prepare('SELECT * FROM nodes WHERE id = ?'),
    map: db.prepare('SELECT 1 FROM maps WHERE id = ?'),
    asset: db.prepare('SELECT * FROM assets WHERE id = ? AND map_id = ?'),
    fileBytes: db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM template_assets WHERE template_id = ?'),
    insertFile: db.prepare('INSERT INTO template_assets (id, template_id, name, media_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    removeFiles: db.prepare('DELETE FROM template_assets WHERE template_id = ?')
  };
  const publicTemplate = (row) => ({ ...row, outline: JSON.parse(row.outline) });

  // The ideas in the branches of nodeIds, or in the whole project without them.
  // Sizes are checked before any note is read.
  function readIdeas(map, { nodeIds }) {
    if (nodeIds !== undefined && (!Array.isArray(nodeIds) || !nodeIds.length || nodeIds.length > MAX_TEMPLATE_IDEAS || nodeIds.some((id) => typeof id !== 'string'))) {
      throw badRequest(`nodeIds must name 1 to ${MAX_TEMPLATE_IDEAS} ideas.`);
    }
    if (!statements.map.get(map.id)) throw notFound('Mind map not found.');
    const allEdges = readEdges(db, map.id);
    let ideas = statements.ideas.all(map.id);
    let rootIds;
    if (nodeIds) {
      const present = new Set(ideas.map((idea) => idea.id));
      if (nodeIds.some((id) => !present.has(id))) throw notFound('An idea to save is no longer in the project.');
      rootIds = topmostIdeas(allEdges, nodeIds);
      const chosen = new Set(rootIds.flatMap((id) => descendants(allEdges, id)));
      ideas = ideas.filter((idea) => chosen.has(idea.id));
    } else rootIds = forestRoots(ideas, allEdges, map.root_node_id).map((idea) => idea.id);
    if (ideas.length > MAX_TEMPLATE_IDEAS || ideas.reduce((sum, idea) => sum + idea.bytes, 0) > MAX_TEMPLATE_BYTES) throw tooLarge();
    const included = new Set(ideas.map((idea) => idea.id));
    return { rootIds, nodes: ideas.map(({ id }) => publicIdea(statements.idea.get(id))),
      edges: allEdges.filter((edge) => included.has(edge.source_node_id) && included.has(edge.target_node_id)) };
  }
  const filesOf = (map, graph) => [...usedFiles(graph.nodes)].map((id) => statements.asset.get(id, map.id)).filter(Boolean);

  // Copies the files the ideas use if keepFiles asks for them, then calls
  // save(copied) in a transaction. copied has the ideas as stored columns and
  // addFiles(), which records their files once the template's row exists.
  async function withIdeas(userId, templateId, map, body, save) {
    const wanted = body.keepFiles === true ? readTransaction(db, () => filesOf(map, readIdeas(map, body))) : [];
    // Files of a template that is being replaced make room for the new ones.
    const needed = wanted.reduce((sum, { size }) => sum + size, 0) - statements.fileBytes.get(templateId).bytes;
    if (wanted.length) store.assertAccountQuota(userId, needed);
    const commit = (written, missing) => immediateTransaction(db, () => {
      const graph = readIdeas(map, body);
      const files = Object.fromEntries(written.map(({ original, id }) => [original.id, id]));
      const handled = new Set([...written.map(({ original }) => original.id), ...missing.map(({ id }) => id)]);
      if (body.keepFiles === true && filesOf(map, graph).some(({ id }) => !handled.has(id))) {
        throw conflict('A file was added to these ideas while the template was being saved. Please try again.');
      }
      const content = templateContent(graph, { clearTasks: body.clearTasks === true, files });
      const text = JSON.stringify(content);
      if (Buffer.byteLength(text) > MAX_TEMPLATE_BYTES) throw tooLarge();
      const addFiles = () => {
        statements.removeFiles.run(templateId);
        if (written.length) store.assertAccountQuota(userId, written.reduce((sum, { original }) => sum + original.size, 0));
        const now = new Date().toISOString();
        for (const { original, id } of written) statements.insertFile.run(id, templateId, original.name, original.media_type, original.size, now);
      };
      const result = save({ columns: [text, JSON.stringify(templateOutline(templateGraph(content))), content.nodes.length], addFiles });
      if (result.created === false) for (const file of written) file.unused = true;
      return missing.length ? { ...result, missingFiles: missing.map(({ name }) => name) } : result;
    });
    const result = wanted.length ? await copies.copyFiles(wanted, commit) : commit([], []);
    store.drain();
    return result;
  }

  function checkName(userId, id, name) {
    if (statements.list.all(userId).some((row) => row.id !== id && row.name.toLowerCase() === name.toLowerCase())) {
      throw conflict(`You already have a template named “${name}”. Choose another name, or replace that template.`);
    }
  }

  return {
    list: (userId) => statements.list.all(userId).map(publicTemplate),

    read(userId, id) {
      return readTransaction(db, () => {
        const row = statements.summary.get(id, userId);
        if (!row) throw notFound('This template no longer exists.');
        return { ...publicTemplate(row), content: templateGraph(JSON.parse(statements.content.get(id, userId).content)) };
      });
    },

    // The client chooses the id, so a retry after a lost reply finds the
    // template the first attempt saved. With keepFiles, the files and images the
    // ideas use are copied too; missingFiles names those that no longer exist.
    async create(userId, map, body) {
      const { name, description } = templateText(body.name, body.description ?? '');
      const id = chosenId(body.id, 'template');
      const check = () => {
        const owner = statements.owner.get(id);
        if (owner) {
          const saved = statements.summary.get(id, userId);
          if (saved?.name !== name || saved.description !== description) throw conflict('A template with this id already exists.');
          return { created: false, template: publicTemplate(saved) };
        }
        if (statements.list.all(userId).length >= MAX_TEMPLATES) {
          throw httpError(413, `Your account can hold at most ${MAX_TEMPLATES} templates. Delete or replace one first.`);
        }
        checkName(userId, id, name);
        return null;
      };
      return check() || withIdeas(userId, id, map, body, ({ columns, addFiles }) => {
        // Again, now that no other request can write.
        const replay = check();
        if (replay) return replay;
        const now = new Date().toISOString();
        statements.insert.run(id, userId, name, description, ...columns, now, now);
        addFiles();
        textLimits.checkAccount(userId);
        return { created: true, template: publicTemplate(statements.summary.get(id, userId)) };
      });
    },

    // Changes the name and description and, given a project, the ideas.
    async update(userId, id, map, body) {
      const describe = () => {
        const saved = statements.summary.get(id, userId);
        if (!saved) throw notFound('This template no longer exists.');
        const { name, description } = templateText(body.name ?? saved.name, body.description ?? saved.description);
        checkName(userId, id, name);
        return () => statements.describe.run(name, description, new Date().toISOString(), id);
      };
      const reply = () => ({ template: publicTemplate(statements.summary.get(id, userId)) });
      if (!map) return immediateTransaction(db, () => { describe()(); return reply(); });
      describe();
      return withIdeas(userId, id, map, body, ({ columns, addFiles }) => {
        describe()();
        statements.replace.run(...columns, id);
        addFiles();
        textLimits.checkAccount(userId);
        return reply();
      });
    },

    // Idempotent, like deleting a project.
    remove(userId, id) {
      statements.remove.run(id, userId);
      store.drain();
      return { ok: true };
    }
  };
}

module.exports = { initialize, initializeFiles, createTemplateStore };
