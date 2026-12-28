// The app's server inside the desktop app. main.cjs starts this file in an
// Electron utility process, so database work never blocks the window, with
// TURBO_DB_PATH and the other settings already in its environment.
//
// Messages from main.cjs: { type: 'start', accessKey } starts the server on a
// free loopback port and answers { type: 'listening', port } or
// { type: 'failed', message }; { type: 'stop' } closes the server and its
// database, then exits. { type: 'accounts', id } and { type: 'reset-password',
// id, username } answer { id, result } or { id, error }.
const { DatabaseSync } = require('node:sqlite');
const brand = require('../branding/brand.json');

const parent = process.parentPort;
let server = null;
let starting = false;

function stop() {
  if (!server) process.exit(0);
  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();
  server.close(() => process.exit(0));
}

function withDatabase(work) {
  const db = new DatabaseSync(process.env.TURBO_DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    return work(db, require('../server/passwordReset.js'));
  } finally { db.close(); }
}

function answer(id, work) {
  try { parent.postMessage({ id, result: withDatabase(work) }); }
  catch (error) { parent.postMessage({ id, error: error.message }); }
}

parent.on('message', async ({ data }) => {
  if (data?.type === 'stop') return stop();
  if (data?.type === 'accounts') return answer(data.id, (db, accounts) => accounts.listAccounts(db));
  if (data?.type === 'reset-password') return answer(data.id, (db, accounts) => accounts.resetPassword(db, data.username));
  if (data?.type !== 'start' || starting) return;
  starting = true;
  try {
    // Loaded here so that a failure to load is reported like any other.
    const { startServer } = require('../server/index.js');
    server = await startServer({ host: '127.0.0.1', port: 0, accessKey: data.accessKey });
    parent.postMessage({ type: 'listening', port: server.address().port });
  } catch (error) {
    console.error(`Failed to start ${brand.name}:`, error);
    parent.postMessage({ type: 'failed', message: error.message });
    // Exiting at once could drop the message, and the person would see only an
    // exit code. main.cjs ends this process as soon as it has shown the message.
    setTimeout(() => process.exit(1), 5_000);
  }
});
