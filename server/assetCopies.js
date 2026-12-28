// Copies uploads from one of an account's projects to another, for ideas pasted
// there, and between projects and templates. An upload never changes, so each file is copied to a project once: a
// receipt names the original, and repeating a request, or pasting the same ideas
// again, finds the copy that is already there.
const fs = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { generatedId } = require('./assets');
const { filePath, openAssetFile } = require('./assetFiles');
const { syncDirectory } = require('./durableFiles');
const { createLimiter } = require('./limiter');
const { immediateTransaction } = require('./transaction');
const { httpError, notFound } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

// Upload ids cannot contain a colon, so these receipts never match an upload's.
const receiptId = (assetId) => `copy:${assetId}`;

function createAssetCopies({ db, store, io = fs }) {
  const { directory } = store.config;
  const findAsset = db.prepare('SELECT * FROM assets WHERE id = ? AND map_id = ?');
  const findTemplateAsset = db.prepare('SELECT * FROM template_assets WHERE id = ? AND template_id = ?');
  const findCopy = db.prepare(`SELECT a.id FROM assets a JOIN asset_upload_receipts r ON r.asset_id = a.id
    WHERE r.map_id = ? AND r.upload_id = ?`);
  const findMap = db.prepare('SELECT 1 FROM maps WHERE id = ?');
  const insertAsset = db.prepare('INSERT INTO assets(id, map_id, name, media_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insertReceipt = db.prepare('INSERT INTO asset_upload_receipts (map_id, upload_id, asset_id) VALUES (?, ?, ?)');
  const renew = db.prepare('UPDATE assets SET created_at = ? WHERE id = ?');
  // Files are written before the quota is final, so few requests may do it at once.
  const slots = createLimiter(2, { maxWaiting: 16, onFull: () => httpError(503, `${brand.name} is copying other files. Try again in a moment.`) });

  // Opens the original, or returns null when its file is gone or damaged.
  function openOriginal(asset) {
    try { return openAssetFile(directory, asset, io); } catch (_) { return null; }
  }

  // Copies the files of these uploads, then calls commit(copies, missing) for the
  // transaction that records them. copies are { original, id }; missing are the
  // originals whose file is gone. A copy that commit marks `unused`, or every
  // copy when it throws, is removed again. Files are copied before the
  // transaction, so a large one blocks nobody; one without its row is removed
  // here or, after a crash, by maintenance.
  async function copyFiles(originals, commit) {
    const written = [];
    const missing = [];
    const remove = ({ id }) => { try { io.unlinkSync(filePath(directory, id)); } catch (_) { /* Maintenance retries. */ } };
    try {
      for (const original of originals) {
        const fd = openOriginal(original);
        if (fd === null) { missing.push(original); continue; }
        const id = generatedId();
        written.push({ original, id });
        await pipeline(io.createReadStream(null, { fd }), io.createWriteStream(filePath(directory, id), { flags: 'wx', mode: 0o600, flush: true }));
      }
      if (written.length) syncDirectory(directory, io);
      const result = commit(written, missing);
      written.filter((copy) => copy.unused).forEach(remove);
      return result;
    } catch (error) {
      written.forEach(remove);
      throw error;
    }
  }

  // Records copies as uploads of a project, inside the caller's transaction.
  function addToProject(mapId, copies, now) {
    for (const { original, id } of copies) {
      insertAsset.run(id, mapId, original.name, original.media_type, original.size, now);
      insertReceipt.run(mapId, receiptId(original.id), id);
    }
  }

  // The uploads named by assetIds in source: a project ({ mapId }) or a template
  // ({ templateId }). The caller has checked that the account owns it.
  const find = ({ mapId, templateId }, id) => templateId ? findTemplateAsset.get(id, templateId) : findAsset.get(id, mapId);

  // Either every file that still exists is copied to the project, or none is.
  // Returns the new id of each file, and the files that are gone (with a name
  // when it is known).
  async function copy(source, mapId, assetIds) {
    const assets = {};
    const unknown = [];
    const originals = [];
    for (const id of assetIds) {
      const original = find(source, id);
      const existing = source.mapId === mapId ? original : findCopy.get(mapId, receiptId(id));
      if (existing) assets[id] = existing.id;
      else if (original) originals.push(original);
      else unknown.push({ id });
    }
    if (source.mapId === mapId) return { assets, missing: unknown };
    if (originals.length) store.assertUploadQuota(mapId, originals.reduce((sum, { size }) => sum + size, 0), originals.length);
    return copyFiles(originals, (copies, missing) => {
      immediateTransaction(db, () => {
        if (!findMap.get(mapId)) throw notFound('Mind map not found.');
        const now = new Date().toISOString();
        // A copy nothing refers to yet stays protected until the paste is saved.
        for (const id of Object.values(assets)) renew.run(now, id);
        for (const item of copies) {
          const winner = findCopy.get(mapId, receiptId(item.original.id));
          assets[item.original.id] = winner?.id ?? item.id;
          item.unused = Boolean(winner);
          if (winner) continue;
          store.assertUploadQuota(mapId, item.original.size);
          addToProject(mapId, [item], now);
        }
      });
      return { assets, missing: [...unknown, ...missing.map(({ id, name }) => ({ id, name }))] };
    });
  }

  return { find, addToProject, copy: (...args) => slots(() => copy(...args)), copyFiles: (...args) => slots(() => copyFiles(...args)) };
}

module.exports = { createAssetCopies };
