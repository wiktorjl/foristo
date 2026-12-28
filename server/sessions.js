const crypto = require('node:crypto');

// Sessions end after 30 days without use and at the latest 365 days after
// sign-in, so a stolen bearer token cannot live forever. Use is recorded at
// most hourly, so authenticated requests do not each become a write.
const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const SESSION_TOUCH_MS = 60 * 60 * 1000;

// Session tokens carry 128 bits of entropy; only their SHA-256 hash is stored.
function generateSessionToken() {
  return `tok_${crypto.randomBytes(16).toString('base64url')}`;
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// [last use, creation] times at or before which a session has expired.
function sessionCutoffs(now = Date.now()) {
  return [new Date(now - SESSION_IDLE_MS).toISOString(), new Date(now - SESSION_MAX_AGE_MS).toISOString()];
}

module.exports = { SESSION_IDLE_MS, SESSION_MAX_AGE_MS, SESSION_TOUCH_MS, generateSessionToken, hashSessionToken, sessionCutoffs };
