const fs = require('node:fs');
const path = require('node:path');
const { immediateTransaction } = require('./transaction');

function loadRelease(directory = path.join(__dirname, '..')) {
  const { version } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  let build = { buildId: null, version, commitSha: null, imageBuiltAt: null };
  try {
    build = JSON.parse(fs.readFileSync(path.join(directory, 'build-info.json'), 'utf8'));
    if (!build.buildId || build.version !== version || !Number.isFinite(Date.parse(build.imageBuiltAt))
      || (build.commitSha !== null && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(build.commitSha))) {
      throw new Error('Invalid embedded build metadata.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { ...build, changelog: fs.readFileSync(path.join(directory, 'CHANGELOG.md'), 'utf8') };
}

function createAppInfo(db, release = loadRelease()) {
  db.exec(`CREATE TABLE IF NOT EXISTS app_deployments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    build_id TEXT NOT NULL,
    version TEXT NOT NULL,
    commit_sha TEXT,
    image_built_at TEXT NOT NULL,
    deployed_at TEXT NOT NULL
  )`);
  let serverStartedAt = null;
  let deployment = null;
  const latest = () => db.prepare('SELECT * FROM app_deployments ORDER BY id DESC LIMIT 1').get();
  const publicDeployment = (row) => row ? {
    version: row.version, commitSha: row.commit_sha,
    imageBuiltAt: row.image_built_at, deployedAt: row.deployed_at
  } : null;

  return {
    // Called only once the listener is ready. Identical images keep their live
    // date across restarts; a different image (including a rollback) starts a new deployment.
    markLive(now = new Date()) {
      serverStartedAt = now.toISOString();
      if (!release.buildId) return; // A source checkout has no image deployment to identify.
      deployment = publicDeployment(immediateTransaction(db, () => {
        const current = latest();
        if (current?.build_id === release.buildId) return current;
        db.prepare(`INSERT INTO app_deployments (build_id, version, commit_sha, image_built_at, deployed_at)
          VALUES (?, ?, ?, ?, ?)`).run(release.buildId, release.version, release.commitSha, release.imageBuiltAt, serverStartedAt);
        return latest();
      }));
    },
    getInfo() {
      return {
        version: release.version,
        commitSha: release.commitSha,
        imageBuiltAt: release.imageBuiltAt,
        deployedAt: deployment?.deployedAt || null,
        serverStartedAt,
        changelog: release.changelog,
        deployments: db.prepare('SELECT * FROM app_deployments ORDER BY id DESC LIMIT 10').all().map(publicDeployment)
      };
    }
  };
}

module.exports = { loadRelease, createAppInfo };
