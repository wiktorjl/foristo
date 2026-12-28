// Server-wide settings stored in the database, as opposed to deployment
// configuration read from the environment at start-up.

function readSetting(db, key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
}

function writeSetting(db, key, value) {
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(key, value, new Date().toISOString());
}

// Sign-ups stay open unless an administrator (or TURBO_ALLOW_SIGNUPS) closes them.
function isSignupAllowed(db) {
  const value = readSetting(db, 'allow_signups');
  if (value === undefined) return true;
  return ['1', 'true', 'yes', 'enabled'].includes(String(value).trim().toLowerCase());
}

function setSignupAllowed(db, allowed) {
  writeSetting(db, 'allow_signups', allowed ? '1' : '0');
  return isSignupAllowed(db);
}

module.exports = { readSetting, writeSetting, isSignupAllowed, setSignupAllowed };
