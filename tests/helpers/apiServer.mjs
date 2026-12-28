import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Serves the app's API, without the frontend, on a new connection to the database
// at TURBO_DB_PATH and a free local port. close() stops the server and then the
// database, so a test can start again on the same files to check what persisted.
// Set the environment first: the server modules load on the first call.
export async function startApi() {
  const { createDatabase, databasePath } = require('../../server/db.js');
  const { createApp } = require('../../server/index.js');
  const db = createDatabase(databasePath());
  try {
    const { app } = createApp({ db });
    const server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
      instance.once('error', reject);
    });
    return {
      db,
      origin: `http://127.0.0.1:${server.address().port}`,
      close: async () => {
        try { await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))); }
        finally { db.close(); }
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
