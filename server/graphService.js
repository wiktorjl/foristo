// Project, idea and connection operations behind the graph API. Each write runs
// in one immediate transaction that also records a history version; the routes
// in graphRoutes.js only translate HTTP to these calls. Every function taking a
// `map` expects a project the caller already checked the account owns.
const history = require('./history');
const hierarchy = require('./hierarchy');
const assets = require('./assets');
const images = require('./images');
const tasks = require('./tasks');
const tours = require('./tours');
const { checkMutation, recordMutation, createdRevision, recordCreation } = require('./nodeMutations');
const { assertProjectBudget } = require('./requestBudget');
const { edgeChanges } = require('./edgeChanges');
const { parentOrder } = require('./parentOrder');
const { nodeStatements } = require('./nodeRecords');
const { immediateTransaction, readTransaction } = require('./transaction');
const { chosenId, generateId, isClientToken, isRecordId } = require('./ids');
const { assertRoomForProject } = require('./textLimits');
const { insertProject, readEdges, readGraph, readNodes, publicGraph } = require('./projects');
const { HttpError, badRequest, conflict, httpError, notFound } = require('../shared/errors.mjs');
const { compareSiblings, validateHierarchy } = require('../shared/hierarchy.mjs');
const { usedFiles, withFiles } = require('../shared/ideaFiles.mjs');
const { MAX_TEMPLATE_IDEAS } = require('../shared/templates.mjs');
const { creationTime, relationshipLabel } = require('../shared/formatting.mjs');
const { IDEA_FIELDS, IDEA_CHANGE_FIELDS, MAX_IDEA_LABEL_LENGTH, MAX_IDEA_DESCRIPTION_LENGTH, normalizeIdeaFields, publicIdea } = require('../shared/ideaFields.mjs');

const MAX_TITLE_LENGTH = 200;
const MAX_MAP_DESCRIPTION_LENGTH = 2000;
// What one set of changes may hold. Undoing it restores every connection of the
// ideas it created, so connections get more room.
const MAX_CHANGED_IDEAS = 1000;
const MAX_CHANGED_EDGES = 5000;
// What one undo may bring back, or a new project start with. More than the app
// can send: this many of its ideas or connections do not fit in one request.
const MAX_RESTORED_IDEAS = 20_000;
const MAX_RESTORED_EDGES = 25_000;
const MAX_BATCH_UPDATES = 200;
const NO_EDGE_CHANGES = Object.freeze({ changedEdges: Object.freeze([]), deletedEdgeIds: Object.freeze([]) });

// Version summaries quote labels on one line.
function historyLabel(label) {
  const compact = String(label).replace(/\s+/g, ' ').trim();
  return compact.length > 80 ? `${compact.slice(0, 79)}…` : compact;
}

function checkIdeaText(label, description) {
  if (label.length > MAX_IDEA_LABEL_LENGTH) throw badRequest(`Node label must be at most ${MAX_IDEA_LABEL_LENGTH} characters.`);
  if (description.length > MAX_IDEA_DESCRIPTION_LENGTH) {
    throw badRequest(`Node description must be at most ${MAX_IDEA_DESCRIPTION_LENGTH} characters.`);
  }
}

function checkMapText(title, description) {
  if (title.length > MAX_TITLE_LENGTH) throw badRequest(`Map title must be at most ${MAX_TITLE_LENGTH} characters.`);
  if (description.length > MAX_MAP_DESCRIPTION_LENGTH) {
    throw badRequest(`Map description must be at most ${MAX_MAP_DESCRIPTION_LENGTH} characters.`);
  }
}

function createGraphService({ db, assetStore, copies, textLimits }) {
  const nodeWrites = nodeStatements(db);
  const statements = {
    enrichedMaps: db.prepare(`
      SELECT m.id, m.user_id, m.title, m.description, m.root_node_id, m.last_edited_node_id,
        m.created_at, m.updated_at, m.version, m.revision, m.tour_stops,
        (SELECT COUNT(*) FROM nodes n WHERE n.map_id = m.id) AS node_count,
        (SELECT COUNT(*) FROM nodes n WHERE n.map_id = m.id AND n.is_starred = 1) AS starred_count,
        (SELECT COUNT(*) FROM edges e WHERE e.map_id = m.id) AS edge_count,
        (SELECT n.label FROM nodes n WHERE n.id = m.last_edited_node_id) AS last_edited_node_label,
        (SELECT n.label FROM nodes n WHERE n.id = m.root_node_id) AS root_node_label
      FROM maps m
      WHERE m.user_id = ? AND m.import_state = 'ready'
      ORDER BY m.updated_at DESC`),
    accountNodes: db.prepare(`
      SELECT ${IDEA_FIELDS.map(({ name }) => `n.${name}`).join(', ')}, m.title AS map_title
      FROM nodes n JOIN maps m ON m.id = n.map_id
      WHERE m.user_id = ? AND m.import_state = 'ready'
      ORDER BY n.created_at ASC, n.id ASC`),
    accountEdges: db.prepare(`
      SELECT e.* FROM edges e JOIN maps m ON m.id = e.map_id
      WHERE m.user_id = ? AND m.import_state = 'ready'
      ORDER BY e.created_at ASC, e.id ASC`),
    map: db.prepare('SELECT * FROM maps WHERE id = ?'),
    ownedTemplate: db.prepare('SELECT 1 FROM templates WHERE id = ? AND user_id = ?'),
    node: db.prepare('SELECT * FROM nodes WHERE id = ? AND map_id = ?'),
    nodeById: db.prepare('SELECT * FROM nodes WHERE id = ?'),
    nodeExists: db.prepare('SELECT 1 FROM nodes WHERE id = ?'),
    nodeLabel: db.prepare('SELECT id, label, is_root FROM nodes WHERE id = ? AND map_id = ?'),
    latestNode: db.prepare('SELECT id FROM nodes WHERE map_id = ? ORDER BY updated_at DESC LIMIT 1'),
    edge: db.prepare('SELECT * FROM edges WHERE id = ? AND map_id = ?'),
    parentEdge: db.prepare("SELECT * FROM edges WHERE map_id = ? AND target_node_id = ? AND kind = 'hierarchy'"),
    edgeById: db.prepare('SELECT * FROM edges WHERE id = ?'),
    edgeWithLabels: db.prepare(`SELECT e.source_node_id, s.label AS source, t.label AS target FROM edges e
      JOIN nodes s ON s.id = e.source_node_id JOIN nodes t ON t.id = e.target_node_id
      WHERE e.id = ? AND e.map_id = ?`),
    parentsOf: db.prepare("SELECT DISTINCT source_node_id FROM edges WHERE map_id = ? AND target_node_id = ? AND kind = 'hierarchy'"),
    latestVersion: db.prepare('SELECT MAX(version) AS version FROM map_versions WHERE map_id = ?'),
    versions: db.prepare(`SELECT version, summary, created_at, restored_from_version FROM map_versions
      WHERE map_id = ? AND version < ? ORDER BY version DESC LIMIT ?`),
    updateMap: db.prepare('UPDATE maps SET title = ?, description = ?, last_edited_node_id = ?, updated_at = ? WHERE id = ?'),
    setRoot: db.prepare('UPDATE maps SET root_node_id = ?, last_edited_node_id = ? WHERE id = ?'),
    saveTour: db.prepare('UPDATE maps SET tour_stops = ?, updated_at = ? WHERE id = ?'),
    markEdited: db.prepare('UPDATE maps SET last_edited_node_id = ?, updated_at = ? WHERE id = ?'),
    touchMap: db.prepare('UPDATE maps SET updated_at = ? WHERE id = ?'),
    deleteMap: db.prepare('DELETE FROM maps WHERE id = ?'),
    savePosition: db.prepare('UPDATE nodes SET x = ?, y = ?, updated_at = ? WHERE id = ? AND map_id = ?'),
    deleteNodeEdges: db.prepare('DELETE FROM edges WHERE (source_node_id = ? OR target_node_id = ?) AND map_id = ?'),
    deleteNode: db.prepare('DELETE FROM nodes WHERE id = ? AND map_id = ?'),
    deleteEdge: db.prepare('DELETE FROM edges WHERE id = ? AND map_id = ?'),
    setSiblingOrder: db.prepare('UPDATE edges SET sort_order = ? WHERE id = ? AND map_id = ?')
  };
  const readMap = (mapId) => statements.map.get(mapId);
  // Ends a write that can add text or history.
  const finishRevision = (map, options) => textLimits.checkWrite(map, history.finishRevision(db, map.id, options));
  // Ends a deletion, which must work for an account that is over its limits. What
  // it records still counts toward them.
  const finishDeletion = (map, options) => textLimits.recordDeletion(map, history.finishRevision(db, map.id, options));

  // Attachments, images, their labels and the task are checked against the
  // project's uploads; an omitted field keeps the previous value.
  function ideaReferences(mapId, body, previous) {
    const assetIds = body.asset_ids === undefined ? previous?.asset_ids || '[]' : assetStore.references(mapId, body.asset_ids);
    const imageInput = body.images === undefined ? JSON.parse(previous?.images || '[]') : body.images;
    return {
      asset_ids: assetIds,
      images: images.references(db, mapId, imageInput, JSON.parse(assetIds)),
      attachment_labels: assets.attachmentLabels(JSON.parse(assetIds), body.attachment_labels, previous?.attachment_labels),
      task: tasks.serialize(body.task, previous?.task)
    };
  }

  const validDetailViewMode = (value, fallback = 'markdown') => (
    ['live', 'source', 'reading', 'raw', 'markdown'].includes(value) ? value : fallback
  );

  // The row a created idea is stored as. previous is the idea already stored
  // under its id, for comparing a retried create with what it saved.
  function newIdeaRow(mapId, body, now, previous) {
    const fields = normalizeIdeaFields({ ...body, is_starred: body.is_starred ? 1 : 0, is_root: 0,
      detail_view_mode: validDetailViewMode(body.detail_view_mode, 'markdown'),
      created_at: creationTime(body.created_at ?? undefined, now), updated_at: now }, previous);
    // A recreated idea keeps the established create API's default accent.
    if (body.color == null || body.color === '') fields.color = 'default';
    return { ...fields, id: body.id, map_id: mapId, style: JSON.stringify(fields.style), groups: JSON.stringify(fields.groups),
      ...ideaReferences(mapId, body, previous) };
  }

  function listMaps(userId) {
    return statements.enrichedMaps.all(userId);
  }

  // The legacy full listing repeats every idea under allNodes and graphsByMapId,
  // so each row is serialized once and its text reused in both places.
  function workspaceJson(userId) {
    const { maps, nodes, edges } = readTransaction(db, () => ({
      maps: listMaps(userId),
      nodes: statements.accountNodes.all(userId).map(publicIdea),
      edges: statements.accountEdges.all(userId)
    }));
    const graphs = new Map(maps.map((map) => [map.id, { nodes: [], edges: [] }]));
    const nodeJson = nodes.map((node) => {
      const text = JSON.stringify(node);
      graphs.get(node.map_id)?.nodes.push(text);
      return text;
    });
    for (const edge of edges) graphs.get(edge.map_id)?.edges.push(JSON.stringify(edge));
    const graphJson = [...graphs].map(([id, graph]) =>
      `${JSON.stringify(id)}:{"nodes":[${graph.nodes.join(',')}],"edges":[${graph.edges.join(',')}]}`);
    return `{"maps":${JSON.stringify(maps)},"allNodes":[${nodeJson.join(',')}],"graphsByMapId":{${graphJson.join(',')}}}`;
  }

  // The rows a project created with ideas, such as from a template, starts with.
  // One of them is its root, which takes the root label.
  function startingRows(mapId, rootNodeId, rootLabel, body, now) {
    const nodes = body.nodes, edges = body.edges ?? [];
    // One more than a template holds: several branches get a root above them.
    if (!Array.isArray(nodes) || nodes.length > MAX_TEMPLATE_IDEAS + 1 || nodes.some((node) => !node || typeof node !== 'object')
      || !Array.isArray(edges) || edges.length > MAX_RESTORED_EDGES || edges.some((edge) => !edge || typeof edge !== 'object')) {
      throw badRequest(`A new project can start with at most ${MAX_TEMPLATE_IDEAS} ideas and the connections between them.`);
    }
    const ideas = nodes.map((node) => {
      const text = { label: String(node.label ?? ''), description: String(node.description ?? '') };
      checkIdeaText(text.label, text.description);
      const id = chosenId(node.id, 'node');
      const row = newIdeaRow(mapId, { ...node, ...text, id }, now);
      return id === rootNodeId ? { ...row, label: rootLabel, is_root: 1 } : row;
    });
    const connections = edges.map((edge) => ({ id: chosenId(edge.id, 'edge'), source_node_id: edge.source_node_id, target_node_id: edge.target_node_id,
      kind: edge.kind, sort_order: edge.sort_order ?? null, label: relationshipLabel(edge.label ?? '', edge.kind), created_at: creationTime(edge.created_at ?? undefined, now) }));
    if (!ideas.some((idea) => idea.is_root) || [ideas, connections].some((rows) => new Set(rows.map((row) => row.id)).size !== rows.length)) {
      throw badRequest('A new project needs its root idea, and an id of its own for each idea and connection.');
    }
    try { validateHierarchy(ideas, connections, rootNodeId); } catch (error) { throw badRequest(error.message); }
    if (ideas.some((idea) => statements.nodeExists.get(idea.id)) || connections.some((edge) => statements.edgeById.get(edge.id))) {
      throw conflict('An idea or connection with this id already exists.');
    }
    return { nodes: ideas, edges: connections };
  }

  // A project made from a template that holds files (templateId) gets its own
  // copies of the ones its ideas use. Their ids in body.nodes are the template's.
  async function createMap(userId, body) {
    if (body.templateId === undefined || (body.id && readMap(String(body.id)))) return createProject(userId, body);
    if (!Array.isArray(body.nodes) || body.nodes.some((node) => ![node?.asset_ids, node?.images].every(Array.isArray)
      || node.asset_ids.some((id) => typeof id !== 'string') || node.images.some((image) => typeof image?.asset_id !== 'string') || typeof node.description !== 'string' || !node.attachment_labels || typeof node.attachment_labels !== 'object')) {
      throw badRequest('A project made from a template needs its ideas.');
    }
    if (typeof body.templateId !== 'string' || !statements.ownedTemplate.get(body.templateId, userId)) throw notFound('This template no longer exists.');
    const originals = [...usedFiles(body.nodes)].map((id) => copies.find({ templateId: body.templateId }, id));
    if (originals.some((file) => !file)) throw conflict('This template changed in another tab. Close the templates, open them again and choose it once more.');
    if (originals.length > assetStore.config.maxPerMap) throw conflict(`A project can hold at most ${assetStore.config.maxPerMap} files.`);
    assetStore.assertAccountQuota(userId, originals.reduce((sum, { size }) => sum + size, 0));
    return copies.copyFiles(originals, (files, missing) => {
      const ids = Object.fromEntries(files.map(({ original, id }) => [original.id, id]));
      const result = createProject(userId, { ...body, nodes: body.nodes.map((node) => withFiles(node, ids)) }, files);
      if (!result.created) for (const file of files) file.unused = true;
      return { ...result, missingFiles: missing.map(({ name }) => name) };
    });
  }

  function createProject(userId, body, files = []) {
    const title = String(body.title || 'Untitled Mind Map').trim() || 'Untitled Mind Map';
    const description = String(body.description || '').trim();
    const rootLabel = String(body.rootLabel || title).trim() || title;
    checkMapText(title, description);
    if (rootLabel.length > MAX_IDEA_LABEL_LENGTH) throw badRequest(`Root node label must be at most ${MAX_IDEA_LABEL_LENGTH} characters.`);
    const clientSuppliedId = Boolean(body.id);
    const mapId = chosenId(body.id, 'map');
    const rootNodeId = chosenId(body.rootNodeId, 'node');

    // A retry after a lost success response reuses the generated ids. Return the
    // project that already committed only when the retry is the same request from
    // the same owner; otherwise the id is a conflicting claim, not a replay.
    const committedReplay = () => {
      const existing = readMap(mapId);
      if (!existing) return null;
      const root = statements.nodeLabel.get(rootNodeId, mapId);
      return existing.user_id === userId && existing.import_state === 'ready' && existing.root_node_id === rootNodeId
        && existing.title === title && existing.description === description && root?.label === rootLabel ? existing : null;
    };
    if (clientSuppliedId && readMap(mapId)) {
      const replay = committedReplay();
      if (!replay) throw conflict('A project with this id already exists.');
      return { created: false, graph: readGraph(db, replay) };
    }
    // Node ids are global, so a supplied root id cannot reuse any existing idea
    // (identical replays returned above, before reaching this check).
    if (body.rootNodeId && statements.nodeExists.get(rootNodeId)) throw conflict('An idea with this id already exists.');

    try {
      immediateTransaction(db, () => {
        assertProjectBudget(db, userId);
        const now = new Date().toISOString();
        if (files.length) {
          // The ideas are checked against the project's files before it is inserted.
          db.exec('PRAGMA defer_foreign_keys = ON');
          assetStore.assertAccountQuota(userId, files.reduce((sum, { original }) => sum + original.size, 0));
          copies.addToProject(mapId, files, now);
        }
        const starting = body.nodes === undefined ? {} : startingRows(mapId, rootNodeId, rootLabel, body, now);
        if (starting.nodes) assertRoomForProject(db, userId, starting.nodes, { ...starting, limits: textLimits.limits });
        insertProject(db, { id: mapId, userId, title, description, rootNodeId, rootLabel,
          rootDescription: description || 'The main idea of this project.', now, ...starting });
        textLimits.checkAccount(userId);
      });
    } catch (error) {
      // Another writer may have committed the same retried request first.
      const replay = clientSuppliedId ? committedReplay() : null;
      if (replay) return { created: false, graph: readGraph(db, replay) };
      throw error;
    }
    return { created: true, graph: readGraph(db, readMap(mapId)) };
  }

  // Every project has a root idea; one lost to damaged data is recreated.
  function openMap(map) {
    const nodes = readNodes(db, map.id);
    if (nodes.length) return publicGraph({ map, nodes, edges: readEdges(db, map.id) });
    const rootNodeId = generateId('node');
    const now = new Date().toISOString();
    try {
      immediateTransaction(db, () => {
        history.beginRevision(db, map.id, 'Restored missing root node');
        nodeWrites.insert({ id: rootNodeId, map_id: map.id, label: map.title, is_root: 1, color: 'indigo', created_at: now, updated_at: now });
        statements.setRoot.run(rootNodeId, rootNodeId, map.id);
        history.finishRevision(db, map.id);
      });
    } catch (cause) {
      throw httpError(500, 'Failed to restore the root node.', { cause });
    }
    return readGraph(db, readMap(map.id));
  }

  function listVersions(map, { before: beforeInput, limit: limitInput }) {
    const latest = statements.latestVersion.get(map.id).version;
    const before = beforeInput === undefined ? latest + 1 : Number(beforeInput);
    const limit = limitInput === undefined ? 50 : Number(limitInput);
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw badRequest('Invalid version history pagination.');
    }
    const rows = statements.versions.all(map.id, before, limit + 1);
    const versions = rows.slice(0, limit);
    return { version: map.version, revision: map.revision, versions, ...(rows.length > limit ? { nextBefore: versions.at(-1).version } : {}) };
  }

  function restoreVersion(map, { version, expectedVersion, expectedRevision }) {
    textLimits.checkAccount(map.user_id);
    // Checked again with what the restore recorded, before it is committed.
    return history.rollback(db, map.id, version, expectedVersion, expectedRevision, () => textLimits.checkAccount(map.user_id));
  }

  const compareVersion = (map, version) => history.compare(db, map.id, Number(version));

  function saveTour(map, { stops: input, expectedStops, reuseVersion }) {
    return immediateTransaction(db, () => {
      const saved = readMap(map.id).tour_stops;
      const stops = JSON.stringify(tours.validateStops(db, map.id, input));
      if (stops !== saved) {
        // Comparing tour content allows unrelated node edits while preventing a
        // second tab from silently replacing a newer tour. Identical retries are safe.
        if (!Array.isArray(expectedStops) || JSON.stringify(expectedStops) !== saved) {
          throw conflict('This tour changed in another tab. Reload the saved tour before editing it.');
        }
        history.beginRevision(db, map.id, 'Edited presentation tour');
        statements.saveTour.run(stops, new Date().toISOString(), map.id);
        finishRevision(map, { reuseVersion: reuseVersion === true });
      }
      return { map: readMap(map.id) };
    });
  }

  function updateMap(map, body) {
    const title = body.title !== undefined ? String(body.title).trim() || map.title : map.title;
    const description = body.description !== undefined ? String(body.description) : map.description;
    checkMapText(title, description);
    let lastEditedNodeId = map.last_edited_node_id;
    if (body.last_edited_node_id !== undefined) {
      const owned = statements.nodeLabel.get(String(body.last_edited_node_id), map.id);
      if (!owned) throw badRequest('last_edited_node_id must reference a node in this map.');
      lastEditedNodeId = owned.id;
    }
    statements.updateMap.run(title, description, lastEditedNodeId, new Date().toISOString(), map.id);
    return { map: readMap(map.id) };
  }

  // Deleting is idempotent: a retry after a lost success response finds no
  // project and reports the same outcome.
  function deleteMap(map) {
    if (map) statements.deleteMap.run(map.id);
    return { ok: true, cleanupPending: assetStore.drain() };
  }

  function createNode(map, body) {
    const nodeId = chosenId(body.id, 'node');
    const label = String(body.label !== undefined ? body.label : 'New Idea').trim() || 'New Idea';
    const description = String(body.description || '');
    checkIdeaText(label, description);
    const x = Number.isFinite(Number(body.x)) ? Number(body.x) : 200;
    const y = Number.isFinite(Number(body.y)) ? Number(body.y) : 0;
    const parentNodeId = body.parentNodeId ? String(body.parentNodeId) : null;
    const edgeId = chosenId(body.edgeId, 'edge');
    if ((body.restoreEdges !== undefined && !Array.isArray(body.restoreEdges)) ||
        (body.parentNodeId != null && (typeof body.parentNodeId !== 'string' || !body.parentNodeId)) ||
        (body.restoreNodes !== undefined && (!Array.isArray(body.restoreNodes) || body.restoreNodes.some((node) => !node?.id))) ||
        (body.sort_order !== undefined && !parentNodeId)) {
      throw badRequest('A parent must be a node id, sibling order requires a parent, and restoreEdges and restoreNodes must be arrays.');
    }
    const restoreEdges = Array.isArray(body.restoreEdges) ? body.restoreEdges : [];
    // Undoing the deletion of a whole branch brings its other ideas back with it.
    const restoreNodes = Array.isArray(body.restoreNodes) ? body.restoreNodes : [];
    if (restoreNodes.length > MAX_RESTORED_IDEAS || restoreEdges.length > MAX_RESTORED_EDGES) {
      throw badRequest(`One request can restore at most ${MAX_RESTORED_IDEAS} ideas and ${MAX_RESTORED_EDGES} connections.`);
    }
    const now = new Date().toISOString();

    // What later edits of each idea build on: the revision this create stored.
    const revisions = () => Object.fromEntries([nodeId, ...restoreNodes.map((node) => String(node.id))].flatMap((id) => {
      const revision = createdRevision(db, id, body.operationId) ?? statements.node.get(id, map.id)?.content_revision;
      return revision === undefined ? [] : [[id, revision]];
    }));
    const { edge, delta } = immediateTransaction(db, () => {
      const previous = statements.nodeById.get(nodeId);
      if (previous && (previous.map_id !== map.id || previous.is_root)) throw conflict('Node id is already in use.');
      if (createdRevision(db, nodeId, body.operationId) !== null) {
        return { edge: statements.parentEdge.get(map.id, nodeId) || null, delta: NO_EDGE_CHANGES };
      }
      const row = newIdeaRow(map.id, { ...body, id: nodeId, label, description, x, y }, now, previous);
      if (previous) {
        // An identical retry acknowledges the original insert without touching
        // newer positions, edges or history. Undo may still insert a deleted ID.
        const edge = statements.parentEdge.get(map.id, nodeId);
        const changed = IDEA_FIELDS.some(({ name, mutable, history }) => mutable && history && row[name] !== previous[name]);
        if (changed || (parentNodeId && (edge?.source_node_id !== parentNodeId || (body.edgeId && edge.id !== edgeId)))) {
          throw conflict('This idea already exists and has changed. Reload the project to see the saved version.');
        }
        return { edge: edge || null, delta: NO_EDGE_CHANGES };
      }
      const others = restoreNodes.length;
      history.beginRevision(db, map.id, `Saved “${historyLabel(label)}”${others ? ` and ${others} more` : ''}`);
      nodeWrites.insert(row);
      recordCreation(db, nodeId, body.operationId);
      for (const restored of restoreNodes) {
        const id = chosenId(restored.id, 'node');
        if (statements.nodeExists.get(id)) throw conflict('An idea of this branch already exists. Reload the project to see it.');
        const text = { label: String(restored.label || 'New Idea'), description: String(restored.description || '') };
        checkIdeaText(text.label, text.description);
        nodeWrites.insert(newIdeaRow(map.id, { ...restored, ...text, id, x: Number(restored.x) || 0, y: Number(restored.y) || 0 }, now));
        recordCreation(db, id, body.operationId);
      }
      let parentEdge = null;
      if (parentNodeId) {
        const existingEdge = statements.edge.get(edgeId, map.id);
        parentEdge = hierarchy.putEdge(db, map, {
          id: edgeId, source_node_id: parentNodeId, target_node_id: nodeId,
          kind: 'hierarchy', created_at: body.edgeCreatedAt,
          sort_order: existingEdge?.source_node_id === parentNodeId && existingEdge.target_node_id === nodeId
            ? existingEdge.sort_order : body.sort_order,
          afterSiblingId: body.afterSiblingId, beforeSiblingId: body.beforeSiblingId
        }, now);
      }
      for (const restored of restoreEdges) {
        if (!restored || !restored.id || !restored.source_node_id || !restored.target_node_id) {
          throw badRequest('Restored connections require an id, source and target.');
        }
      }
      // Rebuild each missing parent's children in sibling order. Creation times
      // may differ from their current order after previous reordering.
      hierarchy.putEdges(db, map, restoreEdges.slice().sort(compareSiblings), now);
      statements.markEdited.run(nodeId, now, map.id);
      const changes = edgeChanges(db, map.id);
      finishRevision(map, { reuseVersion: body.reuseVersion === true });
      return { edge: parentEdge, delta: changes };
    });
    return { node: publicIdea(statements.nodeById.get(nodeId)), edge, delta, map: readMap(map.id), revisions: revisions() };
  }

  // The reply to an edit this account already saved, whose first reply was lost.
  const replayReply = (existing, mutation) =>
    ({ node: publicIdea(existing), replayed: true, acknowledgedRevision: mutation.acknowledgedRevision });

  // Writes one content edit, inside the caller's transaction and revision.
  // Throws before writing when the edit is invalid.
  function applyNodeUpdate(map, existing, body, now) {
    const label = body.label !== undefined ? String(body.label) : existing.label;
    const description = body.description !== undefined ? String(body.description) : existing.description;
    checkIdeaText(label, description);
    const x = body.x !== undefined && Number.isFinite(Number(body.x)) ? Number(body.x) : existing.x;
    const y = body.y !== undefined && Number.isFinite(Number(body.y)) ? Number(body.y) : existing.y;
    const isStarred = body.is_starred !== undefined ? (body.is_starred ? 1 : 0) : existing.is_starred;
    const detailViewMode = body.detail_view_mode !== undefined
      ? validDetailViewMode(body.detail_view_mode, 'markdown')
      : existing.detail_view_mode || 'markdown';
    const fields = normalizeIdeaFields({ ...body, label, description, x, y, is_starred: isStarred,
      detail_view_mode: detailViewMode, created_at: existing.created_at, updated_at: now }, existing);
    const references = ideaReferences(map.id, body, existing);
    nodeWrites.update({ ...existing, ...fields, ...references });
  }

  // The conflict reply carries the saved idea, so the editor can offer to keep
  // either version.
  const withSavedIdea = (error, existing) => (error.code === 'NODE_REVISION_CONFLICT'
    ? Object.assign(error, { node: publicIdea(existing) }) : error);

  // sessionKey identifies the signed-in session, so typing from one tab joins
  // one history version without merging another session's edits into it.
  function updateNode(map, nodeId, body, { sessionKey }) {
    const existing = statements.node.get(nodeId, map.id);
    if (!existing) throw notFound('Node not found.');
    const now = new Date().toISOString();
    let replayed;
    try {
      replayed = immediateTransaction(db, () => {
        const mutation = checkMutation(db, existing, body);
        if (mutation.replayed) return { ...replayReply(existing, mutation), map: readMap(map.id) };
        if (body.editingGroup !== undefined && !isClientToken(body.editingGroup)) {
          throw badRequest('Invalid editing group.');
        }
        history.beginRevision(db, map.id, `Updated “${historyLabel(body.label !== undefined ? String(body.label) : existing.label)}”`);
        applyNodeUpdate(map, existing, body, now);
        if (body.markEdited !== false) statements.markEdited.run(existing.id, now, map.id);
        else statements.touchMap.run(now, map.id);
        finishRevision(map, { reuseVersion: body.reuseVersion === true,
          groupKey: body.editingGroup ? `${sessionKey}:${body.editingGroup}` : undefined });
        recordMutation(db, existing.id, mutation);
        return null;
      });
    } catch (error) {
      if (error.code === 'NODE_REVISION_CONFLICT') error.map = readMap(map.id);
      throw withSavedIdea(error, existing);
    }
    return replayed || { node: publicIdea(statements.nodeById.get(existing.id)), map: readMap(map.id) };
  }

  // Several ideas' content edits as one history version. Each is checked as
  // updateNode checks it, and one that cannot be saved (a conflict, an idea
  // deleted elsewhere) reports its own error without holding back the others.
  function updateNodes(map, { updates, reuseVersion }) {
    if (!Array.isArray(updates) || !updates.length || updates.length > MAX_BATCH_UPDATES
      || updates.some((item) => !item || typeof item.id !== 'string') || new Set(updates.map((item) => item.id)).size !== updates.length) {
      throw badRequest(`Send 1 to ${MAX_BATCH_UPDATES} updates, each for a different idea.`);
    }
    const now = new Date().toISOString();
    const results = immediateTransaction(db, () => {
      history.beginRevision(db, map.id, `Updated ${updates.length} ideas`);
      let lastEdited = null;
      const outcomes = updates.map(({ id, ...body }) => {
        const existing = statements.node.get(id, map.id);
        try {
          if (!existing) throw notFound('Node not found.');
          const mutation = checkMutation(db, existing, body);
          if (mutation.replayed) return replayReply(existing, mutation);
          applyNodeUpdate(map, existing, body, now);
          recordMutation(db, id, mutation);
          lastEdited = id;
          return { id };
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          withSavedIdea(error, existing);
          return { status: error.status, error: error.message, ...(error.code ? { code: error.code } : {}), ...(error.node ? { node: error.node } : {}) };
        }
      });
      if (lastEdited) statements.markEdited.run(lastEdited, now, map.id);
      finishRevision(map, { reuseVersion: reuseVersion === true });
      return outcomes;
    });
    return { results: results.map((result) => (result.id ? { node: publicIdea(statements.nodeById.get(result.id)) } : result)), map: readMap(map.id) };
  }

  // Layout only: positions are not content and record no history version. A move
  // kept from an earlier visit names where it started: an idea that has been
  // moved since then, on another device, stays where that put it.
  function savePositions(map, { nodes }) {
    const updates = Array.isArray(nodes) ? nodes : [];
    if (updates.some((item) => item && item.task !== undefined)) {
      throw badRequest('nodes-batch only saves positions. Save task content through the node create/update API.');
    }
    const now = new Date().toISOString();
    immediateTransaction(db, () => {
      for (const item of updates) {
        if (item?.from) {
          const node = statements.node.get(item.id, map.id);
          if (node && (node.x !== item.from.x || node.y !== item.from.y)) continue;
        }
        if (item && item.id && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))) {
          statements.savePosition.run(Number(item.x), Number(item.y), now, item.id, map.id);
        }
      }
      statements.touchMap.run(now, map.id);
    });
    return { ok: true, updated_at: now };
  }

  // Deletes one idea; ideas under it that are not deleted with it become
  // separate branches. insideIds names the ideas under it to delete as well, as
  // the client showed them, so one that another device just moved out of the
  // branch, or added to it, is never deleted unseen.
  function deleteNode(map, nodeId, { insideIds, reuseVersion } = {}) {
    if (insideIds !== undefined && (!Array.isArray(insideIds) || insideIds.some((id) => typeof id !== 'string'))) {
      throw badRequest('insideIds must be an array of idea ids.');
    }
    const doomed = new Set([nodeId, ...(insideIds || [])]);
    const found = [...doomed].map((id) => statements.nodeLabel.get(id, map.id)).filter(Boolean);
    // The route already established that the project exists and is owned.
    if (!found.length) return { ok: true, delta: NO_EDGE_CHANGES, map: readMap(map.id) };
    if (found.some((node) => node.is_root) || doomed.has(map.root_node_id)) throw badRequest('The root starting node cannot be deleted.');
    const now = new Date().toISOString();
    const delta = immediateTransaction(db, () => {
      const present = [...doomed].filter((id) => statements.nodeLabel.get(id, map.id));
      const affectedParents = present.flatMap((id) => statements.parentsOf.all(map.id, id).map((edge) => edge.source_node_id));
      const others = present.length - 1;
      const branches = present.filter((id) => !statements.parentsOf.all(map.id, id).some((edge) => doomed.has(edge.source_node_id))).length;
      history.beginRevision(db, map.id, `Deleted “${historyLabel(found[0].label)}”${others > 0 ? ` and ${others} ${branches > 1 ? 'more' : 'inside it'}` : ''}`);
      for (const id of present) statements.deleteNodeEdges.run(id, id, map.id);
      for (const id of present) statements.deleteNode.run(id, map.id);
      hierarchy.compact(db, map.id, affectedParents);
      let lastEdited = map.last_edited_node_id;
      if (doomed.has(lastEdited)) lastEdited = statements.latestNode.get(map.id)?.id ?? map.root_node_id;
      statements.markEdited.run(lastEdited, now, map.id);
      const changes = edgeChanges(db, map.id);
      finishDeletion(map, { reuseVersion: reuseVersion === true });
      return changes;
    });
    return { ok: true, delta, map: readMap(map.id) };
  }

  // Applies a complete sibling order for one parent. The caller proves it read
  // the current order with the parent's order token (or the legacy map version).
  function reorderSiblings(map, { parentNodeId, edgeIds, expectedVersion, parentExpectedVersion, reuseVersion }) {
    if (typeof parentNodeId !== 'string' || !Array.isArray(edgeIds) || edgeIds.some((id) => typeof id !== 'string') ||
        new Set(edgeIds).size !== edgeIds.length || (parentExpectedVersion === undefined
        ? !Number.isSafeInteger(expectedVersion) || expectedVersion < 1
        : typeof parentExpectedVersion !== 'string' || !/^[a-f0-9]{64}$/.test(parentExpectedVersion))) {
      throw badRequest('A parent, unique ordered edge ids and expectedVersion are required.');
    }
    const delta = immediateTransaction(db, () => {
      const current = readMap(map.id);
      const order = parentOrder(db, map.id, parentNodeId);
      if (parentExpectedVersion === undefined ? current.version !== expectedVersion : parentExpectedVersion !== order.token) {
        throw conflict('The branch changed. Reload its order before saving.');
      }
      if (!statements.nodeLabel.get(parentNodeId, map.id)) throw badRequest('The parent must belong to this map.');
      const siblings = order.edges;
      const ids = new Set(siblings.map((edge) => edge.id));
      if (edgeIds.length !== ids.size || edgeIds.some((id) => !ids.has(id))) {
        throw badRequest('Order must include exactly the hierarchy children of this parent.');
      }
      history.beginRevision(db, map.id, 'Reordered siblings');
      edgeIds.forEach((id, index) => statements.setSiblingOrder.run(index, id, map.id));
      if (edgeIds.some((id, index) => id !== siblings[index].id)) statements.touchMap.run(new Date().toISOString(), map.id);
      const changes = edgeChanges(db, map.id);
      finishRevision(map, { reuseVersion: reuseVersion === true });
      return changes;
    });
    return { map: readMap(map.id), delta };
  }

  // Creates a connection or changes one (its label, kind or parent). Omitted
  // kinds remain compatible with old clients: an existing edge keeps its kind,
  // and a new free-form connection is a cross-link.
  function saveEdge(map, body) {
    const sourceId = String(body.source_node_id || '');
    const targetId = String(body.target_node_id || '');
    if (!sourceId || !targetId) throw badRequest('Valid source and target nodes are required.');
    const source = statements.nodeLabel.get(sourceId, map.id);
    const target = statements.nodeLabel.get(targetId, map.id);
    if (!source || !target) throw notFound('Source or target node not found in this map.');
    const edgeId = chosenId(body.id, 'edge');
    const now = new Date().toISOString();

    const result = immediateTransaction(db, () => {
      const existing = statements.edgeById.get(edgeId);
      const kind = body.kind === undefined ? (body.replaceExistingParent ? 'hierarchy' : existing?.kind || 'cross_link') : body.kind;
      if (body.label !== undefined) relationshipLabel(body.label, kind);
      if (body.replaceExistingParent !== undefined && typeof body.replaceExistingParent !== 'boolean') {
        throw badRequest('replaceExistingParent must be a boolean.');
      }
      // Connecting two ideas that are already connected returns that connection.
      if (!body.id && body.sort_order === undefined && !body.replaceExistingParent) {
        const duplicate = readEdges(db, map.id).find((edge) =>
          (body.kind === undefined || edge.kind === kind) &&
          ((edge.source_node_id === sourceId && edge.target_node_id === targetId) ||
            (body.kind === undefined && edge.source_node_id === targetId && edge.target_node_id === sourceId)));
        if (duplicate) return { created: false, edge: duplicate, delta: NO_EDGE_CHANGES, map };
      }
      history.beginRevision(db, map.id, existing && body.label !== undefined
        ? `Updated relationship “${historyLabel(source.label)}” → “${historyLabel(target.label)}”`
        : `Connected “${historyLabel(source.label)}” → “${historyLabel(target.label)}”`);
      hierarchy.putEdge(db, map, { ...body, id: edgeId, source_node_id: sourceId, target_node_id: targetId }, now);
      statements.touchMap.run(now, map.id);
      const delta = edgeChanges(db, map.id);
      finishRevision(map, { reuseVersion: body.reuseVersion === true });
      return { created: true, delta };
    });
    if (!result.created) return result;
    return { created: true, edge: statements.edgeById.get(edgeId), delta: result.delta, map: readMap(map.id) };
  }

  // Moves several branches as one history version.
  function moveBranches(map, { moves, reuseVersion }) {
    const delta = immediateTransaction(db, () => {
      const count = Array.isArray(moves) ? moves.length : 0;
      const parentIds = new Set((count ? moves : []).map((move) => move?.source_node_id));
      const [parentId] = parentIds;
      const parent = parentIds.size === 1 && typeof parentId === 'string' ? statements.nodeLabel.get(parentId, map.id) : null;
      history.beginRevision(db, map.id, `Moved ${count} ${count === 1 ? 'idea' : 'ideas'}${parent ? ` into “${historyLabel(parent.label)}”` : ''}`);
      hierarchy.putBranches(db, map, moves, new Date().toISOString());
      const changes = edgeChanges(db, map.id);
      if (changes.changedEdges.length || changes.deletedEdgeIds.length) statements.touchMap.run(new Date().toISOString(), map.id);
      finishRevision(map, { reuseVersion: reuseVersion === true });
      return changes;
    });
    return { map: readMap(map.id), delta };
  }

  function deleteEdge(map, edgeId, { reuseVersion } = {}) {
    const delta = immediateTransaction(db, () => {
      const edge = statements.edgeWithLabels.get(edgeId, map.id);
      history.beginRevision(db, map.id, edge
        ? `Disconnected “${historyLabel(edge.source)}” → “${historyLabel(edge.target)}”`
        : 'Connection deleted');
      statements.deleteEdge.run(edgeId, map.id);
      hierarchy.compact(db, map.id, edge ? [edge.source_node_id] : []);
      statements.touchMap.run(new Date().toISOString(), map.id);
      const changes = edgeChanges(db, map.id);
      finishDeletion(map, { reuseVersion: reuseVersion === true });
      return changes;
    });
    return { ok: true, delta, map: readMap(map.id) };
  }

  // Applies many edits as one: all of them or none, in one history version.
  // Connections in putEdges carry their final place among their siblings, so
  // the order they are listed in does not matter. A retry with the same
  // changesetId acknowledges what the first attempt stored.
  function applyChanges(map, body) {
    const list = (name, max) => {
      const value = body[name] ?? [];
      if (!Array.isArray(value)) throw badRequest(`${name} must be an array.`);
      if (value.length > max) throw badRequest(`One set of changes can hold at most ${max} entries in ${name}.`);
      return value;
    };
    const records = (name, max) => {
      const value = list(name, max);
      if (value.some((item) => !isRecordId(item?.id)) || new Set(value.map((item) => item.id)).size !== value.length) {
        throw badRequest(`Every entry in ${name} needs an id of its own.`);
      }
      return value;
    };
    const ids = (name, max) => {
      const value = list(name, max);
      if (value.some((id) => typeof id !== 'string')) throw badRequest(`${name} must be an array of ids.`);
      return [...new Set(value)];
    };
    const updates = records('updateNodes', MAX_CHANGED_IDEAS);
    const creates = records('createNodes', MAX_CHANGED_IDEAS);
    const doomed = ids('deleteNodeIds', MAX_CHANGED_IDEAS);
    const puts = records('putEdges', MAX_CHANGED_EDGES);
    const cuts = ids('deleteEdgeIds', MAX_CHANGED_EDGES);
    const { changesetId, summary, reuseVersion } = body;
    if (!isClientToken(changesetId)) throw badRequest('A valid changesetId is required.');
    if (summary !== undefined && typeof summary !== 'string') throw badRequest('summary must be text.');
    if (doomed.includes(map.root_node_id)) throw badRequest('The root starting node cannot be deleted.');
    const written = [...creates, ...updates].map(({ id }) => id);
    const receipt = { id: changesetId, hash: 'changes' };
    const now = new Date().toISOString();

    const delta = immediateTransaction(db, () => {
      if (written.some((id) => createdRevision(db, id, changesetId) !== null)) {
        return { changedEdges: readEdges(db, map.id), deletedEdgeIds: cuts };
      }
      history.beginRevision(db, map.id, historyLabel(summary || 'Changed several ideas'));
      for (const { id, patch, expectedRevision } of updates) {
        const existing = statements.node.get(id, map.id);
        if (!existing) throw conflict('An idea in these changes was deleted.');
        if (!patch || typeof patch !== 'object' || Object.keys(patch).some((field) => !IDEA_CHANGE_FIELDS.includes(field))) {
          throw badRequest(`An idea's changes can include ${IDEA_CHANGE_FIELDS.join(', ')}.`);
        }
        if (expectedRevision !== existing.content_revision) throw conflict(`“${historyLabel(existing.label)}” changed in another tab.`);
        const label = String(patch.label ?? existing.label);
        const description = String(patch.description ?? existing.description);
        if (!label.trim()) throw badRequest('An idea needs a name.');
        checkIdeaText(label, description);
        const fields = normalizeIdeaFields({ ...patch, label, description, created_at: existing.created_at, updated_at: now }, existing);
        nodeWrites.update({ ...existing, ...fields, ...ideaReferences(map.id, patch, existing) });
      }
      for (const input of creates) {
        if (statements.nodeExists.get(input.id)) throw conflict('An idea in these changes already exists.');
        const label = String(input.label ?? '').trim();
        const description = String(input.description ?? '');
        if (!label) throw badRequest('An idea needs a name.');
        checkIdeaText(label, description);
        nodeWrites.insert(newIdeaRow(map.id, { ...input, label, description, x: Number(input.x) || 0, y: Number(input.y) || 0 }, now));
      }
      const parents = new Set();
      const cut = (id) => {
        const edge = statements.edge.get(id, map.id);
        if (!edge) return null;
        statements.deleteEdge.run(id, map.id);
        parents.add(edge.source_node_id);
        return edge;
      };
      cuts.forEach(cut);
      // Take every moved branch and deleted idea out before putting any branch
      // back. The rest is part of the final hierarchy, so no order of insertion
      // can form a cycle, and each one finds the siblings before it in place.
      const placed = puts.map((edge) => {
        const old = edge.kind === 'hierarchy' ? cut(edge.id) : null;
        return old ? { ...edge, created_at: old.created_at } : edge;
      });
      const present = doomed.filter((id) => statements.nodeLabel.get(id, map.id));
      for (const id of present) for (const edge of statements.parentsOf.all(map.id, id)) parents.add(edge.source_node_id);
      for (const id of present) statements.deleteNodeEdges.run(id, id, map.id);
      for (const id of present) statements.deleteNode.run(id, map.id);
      hierarchy.compact(db, map.id, [...parents]);
      hierarchy.putEdges(db, map, placed.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), now);
      let lastEdited = written[0] ?? map.last_edited_node_id;
      if (doomed.includes(lastEdited)) lastEdited = statements.latestNode.get(map.id)?.id ?? map.root_node_id;
      statements.markEdited.run(lastEdited, now, map.id);
      for (const id of written) recordMutation(db, id, receipt);
      const changes = edgeChanges(db, map.id);
      const options = { reuseVersion: reuseVersion === true };
      // Undoing additions must work for an account that is over its limits, and
      // may put connections back.
      if (written.length) finishRevision(map, options);
      else if (puts.length) textLimits.checkConnections(map, history.finishRevision(db, map.id, options));
      else finishDeletion(map, options);
      return changes;
    });
    return { map: readMap(map.id), nodes: written.map((id) => statements.node.get(id, map.id)).filter(Boolean).map(publicIdea), ...delta };
  }

  return {
    applyChanges, listMaps, workspaceJson, createMap, openMap, listVersions, compareVersion, restoreVersion, saveTour, updateMap, deleteMap,
    createNode, updateNode, updateNodes, savePositions, deleteNode, reorderSiblings, saveEdge, moveBranches, deleteEdge,
    readEdges: (mapId) => readEdges(db, mapId)
  };
}

module.exports = { createGraphService, MAX_TITLE_LENGTH, MAX_MAP_DESCRIPTION_LENGTH };
