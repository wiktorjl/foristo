const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { createLimiter } = require('./limiter');
const { httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

// Two workers at a time, whoever asks. Later jobs wait for a turn; nobody waits
// while someone's file is still arriving, since a job starts once it is here.
const inTurn = createLimiter(2);
const accounts = new Map();
// A large project on a small computer can take minutes, so there is no limit on
// the time a job takes, only on how long it may go without any progress.
const STALLED_MS = 60_000;
// Ceilings, not reservations. Imports are bounded by their limits; an export has
// none, and keeps the ids and connections of all its ideas in memory.
const HEAP_MB = { import: 256, export: 512 };
// A client can have the whole reply a moment before this process is told that it
// was sent. Its next transfer waits this long for that instead of being refused.
const HANDOVER_MS = 250;

// One transfer per account, from the first byte received to the last one sent.
// So waiting jobs, and the temporary files they keep, are at most one per account.
async function admitTransfer(req, res, next) {
  const running = accounts.get(req.user.id);
  if (running) {
    let timer;
    await Promise.race([running, new Promise((resolve) => { timer = setTimeout(resolve, HANDOVER_MS); })]);
    clearTimeout(timer);
    if (res.destroyed) return;
  }
  if (accounts.has(req.user.id)) {
    res.setHeader('Retry-After', '2');
    res.status(429).json({ error: 'Another import or export of yours is still running. Try again when it has finished.' });
    return;
  }
  let finished;
  accounts.set(req.user.id, new Promise((resolve) => { finished = resolve; }));
  let released = false;
  req.releaseTransfer = () => {
    if (released) return;
    released = true;
    accounts.delete(req.user.id);
    finished();
  };
  // Worker completion releases the account even if the socket disappeared.
  res.once('finish', req.releaseTransfer);
  res.once('close', () => { if (!req.transferRunning) req.releaseTransfer(); });
  next();
}

async function runTransfer(data, req, { stalledMs = STALLED_MS } = {}) {
  req.transferRunning = true;
  try {
    return await inTurn(() => {
      if (req.res?.destroyed) throw httpError(499, 'The connection closed before the transfer started. Nothing was changed.');
      return runWorker(data, req, stalledMs);
    });
  } finally {
    req.transferRunning = false;
    if (req.res?.destroyed) req.releaseTransfer?.();
  }
}

const NOTHING_CHANGED = { import: 'Nothing was imported.', export: 'Your project is unchanged.' };

function runWorker(data, req, stalledMs) {
  const what = data.type === 'import' ? 'import' : 'export';
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'transferWorker.js'), { workerData: data,
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB[what] } });
    let stopped = null; // Why this job was told to stop.
    let termination;
    const stop = (error) => {
      stopped ??= error;
      worker.postMessage({ type: 'cancel' });
      termination ||= setTimeout(() => worker.terminate(), 5000);
    };
    const onClose = () => { if (!req.res?.writableFinished) stop(httpError(499, `The connection closed before the ${what} finished. ${NOTHING_CHANGED[what]}`)); };
    req.res?.once('close', onClose);
    let stall;
    const watch = () => {
      clearTimeout(stall);
      stall = setTimeout(() => stop(httpError(503, `The ${what} stopped because it made no progress for ${Math.round(stalledMs / 1000)} seconds. ${NOTHING_CHANGED[what]} The ${brand.name} server may be overloaded or its disk may be slow. Try again later.`)), stalledMs);
    };
    watch();
    let response;
    let failure;
    worker.on('message', (message) => { if (message.progress) watch(); else response = message; });
    worker.once('error', (error) => { failure = error; });
    worker.once('exit', async () => {
      clearTimeout(stall);
      clearTimeout(termination);
      req.res?.off('close', onClose);
      // A terminated or crashed thread cannot run its finally block. Recover
      // only its unpublished reservation in another worker before admitting a
      // retry; a committed receipt is deliberately left untouched.
      if (data.type === 'import' && (!response || response.error || failure)) {
        try { await cleanupTransfer(data); }
        catch (error) { failure ??= error; }
      }
      if (response && !response.error && !failure) resolve(response.result);
      else if (stopped) reject(stopped);
      else if (failure?.code === 'ERR_WORKER_OUT_OF_MEMORY') reject(httpError(413, `This ${what} needs more memory than ${brand.name} allows. ${NOTHING_CHANGED[what]}${what === 'import' ? ' Split the file into smaller outlines and import them one by one.' : ' Use a full backup instead.'}`));
      else if (response?.error?.status) reject(httpError(response.error.status, response.error.message, response.error.code ? { code: response.error.code } : {}));
      else reject(new Error(response?.error?.message ?? failure?.message ?? 'The transfer worker stopped.', { cause: failure }));
    });
  });
}

function cleanupTransfer(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'transferWorker.js'), { resourceLimits: { maxOldGenerationSizeMb: 128 }, workerData: {
      type: 'cleanup', database: data.database, config: data.config, token: data.token
    } });
    let failure;
    const timeout = setTimeout(() => { failure = new Error('Import cleanup timed out. Retry the operation.'); worker.terminate(); }, 15000);
    worker.on('message', (message) => { if (message.error) failure = new Error(message.error.message); });
    worker.once('error', (error) => { failure = error; });
    worker.once('exit', (code) => {
      clearTimeout(timeout);
      if (failure || code) reject(failure || new Error('Import cleanup interrupted.')); else resolve();
    });
  });
}

module.exports = { admitTransfer, runTransfer, cleanupTransfer };
