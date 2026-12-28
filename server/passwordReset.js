// The way back in for someone who forgot a password. Whoever runs the server, or
// owns the computer the desktop app runs on, can already read its database, so
// no proof of identity is asked for here. Used by scripts/reset-password.mjs and
// the desktop app's File menu; it works while the server is running.
const crypto = require('node:crypto');
const { hashPasswordSync } = require('./passwords');
const { immediateTransaction } = require('./transaction');

// Without letters and digits that look alike.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const temporaryPassword = () => Array.from({ length: 4 }, () =>
  Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')).join('-');

function listAccounts(db) {
  return db.prepare('SELECT username, is_admin FROM users ORDER BY created_at, id').all()
    .map((user) => ({ username: user.username, isAdmin: Boolean(user.is_admin) }));
}

function account(db, username) {
  const user = db.prepare('SELECT id, username FROM users WHERE username = ?').get(username);
  if (!user) throw new Error(`There is no account named "${username}".`);
  return user;
}

// Sets a new random password, signs the account out everywhere and returns the
// password. Projects, notes and files are not touched.
function resetPassword(db, username) {
  const password = temporaryPassword();
  const hash = hashPasswordSync(password);
  return immediateTransaction(db, () => {
    const user = account(db, username);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    return { username: user.username, password };
  });
}

function makeAdministrator(db, username) {
  return immediateTransaction(db, () => {
    const user = account(db, username);
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(user.id);
    return { username: user.username };
  });
}

module.exports = { listAccounts, resetPassword, makeAdministrator };
