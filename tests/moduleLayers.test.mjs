import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';

// The server's layers, top to bottom, as described in docs/architecture.md.
// A module may require modules in its own layer or a lower one.
const LAYERS = [
  ['entry points', ['index', 'db', 'transferWorker']],
  ['HTTP', ['graphRoutes', 'projectReply', 'assetRoutes', 'transferRoutes', 'templateRoutes', 'workspaceRoutes', 'accountRoutes', 'authRoutes',
    'aiRoutes']],
  ['services', ['graphService', 'assets', 'assetCopies', 'thumbnails', 'projectTransfer', 'stagedImports', 'aiStore', 'seed', 'templates',
    'historyMaintenance']],
  ['domain and data', ['projects', 'projectSearch', 'history', 'historyRetention', 'hierarchy', 'tours', 'tasks', 'images', 'nodeMutations',
    'requestBudget', 'textLimits', 'opml', 'fileKinds', 'markdownExport', 'notesExport', 'transferNotices', 'aiRequests', 'webSearch', 'nodeRecords', 'edgeChanges', 'parentOrder', 'historyFingerprint',
    'derivedSchema', 'noteMigrations']],
  ['infrastructure', ['transaction', 'schema', 'migrations', 'routeErrors', 'observability', 'publicData', 'requestBodies', 'rateLimit', 'limiter',
    'ids', 'sessions', 'settings', 'passwords', 'passwordReset', 'durableFiles', 'assetFiles', 'uploadsFolder', 'assetAccess', 'backupLock', 'backups', 'transferJobs',
    'aiKeys', 'aiTransport', 'appInfo', 'startupErrors', 'transferFiles']],
];

const directory = new URL('../server/', import.meta.url);
const modules = readdirSync(directory).filter((name) => name.endsWith('.js')).map((name) => name.slice(0, -3));
const layerOf = new Map(LAYERS.flatMap(([, names], index) => names.map((name) => [name, index])));

test('every server module belongs to a layer', () => {
  const unassigned = modules.filter((name) => !layerOf.has(name));
  assert.deepEqual(unassigned, [], 'Add each new server module to a layer here and in docs/architecture.md.');
  assert.deepEqual([...layerOf.keys()].filter((name) => !modules.includes(name)), [], 'Remove deleted modules from the layers.');
});

test('server modules require only their own or lower layers', () => {
  const violations = [];
  for (const name of modules) {
    const source = readFileSync(new URL(`${name}.js`, directory), 'utf8');
    for (const [, dependency] of source.matchAll(/require\('\.\/([A-Za-z]+)(?:\.js)?'\)/g)) {
      if (layerOf.get(dependency) < layerOf.get(name)) {
        violations.push(`${name} (${LAYERS[layerOf.get(name)][0]}) requires ${dependency} (${LAYERS[layerOf.get(dependency)][0]})`);
      }
    }
  }
  assert.deepEqual(violations, []);
});
