// Composition root. createApp() builds the app's HTTP application on an open
// database: the stores, the routers and the middleware in order. startServer()
// opens the database, adds the frontend and listens. Nothing runs on import.
const express = require('express');
const compression = require('compression');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const assets = require('./assets');
const assetAccess = require('./assetAccess');
const aiKeys = require('./aiKeys');
const aiStore = require('./aiStore');
const appInfoModule = require('./appInfo');
const observability = require('./observability');
const settings = require('./settings');
const { responseShapes } = require('./publicData');
const { startHistoryMaintenance } = require('./historyMaintenance');
const { databaseFile, lockFile } = require('./backupLock');
const { createTextLimits } = require('./textLimits');
const { BODY_TIMES, bodyDeadline, sendsBody, jsonBody, smallJsonBody } = require('./requestBodies');
const { evictThumbnail } = require('./thumbnails');
const { KEEP_DAYS } = require('./uploadsFolder');
const { createDatabase, databasePath } = require('./db');
const { createSeededMap } = require('./seed');
const { hashPassword, verifyPassword, isLegacyPasswordHash } = require('./passwords');
const { generateSessionToken, hashSessionToken, pruneSessions } = require('./sessions');
const createAuth = require('./authRoutes');
const accountRoutes = require('./accountRoutes');
const aiRoutes = require('./aiRoutes');
const { createAssetCopies } = require('./assetCopies');
const assetRoutes = require('./assetRoutes');
const graphRoutes = require('./graphRoutes');
const templateRoutes = require('./templateRoutes');
const transferRoutes = require('./transferRoutes');
const workspaceRoutes = require('./workspaceRoutes');
const { brand } = require('../shared/branding.mjs');

// TURBO_BASE_PATH is where a reverse proxy publishes the app, such as /apps/turbo/.
function publicBasePathFrom(configured) {
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(configured)) {
    throw new Error('TURBO_BASE_PATH must be a path such as / or /apps/turbo/ (letters, digits, - and _ only).');
  }
  // These namespaces must remain unambiguous for proxies that strip the prefix
  // and for the container's direct health check.
  if (/^\/(?:api|assets|healthz)(?:\/|$)/i.test(configured)) {
    throw new Error('TURBO_BASE_PATH must not start with the reserved /api, /assets or /healthz path segments.');
  }
  return configured.endsWith('/') ? configured : `${configured}/`;
}

// A password of 1024 characters takes up to 6 KiB in JSON.
const AUTH_BODY_BYTES = 16 * 1024;

// The desktop app's server answers only its own window: the app adds this
// per-launch key to every request it forwards, so other programs and web pages
// that reach the loopback port get nothing, not even the sign-up form's API.
const ACCESS_KEY_HEADER = 'x-turbo-access-key';
function requireAccessKey(accessKey) {
  if (typeof accessKey !== 'string' || accessKey.length < 32) throw new Error('The access key must be at least 32 characters.');
  const expected = crypto.createHash('sha256').update(accessKey).digest();
  return (req, res, next) => {
    const supplied = crypto.createHash('sha256').update(String(req.headers[ACCESS_KEY_HEADER] ?? '')).digest();
    delete req.headers[ACCESS_KEY_HEADER];
    if (crypto.timingSafeEqual(supplied, expected)) return next();
    res.status(403).json({ error: 'Forbidden.' });
  };
}

// The application on one open database. app serves the API; serve() adds the
// frontend, listens and starts background maintenance (call it once). Tests of
// the API alone may call app.listen() instead. With an accessKey, every request
// must carry it (the desktop app); without one, the server is open as before.
// bodyTimes is how long request bodies may take to arrive (see requestBodies.js).
function createApp({ db, release = appInfoModule.loadRelease(), accessKey = null, bodyTimes = BODY_TIMES }) {
  // Unset or empty means the root.
  const publicBasePath = publicBasePathFrom(process.env.TURBO_BASE_PATH || '/');
  const basePrefix = publicBasePath.slice(0, -1);
  // Key, backup and lock files sit beside the database file.
  const dbPath = databaseFile(db) ?? ':memory:';
  const auth = createAuth({ db, hashPassword, verifyPassword, isLegacyPasswordHash, generateSessionToken, hashSessionToken,
    isSignupAllowed: () => settings.isSignupAllowed(db), setSignupAllowed: (allowed) => settings.setSignupAllowed(db, allowed),
    createSeededMap: (userId, spec) => createSeededMap(db, userId, spec) });
  const { authenticate } = auth;
  const app = express();
  app.disable('x-powered-by');
  app.use(bodyDeadline(bodyTimes));
  if (accessKey !== null) app.use(requireAccessKey(accessKey));
  const appInfo = appInfoModule.createAppInfo(db, release);
  app.use(observability.requestContext({ buildId: release.buildId }));
  app.use(compression({ threshold: 1024 }));
  app.use(responseShapes);

  const assetStore = assets.createStore(db);
  let historyMaintenance = null;
  const textLimits = createTextLimits(db, { onPressure: () => historyMaintenance?.runSoon() });
  // Thumbnails are cached by upload id, so a removed upload's thumbnail goes too.
  assetStore.onRemove(evictThumbnail);
  try {
    assetStore.maintenance();
    if (!assetStore.ownsFolder()) {
      console.warn(`The uploads folder ${assetStore.config.directory} belongs to a different ${brand.name} database than ${dbPath}, so ${brand.name} deletes no files from it. `
        + `If that is a mistake, stop ${brand.name} and correct TURBO_DB_PATH or TURBO_ASSET_DIR. If you replaced the old database on purpose, do nothing: cleanup starts ${KEEP_DAYS} days after the old database last used the folder.`);
    }
  } catch (error) { console.error('Asset cleanup will retry:', error.message); }

  // Project routes act only on published projects the signed-in account owns.
  const ownedMapStatement = db.prepare("SELECT * FROM maps WHERE id = ? AND user_id = ? AND import_state = 'ready'");
  const getOwnedMap = (mapId, userId) => ownedMapStatement.get(mapId, userId);

  // Accept either a proxy-stripped path or the full public path. Match only whole
  // path segments so /turbo never changes /turbo-other. Root health checks still work.
  if (basePrefix) {
    app.use((req, res, next) => {
      if (req.path === basePrefix || req.path.startsWith(`${basePrefix}/`)) {
        req.url = req.url.slice(basePrefix.length);
        if (!req.url.startsWith('/')) req.url = `/${req.url}`;
      }
      next();
    });
  }

  // Only enable behind a reverse proxy: trusting X-Forwarded-For on a directly
  // exposed port would let clients spoof their address and bypass rate limits.
  const trustProxy = process.env.TURBO_TRUST_PROXY;
  if (trustProxy === '1' || trustProxy === 'true') {
    app.set('trust proxy', 1);
  } else if (trustProxy && trustProxy !== '0' && trustProxy !== 'false') {
    app.set('trust proxy', trustProxy);
  }

  // Without proxy trust, every client of a reverse proxy shares the proxy's
  // address and so one sign-in rate limit. Forwarded requests reveal a proxy:
  // say so once instead of letting logins fail for a whole office.
  const FORWARDING_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];
  let untrustedProxyWarned = false;
  app.use((req, res, next) => {
    const header = !untrustedProxyWarned && !app.get('trust proxy') && FORWARDING_HEADERS.find((name) => req.headers[name] !== undefined);
    if (header) {
      untrustedProxyWarned = true;
      console.warn(`Requests carry ${header === 'x-forwarded-for' ? 'X-Forwarded-For' : header} but TURBO_TRUST_PROXY is off, so rate limits treat all clients of that proxy as one address: `
        + 'one person\'s failed sign-ins can block everyone else for 15 minutes. '
        + 'Set TURBO_TRUST_PROXY=1 when a reverse proxy terminates connections (never on a directly exposed port), and have it send X-Forwarded-For.');
    }
    next();
  });

  // Standard hardening headers on every response. The strict CSP is only enabled when
  // the production build is served — the Vite dev server relies on inline module scripts.
  let contentSecurityPolicy = null;
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (/^\/api(?:\/|$)/i.test(req.path)) res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (contentSecurityPolicy) {
      res.setHeader('Content-Security-Policy', contentSecurityPolicy);
    }
    next();
  });

  // Raw uploads authenticate and enforce ownership before buffering any file bytes.
  const copies = createAssetCopies({ db, store: assetStore });
  app.use(assetRoutes({ db, store: assetStore, copies, authenticate, getOwnedMap, publicBasePath }));
  app.use(transferRoutes({ db, store: assetStore, authenticate, getOwnedMap, onImported: textLimits.measureAgain }));
  app.use(aiRoutes({ store: aiStore.createStore(db, dbPath), authenticate }));
  // Used by container health checks; also verifies the SQLite database is readable.
  app.get('/healthz', (req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ status: 'ok' });
    } catch (err) {
      req.logError?.(err);
      res.status(503).json({ status: 'error' });
    }
  });

  app.get('/api/app-info', authenticate, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(appInfo.getInfo());
  });

  // Anyone can call the sign-in routes, so they read only what a name and a
  // password take. The other routes read a body only from a signed-in account.
  app.use('/api/auth', smallJsonBody(AUTH_BODY_BYTES, 'signIn'));
  app.use(auth.routes);
  app.use('/api', (req, res, next) => (sendsBody(req) ? authenticate(req, res, next) : next()), jsonBody('5mb'));
  app.use(workspaceRoutes({ db, authenticate, getOwnedMap }));
  app.use(templateRoutes({ db, store: assetStore, copies, authenticate, getOwnedMap, textLimits }));
  app.use(accountRoutes({ db, store: assetStore, authenticate, verifyPassword, hashPassword, hashSessionToken, textLimits }));

  app.use(graphRoutes({ db, store: assetStore, copies, authenticate, getOwnedMap, hashSessionToken, textLimits }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
  app.use(observability.errorHandler);
  const databaseFiles = [...assetAccess.sqliteFiles(dbPath), ...aiKeys.keyFiles(dbPath), `${dbPath}.backup-lock`, lockFile(dbPath)];
  const privateDirectories = [assetStore.config.directory, path.resolve(process.env.TURBO_BACKUP_DIR || `${dbPath}.backups`), path.resolve(`${dbPath}.backup-lock`)];
  app.use(assetAccess.guardPrivateFiles(privateDirectories, undefined, publicBasePath, databaseFiles));

  // Serve the frontend build (or Vite's dev middleware), then listen. host
  // defaults to every interface, or to this computer only with Vite's development
  // server; port defaults to PORT or 3000, and port 0 picks a free one.
  async function serve({ host, port = process.env.PORT || 3000 } = {}) {
    const distPath = path.join(__dirname, '..', 'dist');
    let viteServer;
    let listenHost = host;

    pruneSessions(db);

    if (process.env.VITE_DEV !== 'true' && fs.existsSync(path.join(distPath, 'index.html'))) {
      assetAccess.assertPublicFile(path.join(distPath, 'index.html'), privateDirectories);
      const template = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8');
      if (!template.includes('<base href="/">')) {
        throw new Error('Frontend build is missing runtime base path support. Run npm run build.');
      }
      const indexHtml = template.replace('<base href="/">', `<base href="${publicBasePath}">${release.buildId ? `<meta name="turbo-build-id" content="${release.buildId.replace(/[^a-zA-Z0-9_-]/g, '')}">` : ''}`);
      const sendIndex = (req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.type('html').send(indexHtml);
      };
      contentSecurityPolicy = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'"
      ].join('; ');
      // Serve both entry points through the template, never the unconfigured file.
      app.get(['/', '/index.html'], sendIndex);
      app.use(
        express.static(distPath, {
          index: false,
          etag: true,
          lastModified: true,
          setHeaders: (res, filename) => {
            const hashed = path.dirname(filename) === path.join(distPath, 'assets') && /-[A-Za-z0-9_-]{8,}\.[^.]+$/.test(filename);
            res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
          }
        })
      );
      app.use(sendIndex);
    } else {
      // The development server has no Content-Security-Policy: never fall back
      // to it in production unless explicitly requested.
      if (process.env.NODE_ENV === 'production' && process.env.VITE_DEV !== 'true') {
        throw new Error('No production build found at dist/index.html. Run `npm run build` before starting with NODE_ENV=production.');
      }
      assetAccess.assertPublicFile(path.join(__dirname, '..', 'index.html'), privateDirectories);
      // The development server hands out source files and runs code for its
      // clients, so other computers reach it only when a host is asked for. That
      // includes the port that Vite opens itself for live reloading.
      const localOnly = host === undefined;
      if (localOnly) listenHost = '127.0.0.1';
      const { createServer: createViteServer } = await import('vite');
      const privateUploads = privateDirectories.map((directory) => `${directory.replace(/([*?[\]{}()!+@])/g, '\\$1')}/**`);
      const databaseGlobs = databaseFiles.map((file) => file.replace(/\\/g, '/').replace(/([*?[\]{}()!+@])/g, '\\$1'));
      const vite = await createViteServer({
        plugins: [assetAccess.vitePrivateFiles(privateDirectories, databaseFiles),
          { name: 'turbo-local-reload', config: ({ server }) => (localOnly && server?.hmr !== false ? { server: { hmr: { host: listenHost } } } : null) }],
        server: { middlewareMode: true, fs: {
          deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/asset_*.blob', ...privateUploads,
            '**/*.db', '**/*.db-wal', '**/*.db-shm', '**/*.db-journal', '**/*.ai-key', ...databaseGlobs]
        } },
        appType: 'spa'
      });
      app.use(vite.middlewares);
      viteServer = vite;
    }

    app.use(observability.errorHandler);
    const server = app.listen(port, listenHost);
    // Node allows five minutes for a whole request by default, too short for a
    // large import over a slow connection. bodyDeadline() holds other requests to
    // less, and imports also time out when they stall.
    server.requestTimeout = bodyTimes.upload;
    observability.observeEventLoop(server);
    server.once('listening', () => {
      appInfo.markLive();
      historyMaintenance = startHistoryMaintenance(dbPath);
      server.once('close', () => historyMaintenance.close());
      console.log(`${brand.name} Mind Map Server running at http://localhost:${server.address().port}`);
      if (viteServer && host === undefined) console.log('This is the development server, which only this computer can reach. Run `npm run build` first to serve other computers.');
    });
    const cleanup = setInterval(() => {
      try { assetStore.maintenance(); } catch (error) { console.error('Asset cleanup will retry:', error.message); }
    }, 60_000);
    cleanup.unref();
    server.on('close', () => { clearInterval(cleanup); viteServer?.close(); });

    // Do not resolve startup (or record a deployment) until the socket is ready.
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    }).catch(async (error) => {
      clearInterval(cleanup);
      await viteServer?.close();
      throw error;
    });
    return server;
  }

  return { app, serve };
}

// Opens the database at TURBO_DB_PATH unless given one, and closes a database
// it opened when the server closes. The returned server is listening. release
// describes the running image (read from the checkout unless given); host, port
// and accessKey are as for createApp() and serve().
async function startServer({ db, release = appInfoModule.loadRelease(), host, port, accessKey } = {}) {
  const database = db ?? createDatabase(databasePath(), { release });
  const closeDatabase = () => {
    if (db) return;
    try { database.close(); } catch (error) { console.error('Failed to close database cleanly:', error); }
  };
  try {
    const server = await createApp({ db: database, release, accessKey }).serve({ host, port });
    server.once('close', closeDatabase);
    return server;
  } catch (error) {
    closeDatabase();
    throw error;
  }
}

if (require.main === module) {
  startServer()
    .then((server) => {
      let shuttingDown = false;
      const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`Received ${signal}; shutting down.`);
        const forceExit = setTimeout(() => process.exit(1), 10000);
        forceExit.unref();
        server.close(() => {
          clearTimeout(forceExit);
          process.exit(0);
        });
      };
      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error(`Failed to start ${brand.name}:`, err);
      process.exit(1);
    });
}

module.exports = { createApp, startServer };
