// The key files that encrypt saved AI provider keys, kept beside the database so
// that a copy of the database alone does not reveal them. A lost or damaged key
// file may come back from a backup, so it is never replaced: new provider keys
// are then encrypted with a second file, and reading tries both.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { syncDirectory } = require('./durableFiles');
const { hasTable } = require('./schema');
const { httpError } = require('../shared/errors.mjs');

const SUFFIXES = ['.ai-key', '.replacement.ai-key'];
const keyFiles = (dbPath) => SUFFIXES.map((suffix) => `${path.resolve(dbPath)}${suffix}`);

// Read on every use, so a restored file works without a restart.
function readKey(filename) {
  try {
    const key = Buffer.from(fs.readFileSync(filename, 'utf8').trim(), 'hex');
    return key.length === 32 ? key : null;
  } catch (_) { return null; }
}

function savedCredentials(db) {
  if (!hasTable(db, 'ai_settings')) return [];
  return db.prepare("SELECT user_id, configs FROM ai_settings WHERE configs LIKE '%\"encryptedKey\":\"%'").all()
    .flatMap(({ user_id: userId, configs }) => JSON.parse(configs).filter((config) => config.encryptedKey)
      .map((config) => ({ userId, slot: config.id, value: config.encryptedKey })));
}

function encryptionKey(db, dbPath) {
  const [original, replacement] = keyFiles(dbPath);
  const key = readKey(original);
  if (key) return key;
  const filename = fs.existsSync(original) || savedCredentials(db).length ? replacement : original;
  try {
    fs.writeFileSync(filename, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600, flush: true });
    syncDirectory(path.dirname(filename));
  } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const created = readKey(filename);
  if (!created) throw httpError(503, `The API key was not saved, because the file ${path.basename(filename)} beside the database is damaged. Ask the administrator to move it away, then save again.`);
  return created;
}

function encrypt(db, dbPath, value, userId, slot) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(db, dbPath), iv);
  cipher.setAAD(Buffer.from(`${userId}:${slot}`));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

// The provider key, or null when no key file can decrypt it.
function decrypt(dbPath, value, userId, slot) {
  const bytes = Buffer.from(value, 'base64');
  for (const key of keyFiles(dbPath).map(readKey)) {
    if (!key) continue;
    try {
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(`${userId}:${slot}`));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    } catch (_) { /* Encrypted with the other key, or damaged. */ }
  }
  return null;
}

function countUnreadable(db, dbPath) {
  return savedCredentials(db).filter(({ userId, slot, value }) => decrypt(dbPath, value, userId, slot) === null).length;
}

module.exports = { keyFiles, encrypt, decrypt, countUnreadable };
