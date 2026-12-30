import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

test('Vite cannot expose uploads through root, @fs, raw or url imports', { timeout: 30000 }, async (t) => {
  // Put this temporary fixture under Vite's otherwise public workspace root to
  // prove the explicit deny rule, rather than relying on an out-of-root block.
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temp = mkdtempSync(join(root, '.turbo-private-test-'));
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/', VITE_DEV: 'true', PORT: '0' });
  const { startServer } = require('../server/index');
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await startServer();
  await new Promise((resolve, reject) => { if (server.listening) resolve(); else { server.once('listening', resolve); server.once('error', reject); } });
  assert.equal(server.address().address, '127.0.0.1', 'other computers cannot reach the development server');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const signup = await fetch(`${origin}/api/auth/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'dev-files', password: 'test-password' }) });
  const { token } = await signup.json();
  const headers = { Authorization: `Bearer ${token}` };
  const settings = await (await fetch(`${origin}/api/ai/config`, { headers })).json();
  const saved = await fetch(`${origin}/api/ai/config`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: settings.revision, configs: settings.configs.map((item) => ({ ...item, apiKey: 'private-ai-key-marker' })) }) });
  assert.equal(saved.status, 200);
  symlinkSync(`${process.env.TURBO_DB_PATH}.ai-key`, join(temp, 'renamed-key.txt'));
  for (const file of ['test.db.ai-key', 'renamed-key.txt']) {
    for (const route of [`/${temp.slice(root.length)}/${file}`, `/@fs/${temp}/${file}`]) {
      for (const suffix of ['', '?raw', '?url', '?import&raw']) {
        const response = await fetch(`${origin}${route}${suffix}`);
        assert.equal(response.status, 403, route + suffix);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
    }
  }
  const maps = await (await fetch(`${origin}/api/maps`, { headers })).json();
  const mapId = maps.maps[0].id;
  const upload = await fetch(`${origin}/api/maps/${mapId}/assets`, { method: 'POST', headers: { ...headers, 'X-File-Name': 'secret.txt' }, body: 'private-file-marker' });
  assert.equal(upload.status, 201);
  const { asset } = await upload.json();
  symlinkSync(join(temp, 'files'), join(temp, 'alias'));
  symlinkSync(join(temp, 'files', `${asset.id}.blob`), join(temp, 'renamed.txt'));
  const relative = `${temp.slice(root.length)}/files/${asset.id}.blob`;
  for (const route of [`/${relative}`, `/@fs/${temp}/files/${asset.id}.blob`,
    `/${temp.slice(root.length)}/alias/${asset.id}.blob`, `/${temp.slice(root.length)}/renamed.txt`]) {
    for (const suffix of ['', '?raw', '?url', '?import&raw']) {
      const response = await fetch(`${origin}${route}${suffix}`);
      const body = await response.text();
      assert.equal(response.status, 403, `${route}${suffix}`);
      assert.equal(body.includes('private-file-marker'), false);
    }
  }
  assert.equal((await fetch(`${origin}${asset.download_url}`)).status, 401);
  const authorized = await fetch(`${origin}${asset.download_url}`, { headers });
  assert.equal(authorized.status, 200);
  assert.equal(await authorized.text(), 'private-file-marker');
});
