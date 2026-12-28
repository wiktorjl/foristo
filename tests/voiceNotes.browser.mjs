import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserName, launchBrowser } from './helpers/browser.mjs';
import { waitFor } from './helpers/waitFor.mjs';
import { openProjectAction } from './helpers/projectActions.mjs';
import { getDetailNotesValue } from './helpers/detailTools.mjs';
import { retrySaving } from './helpers/retrySaving.mjs';

const require = createRequire(import.meta.url);
test('voice notes record, review, retry and save safely on desktop and mobile', { timeout: 240_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'turbo-voice-ui-'));
  const received = [], held = [];
  let providerMode = 'success';
  const reply = (res, text = 'A transcribed thought.') => res.end(JSON.stringify({ text }));
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    const audio = form.get('file');
    received.push({ url: req.url, model: form.get('model'), type: audio.type, name: audio.name, bytes: Buffer.from(await audio.arrayBuffer()) });
    res.setHeader('Content-Type', 'application/json');
    if (providerMode === 'hold') { held.push(res); return; }
    if (providerMode === 'failure') { res.writeHead(503); res.end('{"error":"Unavailable"}'); return; }
    reply(res, providerMode === 'empty' ? '  ' : undefined);
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${provider.address().port}`;
  Object.assign(process.env, { TURBO_DB_PATH: join(temp, 'test.db'), TURBO_ASSET_DIR: join(temp, 'files'),
    TURBO_SEED_DEMO: '0', TURBO_BASE_PATH: '/turbo/', TURBO_AI_ALLOWED_ORIGINS: endpoint, VITE_DEV: 'false', PORT: '0' });
  let browser, server;
  t.after(async () => {
    await browser?.close();
    held.forEach((res) => res.destroy());
    if (server) await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    rmSync(temp, { recursive: true, force: true });
  });
  server = await require('../server/index').startServer();
  browser = await launchBrowser(browserName === 'chromium'
    ? { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }
    : { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } });
  const context = await browser.newContext({ baseURL: `http://localhost:${server.address().port}`, viewport: { width: 1440, height: 1000 } });
  const { token } = await (await context.request.post('/turbo/api/auth/signup', { data: { username: 'voice-browser', password: 'test-password' } })).json();
  const headers = { Authorization: `Bearer ${token}` };
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`/turbo/api${path}`, { method, headers, data });
    assert.ok(response.ok(), `${method} ${path}: ${await response.text()}`);
    return response.json();
  };
  const { map } = await api('POST', '/maps', { title: 'Voice capture' });
  const { node } = await api('POST', `/maps/${map.id}/nodes`, { label: 'Spoken ideas', description: 'Existing notes.', parentNodeId: map.root_node_id, x: 300, y: 0 });
  await api('PUT', `/maps/${map.id}/nodes/${node.id}`, { description: 'Existing notes.', detail_view_mode: 'raw' });
  const graph = () => api('GET', `/maps/${map.id}`);
  const savedNode = async () => (await graph()).nodes.find((item) => item.id === node.id);
  const savedDescription = (value) => waitFor(async () => (await savedNode()).description === value);
  await context.addInitScript((token) => {
    localStorage.setItem('turbo_auth_token', token);
    // Playwright's WebKit has no recorder or microphone. These stand in for
    // them and record MP4, as Safari does; everything else is the real page.
    class Source extends EventTarget {
      dispatchEvent(event) { this[`on${event.type}`]?.(event); return super.dispatchEvent(event); }
    }
    if (typeof MediaRecorder === 'undefined') {
      window.MediaRecorder = class extends Source {
        static isTypeSupported(type) { return type === 'audio/mp4'; }
        state = 'inactive';
        mimeType = 'audio/mp4';
        emit() { this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['sound ']) })); }
        start() { this.state = 'recording'; this.timer = setInterval(() => this.emit(), 100); }
        pause() { this.state = 'paused'; clearInterval(this.timer); }
        stop() {
          this.state = 'inactive';
          clearInterval(this.timer);
          setTimeout(() => { this.emit(); this.dispatchEvent(new Event('stop')); }, 10);
        }
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const track = Object.assign(new Source(), { readyState: 'live', stop() { this.readyState = 'ended'; } });
        return { getTracks: () => [track] };
      };
    }
    const nativeGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const NativeRecorder = window.MediaRecorder;
    window.voiceTest = { streams: [], recorders: [], micCalls: 0, micError: null, holdPermission: false, offset: 0, NativeRecorder };
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const state = window.voiceTest;
      state.micCalls++;
      if (state.micError) throw new DOMException('Microphone unavailable', state.micError);
      if (state.holdPermission) await new Promise((resolve) => { state.grantPermission = resolve; });
      const stream = await nativeGetUserMedia(constraints);
      state.streams.push(stream);
      return stream;
    };
    window.MediaRecorder = class extends NativeRecorder {
      constructor(...args) {
        super(...args);
        window.voiceTest.recorders.push(this);
        this.chunksSeen = 0;
        this.addEventListener('dataavailable', (event) => { if (event.data.size) this.chunksSeen++; });
      }
    };
    const now = Date.now;
    Date.now = () => now() + window.voiceTest.offset;
  }, token);
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/turbo/');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = () => page.getByRole('dialog', { name: 'Voice note', exact: true });
  const open = async () => {
    await button('Add voice note').click();
    await dialog().waitFor();
  };
  const start = async () => {
    await button('Start recording').click();
    await button('Stop recording').waitFor();
    await page.waitForFunction(() => window.voiceTest.recorders.at(-1)?.chunksSeen > 0);
  };
  const record = async () => { await start(); await button('Stop recording').click(); };
  const allStopped = () => page.waitForFunction(() => window.voiceTest.streams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended')));
  const confirmation = () => page.getByRole('alertdialog', { name: 'Discard this voice note?', exact: true });
  const transcript = () => dialog().getByLabel('Transcript — edit before adding', { exact: true });
  const screenshot = async (name) => {
    if (!process.env.TURBO_SCREENSHOT_DIR) return;
    mkdirSync(process.env.TURBO_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.TURBO_SCREENSHOT_DIR, `voice-${name}.png`), animations: 'disabled' });
  };
  await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();

  await t.test('voice capture is directly reachable without opening Media in every detail layout', async () => {
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
      await page.setViewportSize(size);
      for (const maximized of size.width === 1440 ? [false, true] : [false]) {
        if (maximized) await button('Maximize detail view').click();
        const details = page.locator('.detail-drawer');
        assert.equal(await details.locator('#detail-tools').isVisible(), false);
        assert.equal(await button('Add voice note').isVisible(), true);
        assert.equal(await details.locator('.detail-drawer-header').evaluate((element) => element.scrollWidth > element.clientWidth), false);
        await screenshot(`entry-${size.width}${maximized ? '-maximized' : ''}`);
        await button('Add voice note').press('Enter');
        await dialog().waitFor();
        await button('Configure transcription').waitFor();
        assert.equal(await page.evaluate(() => window.voiceTest.micCalls), 0);
        await page.keyboard.press('Escape');
        await dialog().waitFor({ state: 'detached' });
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Add voice note');
        assert.equal(await details.locator('#detail-tools').isVisible(), false);
        if (maximized) await button('Restore detail view').click();
      }
    }
  });

  await t.test('configuration and browser support are checked without requesting the microphone', async () => {
    await open();
    await dialog().getByRole('alert').filter({ hasText: 'Configure Voice transcription' }).waitFor();
    assert.equal(await button('Start recording').count(), 0);
    assert.equal(await dialog().getByText('Ready to record', { exact: true }).count(), 0);
    await button('Configure transcription').click();
    await dialog().waitFor({ state: 'detached' });
    const aiSettings = page.getByRole('dialog', { name: 'AI models & requests', exact: true });
    await aiSettings.getByRole('group', { name: 'Voice transcription', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.voiceTest.micCalls), 0);
    await page.keyboard.press('Escape');
    await aiSettings.waitFor({ state: 'detached' });
    assert.equal(await button('Close detail view').isVisible(), true);
    const config = await api('GET', '/ai/config');
    await api('PUT', '/ai/config', { expectedRevision: config.revision, configs: config.configs.map((item) => item.id === 'voice'
      ? { ...item, baseUrl: `${endpoint}/v1` } : item) });
    await page.route('**/api/ai/config', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Settings unavailable"}' }));
    await open();
    await dialog().getByRole('alert').filter({ hasText: 'Settings unavailable' }).waitFor();
    await page.unroute('**/api/ai/config');
    await button('Check settings again').click();
    await button('Start recording').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.voice-primary')?.disabled);
    await button('Cancel').click();
    await page.evaluate(() => { window.voiceTest.SupportedRecorder = window.MediaRecorder; window.MediaRecorder = undefined; });
    await open();
    await dialog().getByRole('alert').filter({ hasText: 'does not support microphone recording' }).waitFor();
    assert.equal(await button('Start recording').count(), 0);
    await dialog().getByText('Recording unavailable', { exact: true }).waitFor();
    await button('Cancel').click();
    await page.evaluate(() => { window.MediaRecorder = window.voiceTest.SupportedRecorder; });
    await page.evaluate(() => {
      window.voiceTest.secureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    });
    await open();
    await dialog().getByRole('alert').filter({ hasText: 'requires HTTPS or localhost' }).waitFor();
    assert.equal(await button('Start recording').count(), 0);
    await button('Cancel').click();
    await page.evaluate(() => Object.defineProperty(window, 'isSecureContext', window.voiceTest.secureContext));
  });

  await t.test('real browser recording is transcribed and review/re-record do not mutate notes', async () => {
    const before = await graph();
    await open();
    await record();
    await transcript().waitFor();
    assert.equal(await transcript().inputValue(), 'A transcribed thought.');
    assert.equal(received.at(-1).url, '/v1/audio/transcriptions');
    assert.equal(received.at(-1).model, 'faster-whisper-large-v3');
    const type = await page.evaluate(() => window.voiceTest.recorders.at(-1).mimeType.split(';')[0]);
    assert.match(type, /^audio\/(?:webm|mp4|ogg)$/);
    assert.equal(received.at(-1).type, type);
    assert.equal(received.at(-1).name, `voice-note.${type.slice('audio/'.length)}`);
    assert.ok(received.at(-1).bytes.length > 0);
    await allStopped();
    assert.deepEqual(await graph(), before);
    await screenshot('desktop-review');
    await button('Re-record').click();
    await button('Stop recording').waitFor();
    assert.equal(await transcript().count(), 0);
    await button('Cancel').click();
    await allStopped();
    assert.deepEqual(await graph(), before);
  });

  await t.test('confirmed edits use save retry, undo/redo, version restoration and survive reload', async () => {
    const initialVersion = (await graph()).map.version;
    await open(); await record(); await transcript().waitFor();
    await transcript().fill('Edited spoken note.');
    const nodeRoute = `**/api/maps/${map.id}/nodes/${node.id}`;
    await page.route(nodeRoute, (route) => route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Save unavailable"}' }) : route.continue());
    await button('Add to notes').click();
    await dialog().waitFor({ state: 'detached' });
    const combined = 'Existing notes.\n\nEdited spoken note.';
    assert.equal(await getDetailNotesValue(page), combined);
    const alert = page.getByRole('alert').filter({ hasText: 'Some changes' });
    await alert.waitFor();
    assert.equal((await savedNode()).description, 'Existing notes.');
    await page.unroute(nodeRoute);
    await retrySaving(alert);
    await savedDescription(combined);
    const confirmedVersion = (await graph()).map.version;
    await page.getByTestId('hud-undo-btn').click();
    await savedDescription('Existing notes.');
    await page.getByTestId('hud-redo-btn').click();
    await savedDescription(combined);
    await button('Close detail view').click();
    const restore = async (version, description) => {
      await openProjectAction(page, 'Version history');
      const history = page.getByRole('dialog', { name: 'Version history', exact: true });
      await history.getByRole('button', { name: `Select version ${version}`, exact: true }).click();
      await history.getByRole('button', { name: `Restore version ${version}`, exact: true }).click();
      await history.waitFor({ state: 'detached' });
      await savedDescription(description);
    };
    await restore(initialVersion, 'Existing notes.');
    await restore(confirmedVersion, combined);
    await page.reload();
    await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await page.getByRole('radio', { name: 'Live preview', exact: true }).click();
    assert.equal(await getDetailNotesValue(page), combined);
    const history = await api('GET', '/ai/requests');
    assert.ok(history.requests.some((entry) => entry.type === 'voice' && entry.label === 'Node voice note' && entry.status === 'succeeded'));
  });

  await t.test('provider errors retain audio for explicit retry and empty transcripts cannot be confirmed', async () => {
    providerMode = 'failure';
    await open(); await record();
    await dialog().getByRole('alert').filter({ hasText: 'HTTP 503' }).waitFor();
    assert.match(await button('Retry transcription').getAttribute('class'), /voice-primary/);
    await allStopped();
    const count = received.length;
    providerMode = 'success';
    await button('Retry transcription').click();
    await transcript().waitFor();
    assert.equal(received.length, count + 1);
    assert.deepEqual(received.at(-1).bytes, received.at(-2).bytes);
    await transcript().fill(' \n ');
    assert.equal(await button('Add to notes').isEnabled(), false);
    await transcript().fill('Some words. '.repeat(170_000), { timeout: 60_000 }); // WebKit lays this out slowly.
    assert.equal(await button('Add to notes').isEnabled(), false);
    await dialog().getByRole('alert').filter({ hasText: 'Combined notes exceed' }).waitFor();
    await button('Cancel').click();
    providerMode = 'empty';
    await open(); await record();
    await dialog().getByRole('alert').filter({ hasText: 'No speech was recognized' }).waitFor();
    assert.equal(await button('Add to notes').count(), 0);
    await button('Cancel').click();
    providerMode = 'success';
  });

  await t.test('permission denials can recover and late permission grants release the microphone', async () => {
    const count = received.length;
    await page.evaluate(() => { window.voiceTest.micError = 'NotAllowedError'; });
    await open();
    await button('Start recording').click();
    await dialog().getByRole('alert').filter({ hasText: 'Microphone access was blocked' }).waitFor();
    await dialog().getByText('Microphone access blocked', { exact: true }).waitFor();
    assert.equal(await dialog().getByText('Ready to record', { exact: true }).count(), 0);
    await page.evaluate(() => { window.voiceTest.micError = null; window.voiceTest.holdPermission = true; });
    await button('Try microphone again').click();
    await dialog().getByText('Allow microphone access in your browser…', { exact: true }).waitFor();
    await button('Cancel').click();
    const streams = await page.evaluate(() => window.voiceTest.streams.length);
    await page.evaluate(() => window.voiceTest.grantPermission());
    await page.waitForFunction((before) => window.voiceTest.streams.length > before, streams);
    await allStopped();
    assert.equal(received.length, count);
    await page.evaluate(() => { window.voiceTest.holdPermission = false; });
    await open(); await start();
    await page.keyboard.press('Escape');
    await confirmation().getByRole('button', { name: 'Discard', exact: true }).click();
    await allStopped();
    assert.equal(received.length, count);
  });

  await t.test('a stray click, Escape or the close button never discards a recording by itself', async () => {
    await open(); await start();
    const recording = () => page.evaluate(() => window.voiceTest.recorders.at(-1).state);
    const leaving = () => page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(await leaving(), true, 'Closing the page asks first');
    const attempts = [() => page.locator('.voice-backdrop').click({ position: { x: 10, y: 10 } }), () => page.keyboard.press('Escape'), () => button('Close voice note').click()];
    for (const attempt of attempts) {
      await attempt();
      await confirmation().waitFor();
      assert.equal(await recording(), 'recording');
      await page.waitForFunction(() => document.activeElement?.textContent === 'Keep recording');
      if (attempt === attempts[0]) await screenshot('discard');
      // A second stray Escape or click keeps the recording too.
      if (attempt === attempts[0]) await page.locator('.voice-backdrop').click({ position: { x: 10, y: 10 } });
      if (await confirmation().count()) await page.keyboard.press('Escape');
      await confirmation().waitFor({ state: 'detached' });
      assert.equal(await recording(), 'recording');
    }
    await button('Stop recording').click();
    await transcript().waitFor();
    await transcript().fill('Edited words.');
    await page.keyboard.press('Escape');
    await confirmation().getByRole('button', { name: 'Keep it', exact: true }).click();
    assert.equal(await transcript().inputValue(), 'Edited words.');
    await page.keyboard.press('Escape');
    await confirmation().getByRole('button', { name: 'Discard', exact: true }).click();
    await dialog().waitFor({ state: 'detached' });
    await allStopped();
    assert.equal(await leaving(), false);
  });

  await t.test('an interrupted recording keeps what was said', async () => {
    // What a phone call, another app or an unplugged microphone looks like to a page.
    const interruptions = {
      ended: () => window.voiceTest.streams.at(-1).getTracks()[0].dispatchEvent(new Event('ended')),
      error: () => window.voiceTest.recorders.at(-1).dispatchEvent(new Event('error')),
      'error without a stop': () => { const recorder = window.voiceTest.recorders.at(-1); recorder.stop = () => {}; recorder.dispatchEvent(new Event('error')); }
    };
    for (const [name, interrupt] of Object.entries(interruptions)) {
      const count = received.length;
      await open(); await start();
      await page.evaluate(interrupt);
      await transcript().waitFor();
      assert.equal(received.length, count + 1, name);
      assert.ok(received.at(-1).bytes.length > 0, name);
      await dialog().getByText('Everything recorded until then was kept.').waitFor();
      await button('Cancel').click();
      await allStopped();
    }
    await open(); await start();
    await page.evaluate(() => window.voiceTest.streams.at(-1).getTracks()[0].dispatchEvent(new Event('mute')));
    await dialog().getByText('Microphone in use by another app or call').waitFor();
    await page.evaluate(() => window.voiceTest.streams.at(-1).getTracks()[0].dispatchEvent(new Event('unmute')));
    await dialog().getByText('Recording', { exact: true }).waitFor();
    // Some browsers pause the recorder meanwhile; Stop must still work.
    await page.evaluate(() => window.voiceTest.recorders.at(-1).pause());
    await button('Stop recording').click();
    await transcript().waitFor();
    await button('Cancel').click();
  });

  await t.test('every browser recording format reaches the provider intact', async () => {
    for (const [mimeType, type, name] of [['audio/webm; codecs=opus', 'audio/webm', 'voice-note.webm'],
      ['audio/mp4; codecs=mp4a.40.2', 'audio/mp4', 'voice-note.mp4'], ['audio/ogg; codecs=opus', 'audio/ogg', 'voice-note.ogg'],
      ['', 'audio/mp4', 'voice-note.mp4']]) {
      await page.evaluate(({ mimeType, type }) => {
        window.voiceTest.Recorder = window.MediaRecorder;
        window.MediaRecorder = class extends EventTarget {
          static isTypeSupported(value) { return value.split(';')[0] === type; }
          state = 'inactive';
          mimeType = mimeType;
          start() { this.state = 'recording'; setTimeout(() => this.ondataavailable({ data: new Blob([`first ${type} `]) }), 10); }
          stop() { this.state = 'inactive'; setTimeout(() => { this.ondataavailable({ data: new Blob(['last']) }); this.onstop(); }, 10); }
        };
      }, { mimeType, type });
      try {
        await open();
        await button('Start recording').click();
        await button('Stop recording').click();
        await transcript().waitFor();
        assert.deepEqual([received.at(-1).type, received.at(-1).name], [type, name]);
        assert.match(received.at(-1).bytes.toString(), /last$/);
        await button('Cancel').click();
      } finally { await page.evaluate(() => { window.MediaRecorder = window.voiceTest.Recorder; }); }
    }
  });

  await t.test('cancelled transcriptions cannot apply late results or affect a new dialog', async () => {
    const before = await graph();
    providerMode = 'hold';
    await open(); await record();
    await waitFor(() => held.length === 1);
    await dialog().getByRole('status').filter({ hasText: 'Transcribing' }).waitFor();
    await page.getByRole('status').filter({ hasText: 'AI request in progress' }).waitFor();
    await button('Cancel').click();
    await allStopped();
    await open();
    reply(held[0], 'A late result.');
    assert.equal(await transcript().count(), 0);
    assert.deepEqual(await graph(), before);
    await button('Cancel').click();
    providerMode = 'success';
  });

  await t.test('oversized and empty recordings are rejected locally; the duration limit stops recording', async () => {
    const count = received.length;
    await open(); await start();
    await page.evaluate(() => window.voiceTest.recorders.at(-1).ondataavailable({ data: new Blob([new Uint8Array(25 * 1024 * 1024 + 1)]) }));
    await dialog().getByRole('alert').filter({ hasText: 'exceeds 25 MiB' }).waitFor();
    await allStopped();
    assert.equal(received.length, count);
    await button('Start recording').click();
    await button('Stop recording').waitFor();
    await page.evaluate(() => window.voiceTest.recorders.at(-1).onstop());
    await dialog().getByRole('alert').filter({ hasText: 'recording was empty' }).waitFor();
    await allStopped();
    assert.equal(received.length, count);
    await start();
    await page.evaluate(() => { window.voiceTest.offset = 10 * 60 * 1000; });
    await transcript().waitFor();
    await page.evaluate(() => { window.voiceTest.offset = 0; });
    await allStopped();
    assert.equal(received.length, count + 1);
    await button('Cancel').click();
  });

  await t.test('mobile fullscreen, keyboard focus and nested modal dismissal preserve details', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(); await record(); await transcript().waitFor();
    const bounds = await dialog().boundingBox();
    assert.deepEqual(bounds, { x: 0, y: 0, width: 390, height: 844 });
    assert.equal(await dialog().evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await button('Add to notes').focus();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Close voice note');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await button('Add to notes').evaluate((element) => element === document.activeElement), true);
    await screenshot('mobile-review');
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 380 });
      Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 24 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    try {
      assert.deepEqual(await dialog().boundingBox(), { x: 0, y: 24, width: 390, height: 380 });
      const footer = await dialog().locator('.voice-actions').boundingBox();
      assert.ok(footer.y + footer.height <= 404, 'Confirmation stays above the mobile keyboard');
    } finally {
      await page.evaluate(() => { delete visualViewport.height; delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('resize')); });
    }
    await page.keyboard.press('Escape');
    const box = await confirmation().boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
    await screenshot('mobile-discard');
    await confirmation().getByRole('button', { name: 'Discard', exact: true }).click();
    await dialog().waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Add voice note');
    assert.equal(await page.getByRole('dialog', { name: 'Node Detail View', exact: true }).isVisible(), true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await button('Maximize detail view').click();
    await open();
    await page.keyboard.press('Escape');
    assert.equal(await button('Restore detail view').isVisible(), true);
    await open();
    await page.locator('.voice-backdrop').click({ position: { x: 10, y: 10 } });
    await dialog().waitFor({ state: 'detached' });
    assert.equal(await button('Restore detail view').isVisible(), true, 'Backdrop dismissal preserves the maximized parent');
    await button('Restore detail view').click();
  });

  await t.test('unmounting releases an active capture and session changes close review', async () => {
    await open(); await start();
    // Simulate application navigation while a child modal owns focus.
    await page.evaluate(() => document.querySelector('[aria-label="Close detail view"]').click());
    await dialog().waitFor({ state: 'detached' });
    await allStopped();
    await page.locator(`[data-node-id="${node.id}"]`).getByRole('button', { name: 'Open node detail view', exact: true }).click();
    await open(); await record(); await transcript().waitFor();
    const before = await graph();
    await page.evaluate(() => {
      localStorage.setItem('turbo_auth_token', 'a-different-session');
      window.dispatchEvent(new StorageEvent('storage', { key: 'turbo_auth_token' }));
    });
    await dialog().waitFor({ state: 'detached' });
    assert.deepEqual(await graph(), before);
    await allStopped();
  });
  assert.deepEqual(errors, []);
});
