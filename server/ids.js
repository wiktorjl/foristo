const crypto = require('node:crypto');
const { badRequest } = require('../shared/errors.mjs');

// Server-generated record identifiers: a type prefix and random lowercase hex,
// such as map_3f9a… or node_…. Clients may choose their own (chosenId), so code
// must not rely on this exact shape except where a format is validated (assets).
function generateId(prefix, hexDigits = 16) {
  return `${prefix}_${crypto.randomBytes(Math.ceil(hexDigits / 2)).toString('hex').slice(0, hexDigits)}`;
}

const ID_CHARACTERS = /^[A-Za-z0-9_-]+$/;

// The form of an id a client may choose for a record: letters, digits, - and _.
function isRecordId(value, maxLength = 128) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength && ID_CHARACTERS.test(value);
}

// A token a client generates for one request it may retry, such as an upload
// or a save, or for a group of edits that undo as one: 8-128 of the same
// characters.
function isClientToken(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128 && ID_CHARACTERS.test(value);
}

// The id of a record a client creates. The client may choose it, so a create
// retried after a lost reply finds what the first attempt stored, and undo can
// re-create a deleted record under its old id. Without one the server makes it.
function chosenId(value, prefix, { maxLength = 128, hexDigits = 16 } = {}) {
  if (value === undefined || value === null || value === '') return generateId(prefix, hexDigits);
  if (!isRecordId(value, maxLength)) {
    throw badRequest(`Identifiers may contain only letters, digits, - and _ (at most ${maxLength}).`);
  }
  return value;
}

module.exports = { generateId, chosenId, isRecordId, isClientToken };
