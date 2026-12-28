const fs = require('node:fs');
const path = require('node:path');

const frontendRoots = ['dist', 'public'].map((name) => path.resolve(__dirname, '..', name));
const within = (file, directory) => file === directory || file.startsWith(`${directory}${path.sep}`);

// Resolve existing ancestors too: the upload directory may not exist yet, and a
// frontend root (or one of its parents) can itself be a deployment symlink.
function physicalPath(filename) {
  try { return fs.realpathSync(filename); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(filename);
    if (parent === filename) throw error;
    return path.join(physicalPath(parent), path.basename(filename));
  }
}
function privateDirectory(directory, roots = frontendRoots) {
  const physical = physicalPath(directory);
  for (const root of roots) {
    if (within(physical, physicalPath(root))) throw new Error('TURBO_ASSET_DIR must be outside frontend dist/ and public/ directories, including symlink targets.');
  }
  return physical;
}
function assertPublicFile(filename, directory) {
  if ([directory].flat().some((root) => within(physicalPath(filename), physicalPath(root)))) {
    throw new Error('Frontend files must not alias private uploaded files.');
  }
}

function requestFilePaths(currentUrl, base) {
  // Vite HTML/transform handling strips both query and fragment. Its static
  // server's URL parser strips only the query, and absolute-form requests also
  // pass through WHATWG URL parsing. Preserve each pathname interpretation.
  const rawPaths = new Set([currentUrl.split(/[?#]/, 1)[0], currentUrl.split('?', 1)[0],
    new URL(currentUrl, 'http://turbo.invalid').pathname]);
  // Vite strips its raw configured base before the file server decodes the
  // remaining pathname. Expand that order too, including escaped base segments.
  if (base !== '/') for (const raw of [...rawPaths]) {
    if (raw.startsWith(base)) rawPaths.add(`/${raw.slice(base.length)}`);
  }
  const paths = new Set();
  for (const raw of rawPaths) {
    // sirv/public/static serving uses decodeURI (reserved escapes stay literal);
    // HTML, filesystem and Express paths may use decodeURIComponent. Checking
    // only the latter misses literal filenames such as leak%23.txt. Decode each
    // original pathname once, without recursively decoding percent-literal names.
    paths.add(raw);
    paths.add(decodeURI(raw));
    paths.add(decodeURIComponent(raw));
  }
  if (base !== '/') for (const pathname of [...paths]) {
    if (pathname.startsWith(base)) paths.add(`/${pathname.slice(base.length)}`);
  }
  return paths;
}

// SQLite keeps the main database plus WAL/SHM/journal sidecars in the workspace.
// Every one of them contains session tokens, password hashes and project content.
function sqliteFiles(databasePath) {
  return [databasePath, `${databasePath}-wal`, `${databasePath}-shm`, `${databasePath}-journal`];
}

// Run before every frontend server, including Vite. Checking the requested file's
// real path also catches renamed file symlinks and directory aliases added after
// startup; filename-only filters cannot protect those aliases.
function guardPrivateFiles(directory, roots = [...frontendRoots, path.resolve(__dirname, '..')], base = '/', protectedFiles = []) {
  const privateRoots = [directory].flat().map(physicalPath);
  const protectedPaths = new Set(protectedFiles.map(physicalPath));
  const blocked = (target) => {
    const physical = physicalPath(target);
    return privateRoots.some((root) => within(physical, root)) || protectedPaths.has(physical);
  };
  return (req, res, next) => {
    try {
      // Read the current URL, including rewrites made by Vite. This middleware
      // also runs on plain Connect requests, where Express's req.path is absent.
      const currentUrl = req.url || '/';
      const paths = requestFilePaths(currentUrl, base);
      const candidates = [...paths].flatMap((url) => {
        const files = roots.map((root) => path.resolve(root, url.startsWith('/') ? `.${url}` : `./${url}`));
        if (url.startsWith('/@fs/')) files.push(path.resolve('/', url.slice(5)));
        return files;
      });
      for (const candidate of candidates) {
        const targets = [candidate];
        try {
          if (fs.statSync(candidate).isDirectory()) {
            // sirv with extensions: [] also tries directory/index, even without
            // a trailing slash. Express's directory index is index.html.
            targets.push(path.join(candidate, 'index'), path.join(candidate, 'index.html'));
          }
        } catch (error) {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        }
        for (const target of targets) {
          if (blocked(target)) {
            return res.status(403).set('Cache-Control', 'no-store').json({ error: 'Private files require an authenticated request.' });
          }
        }
      }
      next();
    } catch (error) {
      // A path we cannot resolve safely must never fall through to a file server.
      res.status(error instanceof URIError ? 400 : 403).set('Cache-Control', 'no-store').json({ error: 'File path is unavailable.' });
    }
  };
}

function vitePrivateFiles(directory, protectedFiles = []) {
  return {
    name: 'turbo-private-upload-access',
    enforce: 'post',
    configureServer(server) {
      const roots = [server.config.root, server.config.publicDir].filter(Boolean);
      const guard = guardPrivateFiles(directory, roots, server.config.base, protectedFiles);
      // Protect direct requests against Vite's actual configured roots, which
      // may differ from the application directory or be deployment symlinks.
      server.middlewares.use(guard);
      // Vite's configureServer post hook runs after htmlFallbackMiddleware and
      // before indexHtmlMiddleware reads the resolved file. Inspect that target
      // for every request, including directory indexes and SPA fallback rewrites.
      return () => server.middlewares.use(guard);
    }
  };
}
module.exports = { privateDirectory, guardPrivateFiles, assertPublicFile, vitePrivateFiles, sqliteFiles };
