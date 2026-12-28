import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startApi } from './apiServer.mjs';

const require = createRequire(import.meta.url);

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

// The API on a temporary database, with helpers to build, export and import
// projects as one or more accounts.
export async function startTransferApi(t) {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-transfer-api-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'db.sqlite'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', TURBO_SCRYPT_N: '16384', TURBO_TRANSFERS_PER_MINUTE: '1000' });
  const server = await startApi();
  t.after(async () => { await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const { filePath } = require('../../server/assetFiles');

  async function account(username) {
    const send = (method, path, { body, headers = {} } = {}) => fetch(`${server.origin}/api${path}`, { method, body,
      headers: { Connection: 'close', ...(session ? { Authorization: `Bearer ${session}` } : {}), ...headers } });
    const api = async (method, path, body, status) => {
      const response = await send(method, path, { body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
      const data = await response.json();
      assert.ok(status ? response.status === status : response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
      return data;
    };
    let session;
    const { token, user } = await api('POST', '/auth/signup', { username, password: 'test-password' });
    session = token;
    return { user, token, send, api,
      project: async (title, ideas = []) => {
        const { map } = await api('POST', '/maps', { title, rootLabel: 'Root' });
        for (const idea of ideas) await api('POST', `/maps/${map.id}/nodes`, { parentNodeId: map.root_node_id, ...idea });
        return map;
      },
      upload: async (mapId, name, bytes = PNG) => {
        const response = await send('POST', `/maps/${mapId}/assets`, { body: bytes, headers: { 'X-File-Name': encodeURIComponent(name) } });
        assert.equal(response.status, 201);
        return (await response.json()).asset;
      },
      download: async (mapId, assetId) => {
        const response = await send('GET', `/maps/${mapId}/assets/${assetId}`);
        return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
      },
      exportProject: async (mapId, format = 'opml') => {
        const response = await send('GET', `/maps/${mapId}/export?format=${format}`);
        const text = await response.text();
        assert.equal(response.status, 200, text);
        return { text, notices: JSON.parse(response.headers.get('x-turbo-notices') || '[]') };
      },
      importFile: async (body, { status = 201, id = randomUUID() } = {}) => {
        const response = await send('POST', '/maps/import', { body, headers: { 'Content-Type': 'text/x-opml', 'X-Import-Id': id } });
        const data = await response.json();
        assert.equal(response.status, status, JSON.stringify(data));
        return data;
      }
    };
  }
  return { db: server.db, origin: server.origin, files: process.env.TURBO_ASSET_DIR, account,
    storedFile: (asset) => filePath(process.env.TURBO_ASSET_DIR, asset.id) };
}

export const byLabel = (graph) => Object.fromEntries(graph.nodes.map((node) => [node.label, node]));
