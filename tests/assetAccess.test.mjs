import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const express = require('express');
const { guardPrivateFiles, assertPublicFile } = require('../server/assetAccess');

test('configuration rejects uploads inside physical targets of symlinked dist/public roots', (t) => {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-public-roots-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const server = join(temp, 'app', 'server');
  // A copy of the server, so the upload directory resolves against this app root.
  fs.cpSync(dirname(require.resolve('../server/assets.js')), server, { recursive: true });
  fs.cpSync(dirname(require.resolve('../shared/ideaFields.mjs')), join(dirname(server), 'shared'), { recursive: true });
  fs.cpSync(dirname(require.resolve('../branding/brand.json')), join(dirname(server), 'branding'), { recursive: true });
  const isolatedAssets = require(join(server, 'assets.js'));
  for (const name of ['dist', 'public']) {
    const served = join(temp, `${name}-physical`);
    fs.mkdirSync(served);
    fs.symlinkSync(served, join(dirname(server), name));
    for (const directory of [served, join(served, 'uploads'), join(dirname(server), name, 'uploads')]) {
      assert.throws(() => isolatedAssets.configuration({ TURBO_ASSET_DIR: directory }), /outside frontend/);
    }
  }
});

test('production static serving blocks directory and renamed-file aliases into private uploads', async (t) => {
  const temp = fs.mkdtempSync(join(tmpdir(), 'turbo-static-alias-'));
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const privateFiles = join(temp, 'private');
  const web = join(temp, 'web');
  const publicRoot = join(temp, 'public');
  for (const directory of [privateFiles, web, publicRoot]) fs.mkdirSync(directory);
  const dist = join(temp, 'dist');
  fs.symlinkSync(web, dist);
  const id = `asset_${'a'.repeat(32)}.blob`;
  fs.writeFileSync(join(privateFiles, id), 'private-bytes-marker');
  fs.writeFileSync(join(web, 'index.html'), 'public app');
  const app = express();
  app.use(guardPrivateFiles(privateFiles, [dist, publicRoot]));
  app.use(express.static(dist), express.static(publicRoot));
  // Add aliases after the guard is constructed, including arbitrary filenames.
  for (const root of [web, publicRoot]) {
    fs.symlinkSync(privateFiles, join(root, 'uploads'));
    fs.symlinkSync(join(privateFiles, id), join(root, 'renamed.txt'));
    fs.mkdirSync(join(root, 'folder'));
    fs.symlinkSync(join(privateFiles, id), join(root, 'folder', 'index.html'));
    for (const filename of ['encoded%23.txt', 'encoded%3F.txt', 'literal%.txt', 'literal#.txt', 'literal?.txt']) {
      fs.symlinkSync(join(privateFiles, id), join(root, filename));
    }
  }
  assert.throws(() => assertPublicFile(join(web, 'renamed.txt'), privateFiles), /must not alias/);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await (await fetch(`${origin}/index.html`)).text(), 'public app');
  for (const method of ['GET', 'HEAD']) {
    for (const route of [`/uploads/${id}`, '/renamed.txt', '/folder/', `/uploads/%61sset_${'a'.repeat(32)}.blob`,
      '/encoded%23.txt', '/encoded%2523.txt', '/encoded%3F.txt', '/encoded%253F.txt',
      '/literal%25.txt', '/literal%23.txt', '/literal%3F.txt']) {
      const response = await fetch(`${origin}${route}`, { method });
      assert.equal(response.status, 403);
      assert.equal((await response.text()).includes('private-bytes-marker'), false);
    }
  }
  // Exercise the public server separately, rather than masking it behind dist.
  fs.unlinkSync(join(web, 'uploads'));
  fs.unlinkSync(join(web, 'renamed.txt'));
  for (const route of [`/uploads/${id}`, '/renamed.txt']) {
    const response = await fetch(`${origin}${route}`);
    assert.equal(response.status, 403);
    assert.equal((await response.text()).includes('private-bytes-marker'), false);
  }
  for (const filename of ['encoded%23.txt', 'encoded%3F.txt', 'literal%.txt', 'literal#.txt', 'literal?.txt']) {
    fs.unlinkSync(join(web, filename));
    const response = await fetch(`${origin}/${encodeURIComponent(filename)}`);
    assert.equal(response.status, 403);
    assert.equal((await response.text()).includes('private-bytes-marker'), false);
  }
});
