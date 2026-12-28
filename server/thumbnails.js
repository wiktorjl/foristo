const sharp = require('sharp');
const { readAssetFile } = require('./assetFiles');
const { IMAGE_TYPES } = require('./images');
const { createLimiter } = require('./limiter');
const { httpError } = require('../shared/errors.mjs');

const MAX_CACHED = 128;

// Immutable source ids make a small, process-local derivative cache safe. Both
// ownership and asset existence are checked by the route before reaching here.
const thumbnails = new Map();
const inFlight = new Map();
// Decoding is CPU-heavy: a few run at once and a bounded queue waits; beyond
// that, requests are refused so a burst cannot pile up work.
const decodeSlots = createLimiter(4, { maxWaiting: 64,
  onFull: () => httpError(503, 'Image processing is busy. Retry the image in a moment.') });

function evictThumbnail(id) {
  thumbnails.delete(id);
  inFlight.delete(id);
}

// Concurrent requests for one image share a single decode.
async function thumbnail(directory, asset) {
  if (!IMAGE_TYPES.has(asset.media_type)) throw httpError(415, 'This file is not a supported image.');
  if (thumbnails.has(asset.id)) return thumbnails.get(asset.id);
  const existing = inFlight.get(asset.id);
  if (existing) return existing;
  const work = decodeSlots(async () => {
    if (thumbnails.has(asset.id)) return thumbnails.get(asset.id);
    try {
      const result = await sharp(readAssetFile(directory, asset), { limitInputPixels: 40000000, pages: 1 })
        .rotate().resize(160, 96, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
      thumbnails.set(asset.id, result);
      if (thumbnails.size > MAX_CACHED) thumbnails.delete(thumbnails.keys().next().value);
      return result;
    } catch (cause) {
      throw httpError(422, 'Image unavailable or too large to preview (maximum 40 megapixels). Retry or replace the image.', { cause });
    }
  }).finally(() => {
    inFlight.delete(asset.id);
  });
  inFlight.set(asset.id, work);
  return work;
}

module.exports = { thumbnail, evictThumbnail };
