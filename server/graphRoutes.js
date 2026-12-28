const express = require('express');
const { createGraphService } = require('./graphService');
const { isLarge, sendWholeProject } = require('./projectReply');
const { handleErrors, sendError } = require('./routeErrors');
const { accountNoteBytes } = require('./textLimits');
const { httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

// The full listing repeats every idea and is built whole in memory.
const MAX_LISTING_BYTES = 16 * 1024 * 1024;

// Structural writes reply with every connection in the project, unless the
// client asks for only the connections the write changed.
const wantsDelta = (req) => req.query.response === 'delta' || req.headers['x-turbo-response'] === 'delta';

module.exports = function graphRoutes({ db, store, copies, authenticate, getOwnedMap, hashSessionToken, textLimits }) {
  const graph = createGraphService({ db, assetStore: store, copies, textLimits });
  const router = express.Router();
  const edgeReply = (req, mapId, delta) => wantsDelta(req) ? delta : { edges: graph.readEdges(mapId) };

  // Notes were separate records before every idea became a note. A tab opened
  // before that learns why its saves stop, rather than taking a 404 for a note
  // deleted elsewhere; its unsaved text stays in the browser and is saved to
  // the idea that replaced the note once the tab reloads.
  router.all([/^\/api\/(notes|note-folders)(\/.*)?$/, /^\/api\/maps\/[^/]+\/(notes|note-folders)(\/.*)?$/], (req, res) => res.status(410).json({
    error: `Notes are now the ideas of the mind map. Reload ${brand.name} to keep saving; your unsaved text is kept.` }));

  router.use('/api/maps', authenticate);
  const deletingWholeMap = (req) => req.method === 'DELETE' && /^\/api\/maps\/[^/]+\/?$/.test(req.path);
  router.param('mapId', (req, res, next, id) => {
    req.ownedMap = getOwnedMap(id, req.user.id);
    // Delete is idempotent: a retry after a lost success response must not turn
    // a committed deletion into a 404 that the client reports as a failure.
    if (!req.ownedMap && !deletingWholeMap(req)) return res.status(404).json({ error: 'Mind map not found.' });
    next();
  });

  // --- Projects ---

  // Without ?view=metadata this is the legacy listing of every graph the
  // account owns; the app reads summaries and loads graphs one at a time.
  router.get('/api/maps', handleErrors(undefined, (req, res) => {
    if (req.query.view === 'metadata') return res.json({ maps: graph.listMaps(req.user.id) });
    if (accountNoteBytes(db, req.user.id) > MAX_LISTING_BYTES) {
      throw httpError(413, 'Your projects are too large to list with their ideas in one reply. List them with ?view=metadata, then open them one at a time.');
    }
    res.type('application/json').send(graph.workspaceJson(req.user.id));
  }));

  router.post('/api/maps', handleErrors('Failed to create mind map.', async (req, res) => {
    const { created, graph: project, missingFiles } = await graph.createMap(req.user.id, req.body);
    res.status(created ? 201 : 200).json(missingFiles?.length ? { ...project, missingFiles } : project);
  }));

  router.get('/api/maps/:mapId', handleErrors(undefined, (req, res) => {
    if (isLarge(db, req.ownedMap.id)) return sendWholeProject(req, res, db, req.ownedMap.id).catch((error) => sendError(req, res, error));
    res.json(graph.openMap(req.ownedMap));
  }));

  router.get('/api/maps/:mapId/versions', handleErrors(undefined, (req, res) => {
    res.json(graph.listVersions(req.ownedMap, req.query));
  }));

  router.get('/api/maps/:mapId/versions/:version/changes', handleErrors('Failed to compare this version.', (req, res) => {
    res.json(graph.compareVersion(req.ownedMap, req.params.version));
  }));

  router.post('/api/maps/:mapId/rollback', handleErrors('Failed to restore version.', (req, res) => {
    const map = graph.restoreVersion(req.ownedMap, req.body);
    if (isLarge(db, req.ownedMap.id)) return sendWholeProject(req, res, db, req.ownedMap.id).catch((error) => sendError(req, res, error));
    res.json(graph.openMap(map));
  }));

  router.put('/api/maps/:mapId/tour', handleErrors('Could not save the tour. Retry saving.', (req, res) => {
    res.json(graph.saveTour(req.ownedMap, req.body));
  }));

  router.put('/api/maps/:mapId', handleErrors(undefined, (req, res) => {
    res.json(graph.updateMap(req.ownedMap, req.body));
  }));

  router.delete('/api/maps/:mapId', handleErrors({ status: 503, message: 'Could not delete the project. Check database availability and retry.' },
    (req, res) => res.json(graph.deleteMap(req.ownedMap))));

  // Many edits as one: a single transaction and a single history version.
  router.post('/api/maps/:mapId/changes', handleErrors('Failed to apply the changes.', (req, res) => {
    res.json(graph.applyChanges(req.ownedMap, req.body || {}));
  }));

  // --- Ideas ---

  router.post('/api/maps/:mapId/nodes', handleErrors('Failed to create node.', (req, res) => {
    const { node, edge, delta, map, revisions } = graph.createNode(req.ownedMap, req.body);
    res.status(201).json({ node, edge, ...edgeReply(req, map.id, delta), map, revisions });
  }));

  router.put('/api/maps/:mapId/nodes/:nodeId', handleErrors('Failed to update node.', (req, res) => {
    res.json(graph.updateNode(req.ownedMap, req.params.nodeId, req.body, { sessionKey: hashSessionToken(req.token) }));
  }));

  router.put('/api/maps/:mapId/nodes-content', handleErrors('Failed to update ideas.', (req, res) => {
    res.json(graph.updateNodes(req.ownedMap, req.body));
  }));

  router.put('/api/maps/:mapId/nodes-batch', handleErrors('Failed to batch update nodes.', (req, res) => {
    res.json(graph.savePositions(req.ownedMap, req.body));
  }));

  router.delete('/api/maps/:mapId/nodes/:nodeId', handleErrors('Failed to delete node.', (req, res) => {
    const { ok, delta, map } = graph.deleteNode(req.ownedMap, req.params.nodeId, req.body);
    res.json({ ok, ...edgeReply(req, map.id, delta), map });
  }));

  // --- Connections ---

  router.put('/api/maps/:mapId/sibling-order', handleErrors('Failed to save sibling order.', (req, res) => {
    const { map, delta } = graph.reorderSiblings(req.ownedMap, req.body);
    res.json({ map, ...edgeReply(req, map.id, delta) });
  }));

  router.put('/api/maps/:mapId/branch-moves', handleErrors('Failed to move ideas.', (req, res) => {
    const { map, delta } = graph.moveBranches(req.ownedMap, req.body);
    res.json({ map, ...edgeReply(req, map.id, delta) });
  }));

  router.post('/api/maps/:mapId/edges', handleErrors('Failed to create edge.', (req, res) => {
    const { created, edge, delta, map } = graph.saveEdge(req.ownedMap, req.body);
    res.status(created ? 201 : 200).json({ edge, ...edgeReply(req, map.id, delta), map });
  }));

  router.delete('/api/maps/:mapId/edges/:edgeId', handleErrors('Failed to delete connection.', (req, res) => {
    const { ok, delta, map } = graph.deleteEdge(req.ownedMap, req.params.edgeId, req.body);
    res.json({ ok, ...edgeReply(req, map.id, delta), map });
  }));

  return router;
};
