const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { retentionPolicy } = require('./historyRetention');
const { configuration: textLimits, accountTextBytes } = require('./textLimits');

// A round removes at most this many versions per write lock, and the worker
// waits this long between rounds.
const ROUND_VERSIONS = 200;
const ROUND_PAUSE_MS = 20;
// A run asked for by runSoon() starts at the earliest this long after the last.
const RUN_SPACING_MS = 60_000;

function startHistoryMaintenance(filename, { env = process.env, initialDelay = 60000, interval = 3600000, logger = console } = {}) {
  const policy = retentionPolicy(env);
  const limits = textLimits(env);
  let worker = null;
  let timer = null;
  let lastRun = -Infinity;
  let stopped = false;
  const schedule = (delay) => {
    if (stopped || !policy.dailyDays || filename === ':memory:') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      lastRun = Date.now();
      worker = new Worker(__filename, { workerData: { type: 'history-maintenance', filename, policy, limits } });
      worker.on('message', (message) => {
        if (message.error) logger.error('History maintenance failed:', message.error);
        else if (message.removed) logger.info('History maintenance:', message);
      });
      worker.on('error', (error) => logger.error('History maintenance failed:', error.message));
      worker.on('exit', () => { worker = null; schedule(interval); });
    }, delay);
    timer.unref();
  };
  schedule(initialDelay);
  return {
    // For an account that is filling up; a run already under way sees it too.
    runSoon() { if (!worker) schedule(Math.max(0, lastRun + RUN_SPACING_MS - Date.now())); },
    close() { stopped = true; clearTimeout(timer); return worker?.terminate(); }
  };
}

async function compact() {
  const { DatabaseSync } = require('node:sqlite');
  const { pruneHistoryStep } = require('./historyRetention');
  const { filename, policy, limits } = workerData;
  const db = new DatabaseSync(filename);
  let removed = 0;
  const pause = (milliseconds = ROUND_PAUSE_MS) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  const thin = async (maps, windows) => {
    for (const map of maps) {
      const now = Date.now();
      // One bounded round at a time, each under its own write lock, with a
      // pause between rounds so ordinary requests are served in between.
      for (let busy = 0;;) {
        try {
          const step = pruneHistoryStep(db, map.id, { ...windows, now, batch: ROUND_VERSIONS });
          removed += step.removed;
          if (!step.remaining || !step.removed) break;
        } catch (error) {
          if (/locked|busy/i.test(error.message) && ++busy < 5) { await pause(250); continue; }
          parentPort.postMessage({ error: `${map.id}: ${error.message}` });
          break;
        }
        await pause();
      }
      await pause();
    }
  };
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000;');
    const cutoff = new Date(Date.now() - policy.allHours * 3600000).toISOString();
    const maps = db.prepare(`SELECT id FROM maps WHERE import_state = 'ready' AND EXISTS (SELECT 1 FROM map_versions v WHERE v.map_id = maps.id AND v.created_at < ?)`).all(cutoff);
    await thin(maps, policy);
    // An account that uses more than half its text limit keeps fewer versions:
    // first hourly ones after the last hour, then daily ones only. Saves are
    // refused at the whole limit, which ordinary editing then does not reach.
    for (const { id } of db.prepare('SELECT id FROM users').all()) {
      const owned = db.prepare("SELECT id FROM maps WHERE user_id = ? AND import_state = 'ready'").all(id);
      for (const windows of [{ allHours: 1, hourlyDays: 1 }, { allHours: 0, hourlyDays: 0 }]) {
        if (accountTextBytes(db, id, limits) <= limits.maxPerAccount / 2) break;
        const hourlyDays = Math.min(windows.hourlyDays, policy.hourlyDays);
        await thin(owned, { dailyDays: policy.dailyDays, hourlyDays, allHours: Math.min(windows.allHours, policy.allHours, hourlyDays * 24) });
      }
    }
    parentPort.postMessage({ removed, projects: maps.length });
  } finally { db.close(); }
}

if (!isMainThread && workerData?.type === 'history-maintenance') compact().catch((error) => { parentPort.postMessage({ error: error.message }); process.exitCode = 1; });
module.exports = { startHistoryMaintenance, retentionPolicy };
