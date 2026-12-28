const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { storageError } = require('./transferFiles');
const { notFound } = require('../shared/errors.mjs');

let cancelled = false;
parentPort.on('message', (message) => { if (message.type === 'cancel') cancelled = true; });

// Tells transferJobs that the job is still getting somewhere.
let reported = 0;
function progress(details) {
  if (!workerData.reportProgress && Date.now() - reported < 1000) return;
  reported = Date.now();
  parentPort.postMessage({ progress: details ?? {} });
}

async function run() {
  if (!['import', 'cleanup', 'export'].includes(workerData.type)) throw new Error('Unknown project transfer operation.');
  let result;
  const db = new DatabaseSync(workerData.database, { readOnly: workerData.type === 'export' });
  try {
    db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;');
    // Check ownership again on the worker connection; the account/project
    // could have been removed while this job waited to start.
    if (workerData.type === 'export') {
      const owned = db.prepare("SELECT 1 FROM maps WHERE id = ? AND user_id = ? AND import_state = 'ready'").get(workerData.mapId, workerData.userId);
      if (!owned) throw notFound('Mind map not found.');
      result = require('./projectTransfer').exportProject(db, { config: workerData.config }, workerData.mapId, workerData.format, workerData.target, progress);
    } else {
      // Batches stay cheap, so other writers wait less; importStaged makes the
      // publishing commit durable, and every earlier batch with it.
      db.exec('PRAGMA synchronous = NORMAL');
      const store = require('./assets').createStore(db, workerData.config);
      const staged = require('./stagedImports');
      if (workerData.type === 'cleanup') await staged.discardImport(db, store, workerData.token);
      else result = await staged.importStaged(db, store, workerData, { cancelled: () => cancelled, progress });
    }
  } finally { db.close(); }
  parentPort.postMessage({ result });
}
run().catch((failure) => {
  const error = storageError(failure);
  parentPort.postMessage({ error: { message: error.message, status: error.status, name: error.name, code: error.code } });
}).finally(() => parentPort.close());
