const { badRequest } = require('../shared/errors.mjs');
const assetTypes = require('../shared/assetTypes.mjs');

const IMAGE_TYPES = new Set(assetTypes.IMAGE_TYPES);

// An idea's images are a subset of its attached files, each an image upload
// with alternative text. Returns the stored JSON text.
function references(db, mapId, value, assetIds) {
  const find = db.prepare('SELECT media_type FROM assets WHERE map_id = ? AND id = ?');
  return validateReferences(value, assetIds, (id) => find.get(mapId, id)?.media_type);
}

function validateReferences(value, assetIds, mediaType) {
  if (!Array.isArray(value) || value.length > assetIds.length) throw badRequest('Images must reference attached files.');
  const seen = new Set();
  for (const image of value) {
    if (!image || typeof image.asset_id !== 'string' || !assetIds.includes(image.asset_id) || seen.has(image.asset_id) ||
        typeof image.alt !== 'string' || image.alt.length > 2000 || !IMAGE_TYPES.has(mediaType(image.asset_id))) {
      throw badRequest('Each image needs a unique attached PNG, JPEG, GIF or WebP file and alternative text of at most 2000 characters.');
    }
    seen.add(image.asset_id);
  }
  return JSON.stringify(value.map(({ asset_id, alt }) => ({ asset_id, alt })));
}

module.exports = { IMAGE_TYPES, references, validateReferences };
