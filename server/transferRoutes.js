const express = require('express');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { EXPORT_FORMATS, importProject, exportProject, exportBytes } = require('./projectTransfer');
const { databaseFile } = require('./backupLock');
const { isLarge, sendWholeProject } = require('./projectReply');
const { readPublishedGraph } = require('./projects');
const files = require('./transferFiles');
const { admitTransfer, runTransfer } = require('./transferJobs');
const { render, headerValue } = require('./transferNotices');
const { sendError } = require('./routeErrors');
const { badRequest, httpError } = require('../shared/errors.mjs');
const { OPML_IMPORT_LIMIT, OPML_IMPORT_MAX_BYTES } = require('../shared/opml.mjs');
const { isClientToken } = require('./ids');
const { accountStorageBytes } = require('./assets');
const textLimits = require('./textLimits');

const tooLarge = () => httpError(413, `OPML files must be at most ${OPML_IMPORT_LIMIT}, including attachments.`);

// Project import (OPML) and export (OPML, Markdown or a zip of notes). Both run in a worker
// thread when the database is a file, so other requests keep being served, and
// go through temporary files, so a stalled connection occupies no worker.
module.exports = function transferRoutes({ db, store, authenticate, getOwnedMap, onImported = () => {}, uploadIdleMs = 60_000 }) {
  const router = express.Router();
  const { directory } = store.config;
  const database = databaseFile(db);
  files.removeAbandoned(directory);

  // What an import may hold, so a client that converts a file from another app
  // can leave out, and name, the attachments this server would refuse.
  router.get('/api/import-limits', authenticate, (req, res) => {
    const { maxBytes, maxPerMap, maxPerNode, maxPerAccount, allowedTypes } = store.config;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ maxBytes, maxPerMap, maxPerNode, allowedTypes,
      storageBytes: Math.max(0, maxPerAccount - accountStorageBytes(db, req.user.id)),
      projectTextBytes: textLimits.configuration().maxPerProject });
  });

  router.post('/api/maps/import', authenticate, admitTransfer, async (req, res) => {
    const importId = req.headers['x-import-id'];
    if (!isClientToken(importId)) throw badRequest('Provide a valid X-Import-Id to safely retry this import.');
    if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') throw httpError(415, 'Send the OPML file uncompressed.');
    res.setHeader('Cache-Control', 'no-store');
    files.removeAbandoned(directory);
    // The upload, its embedded files decoded, and those files stored.
    const declared = Number(req.headers['content-length']) || 0;
    if (declared > OPML_IMPORT_MAX_BYTES) throw tooLarge();
    req.allowBodyTime?.('upload');
    files.assertSpace(directory, declared * 2.5);
    const file = files.temporaryFile(directory);
    let imported;
    try {
      const contentHash = await files.receive(req, file, { limit: OPML_IMPORT_MAX_BYTES, tooLarge, idleMs: uploadIdleMs });
      imported = database
        ? await runTransfer({ type: 'import', database, userId: req.user.id, importId, token: randomUUID(), file, contentHash, config: store.config }, req)
        : importProject(db, store, req.user.id, fs.readFileSync(file), importId);
    } finally { files.remove(file); }
    onImported(req.user.id);
    if (res.destroyed) return;
    const notices = render(imported.notices);
    res.status(201);
    if (isLarge(db, imported.mapId)) await sendWholeProject(req, res, db, imported.mapId, { notices });
    else res.json({ ...readPublishedGraph(db, imported.mapId), notices });
  });

  router.get('/api/maps/:mapId/export', authenticate, (req, res, next) => {
    const map = getOwnedMap(req.params.mapId, req.user.id);
    if (!map) return res.status(404).json({ error: 'Mind map not found.' });
    req.transferMap = map;
    next();
  }, admitTransfer, async (req, res) => {
    const map = req.transferMap;
    const format = req.query.format === undefined ? 'opml' : req.query.format;
    if (typeof format !== 'string' || !Object.hasOwn(EXPORT_FORMATS, format)) {
      return res.status(400).json({ error: 'Choose a supported export format.' });
    }
    files.removeAbandoned(directory);
    files.assertSpace(directory, exportBytes(db, map.id, format));
    const target = files.temporaryFile(directory);
    let notices, fd;
    try {
      notices = database ? await runTransfer({ type: 'export', database, config: store.config, mapId: map.id, userId: req.user.id, format, target }, req)
        : exportProject(db, store, map.id, format, target);
      // An open file stays readable after its name is removed.
      fd = fs.openSync(target, 'r');
    } finally { files.remove(target); }
    const document = fs.createReadStream(null, { fd });
    if (res.destroyed) return void document.destroy();
    const { extension, type } = EXPORT_FORMATS[format];
    const name = `${Array.from(map.title.replace(/[\x00-\x1f\x7f/\\<>:"|?*]/g, '_')).slice(0, 120).join('').toWellFormed() || 'project'}.${extension}`;
    res.setHeader('Cache-Control', 'no-store');
    if (notices.length) res.setHeader('X-Turbo-Notices', headerValue(notices));
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', fs.fstatSync(fd).size);
    res.setHeader('Content-Disposition', `attachment; filename="project.${extension}"; filename*=UTF-8''${encodeURIComponent(name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`);
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
    // A client that leaves mid-download is not a failure to report.
    await pipeline(document, res).catch((error) => { if (!res.destroyed) throw error; });
  });

  router.use((error, req, res, next) => {
    // Only an upload that stopped arriving is never read to its end.
    if (error.status === 408) res.setHeader('Connection', 'close');
    if (!req.releaseTransfer) return next(error);
    sendError(req, res, error, { status: 503,
      message: 'Project transfer failed. Check that the database and attachment storage are available, then retry.' });
  });
  return router;
};
