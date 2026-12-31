import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { brand } from '../shared/branding.mjs';
const require = createRequire(import.meta.url);
const { escapeInvisible } = require('../server/observability.js');
const { listAccounts, resetPassword, makeAdministrator } = require('../server/passwordReset.js');
const usage = `Usage: node scripts/reset-password.mjs <database>                          list the accounts
       node scripts/reset-password.mjs <database> <username>               set a new random password
       node scripts/reset-password.mjs <database> <username> --make-admin  make the account an administrator`;
const makeAdmin = process.argv.includes('--make-admin');
const args = process.argv.slice(2).filter((arg) => arg !== '--make-admin');

function run() {
  if (!args.length || args.length > 2 || args.some((arg) => arg.startsWith('--')) || (makeAdmin && args.length !== 2)) throw new Error(usage);
  const file = resolve(args[0]);
  // Opening a missing file would create an empty database there.
  if (!existsSync(file)) throw new Error(`There is no database at ${file}.`);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'users'").get()) {
      throw new Error(`This is not a ${brand.name} database. Check the database path.`);
    }
    if (args.length === 1) {
      const accounts = listAccounts(db);
      console.log(accounts.length ? accounts.map(({ username, isAdmin }) => `${escapeInvisible(username)}${isAdmin ? ' (administrator)' : ''}`).join('\n') : 'There are no accounts yet.');
    } else if (makeAdmin) {
      console.log(`${escapeInvisible(makeAdministrator(db, args[1]).username)} is now an administrator. The password is unchanged.`);
    } else {
      const { username, password } = resetPassword(db, args[1]);
      console.log(`New password for ${escapeInvisible(username)}: ${password}\nSign in with it, then choose your own in the account settings. The account was signed out everywhere; its projects were not changed.`);
    }
  } finally { db.close(); }
}

try { run(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
