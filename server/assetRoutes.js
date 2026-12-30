const express = require('express');
const fs = require('node:fs');
const { contentHash, filename } = require('./assets');
const { ASSET_ID, filePath, openAssetFile, readAssetFile } = require('./assetFiles');
const { thumbnail } = require('./thumbnails');
const { sendError } = require('./routeErrors');
const { isClientToken } = require('./ids');
const { badRequest, conflict, httpError, notFound } = require('../shared/errors.mjs');

module.exports = function assetRoutes({ db, store, copies, authenticate, getOwnedMap, publicBasePath }) {
  const router = express.Router();
  router.use('/api/maps/:mapId/assets', authenticate, (req, res, next) => {
    const map = getOwnedMap(req.params.mapId, req.user.id);
    if (!map) return res.status(404).json({ error: 'Mind map not found.' });
    req.assetMap = map;
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  const metadata = (asset) => {
    const publicAsset = { ...asset };
    delete publicAsset.content_hash;
    return { ...publicAsset,
      download_url: `${publicBasePath}api/maps/${encodeURIComponent(asset.map_id)}/assets/${asset.id}` };
  };
  const root = '/api/maps/:mapId/assets';
  const ownedTemplate = db.prepare('SELECT 1 FROM templates WHERE id = ? AND user_id = ?');
  router.get(root, (req, res) => {
    res.json({ assets: db.prepare('SELECT * FROM assets WHERE map_id = ? ORDER BY created_at, id').all(req.assetMap.id).map(metadata),
      limits: { maxBytes: store.config.maxBytes, maxPerMap: store.config.maxPerMap,
        maxPerNode: store.config.maxPerNode, allowedTypes: store.config.allowedTypes, graceSeconds: store.config.graceMs / 1000 } });
  });
  router.post(root, (req, res, next) => {
    try {
      req.uploadName = filename(decodeURIComponent(req.headers['x-file-name'] || ''));
      if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') {
        return res.status(415).json({ error: 'Send uncompressed file bytes without Content-Encoding.' });
      }
      req.allowBodyTime?.('upload');
      next();
    } catch (error) { next(Object.assign(error, { status: 400 })); }
  }, express.raw({ type: () => true, limit: store.config.maxBytes, inflate: false }), (req, res) => {
    const uploadId = req.headers['x-upload-id'];
    if (uploadId !== undefined && !isClientToken(uploadId)) {
      return res.status(400).json({ error: 'Invalid upload identifier.' });
    }
    const existing = uploadId && db.prepare(`SELECT a.*, r.content_hash FROM assets a JOIN asset_upload_receipts r ON r.asset_id = a.id
      WHERE r.map_id = ? AND r.upload_id = ?`).get(req.assetMap.id, uploadId);
    if (existing) {
      const hash = contentHash(req.body);
      if (existing.name !== req.uploadName || existing.size !== req.body.length) {
        return res.status(409).json({ error: 'This upload identifier was already used for another file.' });
      }
      if (!existing.content_hash) {
        // Older receipts only recorded metadata. The immutable upload is the
        // source of truth, even when the first retry sends different bytes.
        try { existing.content_hash = contentHash(readAssetFile(store.config.directory, existing)); }
        catch { throw httpError(503, 'The original upload could not be verified. Check upload storage and retry.'); }
        db.prepare('UPDATE asset_upload_receipts SET content_hash = ? WHERE map_id = ? AND upload_id = ?')
          .run(existing.content_hash, req.assetMap.id, uploadId);
      }
      if (existing.content_hash !== hash) {
        return res.status(409).json({ error: 'This upload identifier was already used for another file.' });
      }
      return res.json({ asset: metadata(existing) });
    }
    const asset = store.upload(req.assetMap.id, req.uploadName, req.body, uploadId);
    res.status(201).json({ asset: metadata(asset) });
  });
  // Copies files here from another project or a template of this account, for
  // ideas added to this one. Safe to repeat: a file that was already copied keeps its new id.
  router.post(`${root}/copy`, express.json({ limit: '1mb' }), async (req, res) => {
    const { sourceMapId, templateId, assetIds } = req.body || {};
    if (typeof (templateId ?? sourceMapId) !== 'string' || !Array.isArray(assetIds) || !assetIds.length
      || assetIds.some((id) => typeof id !== 'string' || !ASSET_ID.test(id)) || new Set(assetIds).size !== assetIds.length) {
      throw badRequest('Name the project or template to copy from and the ids of its files, each once.');
    }
    if (assetIds.length > store.config.maxPerMap) throw conflict(`A project can hold at most ${store.config.maxPerMap} files.`);
    if (templateId !== undefined) {
      if (!ownedTemplate.get(templateId, req.user.id)) throw notFound('This template no longer exists.');
      return res.json(await copies.copy({ templateId }, req.assetMap.id, assetIds));
    }
    if (!getOwnedMap(sourceMapId, req.user.id)) {
      throw Object.assign(notFound('The project these files are in was not found.'), { code: 'SOURCE_NOT_FOUND' });
    }
    res.json(await copies.copy({ mapId: sourceMapId }, req.assetMap.id, assetIds));
  });
  router.post(`${root}/reclaim`, (req, res) => res.json(store.reclaim(req.assetMap.id)));
  router.use(`${root}/:assetId`, (req, res, next) => {
    filePath(store.config.directory, req.params.assetId); // Validate before any file operation.
    req.asset = db.prepare('SELECT * FROM assets WHERE id = ? AND map_id = ?').get(req.params.assetId, req.assetMap.id);
    if (!req.asset) return res.status(404).json({ error: 'File not found.' });
    next();
  });
  router.get(`${root}/:assetId/thumbnail`, async (req, res) => {
    const bytes = await thumbnail(store.config.directory, req.asset);
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.type('image/webp').send(bytes);
  });
  router.get(`${root}/:assetId`, (req, res, next) => {
    let fd;
    try {
      fd = openAssetFile(store.config.directory, req.asset);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(req.asset.name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`);
      res.setHeader('Content-Length', req.asset.size);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (req.method === 'HEAD') { fs.closeSync(fd); return res.end(); }
      const stream = fs.createReadStream(null, { fd });
      fd = undefined;
      stream.on('error', (error) => { if (res.headersSent) res.destroy(error); else next(error); });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (error) {
      if (fd !== undefined) fs.closeSync(fd);
      for (const header of ['Content-Length', 'Content-Disposition']) res.removeHeader(header);
      next(error);
    }
  });
  router.delete(`${root}/:assetId`, (req, res) => res.json({ ok: true, cleanupPending: store.remove(req.asset) }));
  router.use((error, req, res, next) => {
    if (!req.assetMap || res.headersSent) return next(error);
    const tooLarge = error.type === 'entity.too.large' && httpError(413, `File is too large. Maximum upload size is ${store.config.maxBytes} bytes.`);
    sendError(req, res, tooLarge || error, { status: 503,
      message: 'File storage is unavailable. Retry, or ask the administrator to check the database and upload volume.' });
  });
  return router;
};
