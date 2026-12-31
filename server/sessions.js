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

// Signing in is not limited for someone who knows the password, so an account
// keeps only the sessions it used last.
const MAX_SESSIONS_PER_ACCOUNT = 1000;

function pruneAccount(db, userId, keep) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND (last_seen_at <= ? OR created_at <= ?)').run(userId, ...sessionCutoffs());
  db.prepare(`DELETE FROM sessions WHERE rowid IN
    (SELECT rowid FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC, rowid DESC LIMIT -1 OFFSET ?)`).run(userId, keep);
}

// Call before adding a session, so the new one is never the one to go.
const makeRoomForSession = (db, userId) => pruneAccount(db, userId, MAX_SESSIONS_PER_ACCOUNT - 1);

// Every account, when the server starts.
function pruneSessions(db) {
  for (const { user_id: userId } of db.prepare('SELECT DISTINCT user_id FROM sessions').all()) pruneAccount(db, userId, MAX_SESSIONS_PER_ACCOUNT);
}

module.exports = { MAX_SESSIONS_PER_ACCOUNT, makeRoomForSession, pruneSessions, SESSION_IDLE_MS, SESSION_MAX_AGE_MS, SESSION_TOUCH_MS, generateSessionToken, hashSessionToken, sessionCutoffs };
