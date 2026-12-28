const path = require('node:path');
const { createBackup, describeMissing, latestBackup, retainBackups, backupSourceId } = require('./backups');
const { databaseFile } = require('./backupLock');
const { isDamagedDatabase } = require('./startupErrors');
const { withTransaction } = require('./transaction');
const { brand } = require('../shared/branding.mjs');

function migrate(db, migrations, { release = {}, env = process.env } = {}) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  const target = migrations.at(-1)?.version || 0;
  const filename = databaseFile(db);
  const directory = filename && path.resolve(env.TURBO_BACKUP_DIR || `${filename}.backups`);
  if (current > target) {
    throw new Error(`A newer version of ${brand.name} has already upgraded this database, so this older version cannot open it. Nothing was changed. `
      + `Install or start the newer version again. To stay on this version instead, restore the snapshot taken before that upgrade${directory ? ` (in ${directory})` : ''}; `
      + `changes made since then are not in it. (Database schema ${current} is newer than this server (${target}).)`);
  }
  const populated = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1").get());
  const hasDeployments = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_deployments'").get();
  const lastBuild = hasDeployments && db.prepare('SELECT build_id FROM app_deployments ORDER BY id DESC LIMIT 1').get()?.build_id;
  // An image that has not gone live yet snapshots on every start. If it already
  // upgraded the schema and then failed (a restart loop), another snapshot would
  // hold only the upgraded data and, with retention, evict the one restore point
  // from before the upgrade. No older image can have served in between, because
  // older images refuse the newer schema. Manual backups carry no build ID and
  // do not show that another image started.
  const sourceId = filename && backupSourceId(filename);
  const beforeUpgrade = (action) => {
    try { return action(); } catch (error) {
      if (isDamagedDatabase(error)) throw error;
      throw new Error(`This version of ${brand.name} did not start, because it could not save a backup of your data first: ${error.message}\n\n`
        + `Nothing was changed. Check that the disk has free space and that ${brand.name} may write to ${directory}, then start ${brand.name} again.`, { cause: error });
    }
  };
  const previous = filename && beforeUpgrade(() => latestBackup(directory, (manifest) =>
    Boolean(manifest.buildId) && (!manifest.sourceId || manifest.sourceId === sourceId)));
  const upgradedByThisImage = Boolean(release.buildId) && previous?.buildId === release.buildId
    && Number.isSafeInteger(previous.schemaVersion) && current > previous.schemaVersion;
  if (filename && populated && !upgradedByThisImage && (current < target || (release.buildId && lastBuild !== release.buildId))) {
    const backup = beforeUpgrade(() => createBackup(db, { directory, uploadsDirectory: env.TURBO_ASSET_DIR,
      reason: current < target ? 'schema-upgrade' : 'image-change', buildId: release.buildId || null, linkUploads: true }));
    // Refusing to start would not bring lost files back.
    if (!backup.complete) console.warn(`${brand.name} starts, but could not back up everything first. ${describeMissing(backup)}`);
    const keep = Number(env.TURBO_BACKUP_KEEP || 3);
    retainBackups(directory, keep, sourceId);
  }
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    if (!Number.isSafeInteger(migration.version) || migration.version < 1) throw new Error('Invalid migration version.');
    withTransaction(db, () => {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

module.exports = { migrate };
