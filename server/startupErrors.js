// Start-up failures in words the person starting the app can act on. The desktop
// app shows the message in a dialog; the server prints it.
const path = require('node:path');
const { brand } = require('../shared/branding.mjs');

const GONE_WRONG = {
  5: (file) => `Another program is using ${brand.name}'s database, ${file}. Nothing was changed. Close other copies of ${brand.name} and any program that has this file open, then start ${brand.name} again.`,
  10: (file) => `The disk reported an error while ${brand.name} was using its database, ${file}. ${brand.name} stopped and deleted nothing. Check that the disk is connected and working, then start ${brand.name} again.`,
  13: (file) => `The disk that holds ${brand.name}'s database, ${file}, is full. ${brand.name} stopped and deleted nothing. Free some space, then start ${brand.name} again.`
};
const NO_ACCESS = (file) => `${brand.name} cannot open or write its database, ${file}. Nothing was changed. Check that the folder ${path.dirname(file)} exists and that your account may change files in it, then start ${brand.name} again.`;
for (const code of [3, 8, 14]) GONE_WRONG[code] = NO_ACCESS; // SQLITE_PERM, SQLITE_READONLY, SQLITE_CANTOPEN

const sqliteCode = (error) => (Number.isInteger(error?.errcode) ? error.errcode & 0xff : null);
// SQLITE_CORRUPT and SQLITE_NOTADB.
const isDamagedDatabase = (error) => [11, 26].includes(sqliteCode(error));

// filename is the database; backup the newest backup's folder, or null; backups
// where backups are kept. Errors that already explain themselves pass through.
function explainDatabaseError(error, { filename, backups, backup }) {
  const file = path.resolve(filename);
  let message = GONE_WRONG[sqliteCode(error)]?.(file);
  if (isDamagedDatabase(error)) {
    message = `${brand.name}'s database, ${file}, is damaged or is not a ${brand.name} database. ${brand.name} stopped and deleted nothing.\n\n${backup
      ? `Your newest backup is ${backup}. To go back to it:\n`
        + `1. Move ${path.basename(file)}, and ${path.basename(file)}-wal and ${path.basename(file)}-shm if they exist, to another folder. Keep them.\n`
        + `2. Copy turbo.db from the backup to ${file}.\n`
        + '3. Copy the files in the backup\'s uploads folder into your uploads folder, without removing any that are there.\n'
        + `4. Start ${brand.name} again. Changes made after that backup are only in the files you moved.`
      : `${brand.name} found no backup in ${backups}. Keep the damaged file, and put a copy of the database from your own backups in its place.`}`;
  }
  return message ? Object.assign(new Error(message, { cause: error }), { code: error.code, errcode: error.errcode }) : error;
}

module.exports = { explainDatabaseError, isDamagedDatabase };
