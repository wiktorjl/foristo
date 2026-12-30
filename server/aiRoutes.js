const express = require('express');
const { createLimiter } = require('./limiter');
const { createRateLimiter } = require('./rateLimit');
const { sendToProvider } = require('./aiTransport');
const { sendError } = require('./routeErrors');
const { badRequest, httpError, notFound } = require('../shared/errors.mjs');
const { parseRequest, providerRequest, result } = require('./aiRequests');
const { searchQuery, searchWeb } = require('./webSearch');
const { AI_AUDIO_MAX_BYTES, AI_JSON_MAX_BYTES, withoutWebResults } = require('../shared/ai.mjs');
const { brand } = require('../shared/branding.mjs');

// Handling an upload takes several times its size in memory. Ordinary voice
// notes (ten minutes is about 5 MB) all run at once; larger files take turns,
// unread until then, so uploads cannot exhaust a small server.
const LARGE_UPLOAD_BYTES = 6 * 1024 * 1024;
const LARGE_UPLOADS_AT_ONCE = 1;
// An API key this long cannot be an ordinary word in an answer.
const SECRET_LENGTH = 16;
const SEARCH_TIMEOUT_MS = 20000;

const redactWith = (hide, value) => typeof value === 'string' ? hide(value)
  : Array.isArray(value) ? value.map((item) => redactWith(hide, item))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [hide(key), redactWith(hide, item)])) : value;
const redactReply = (hide, text) => {
  try { return JSON.stringify(redactWith(hide, JSON.parse(text))); } catch { return hide(text); }
};

module.exports = function aiRoutes({ authenticate, store }) {
  const router = express.Router();
  const limiter = createRateLimiter();
  const searchLimiter = createRateLimiter();
  const active = new Map();
  let totalActive = 0;
  const largeUpload = createLimiter(LARGE_UPLOADS_AT_ONCE);
  // Endpoints and models that refused JSON mode, asked in plain text since.
  const withoutJsonMode = new Set();
  const timeoutMs = Number(process.env.TURBO_AI_TIMEOUT_MS || 120000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300000) throw new Error('TURBO_AI_TIMEOUT_MS must be an integer from 100 to 300000.');

  router.use('/api/ai', authenticate, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Admission precedes buffering, including multipart uploads. It is released
  // on every parser error and client disconnect as well as normal completion.
  router.post('/api/ai/requests', (req, res, next) => {
    const userId = req.user.id;
    const limit = limiter.consume(userId, 30, 60000);
    if (!limit.allowed) return res.status(429).set('Retry-After', String(limit.retryAfterSec)).json({ error: 'Too many AI requests. Try again in a minute.' });
    if ((active.get(userId) || 0) >= 2 || totalActive >= 8) return res.status(429).set('Retry-After', '5').json({ error: 'AI requests are already in progress. Wait for one to finish.' });
    active.set(userId, (active.get(userId) || 0) + 1);
    totalActive++;
    let released = false;
    req.releaseAI = () => {
      if (released) return;
      released = true;
      totalActive--;
      const count = active.get(userId) - 1;
      if (count) active.set(userId, count); else active.delete(userId);
    };
    res.once('close', req.releaseAI);
    req.allowBodyTime?.('upload');
    next();
  });
  router.post('/api/ai/requests', (req, res, next) => {
    if (!req.is('multipart/form-data') || Number(req.headers['content-length']) <= LARGE_UPLOAD_BYTES) return next();
    void largeUpload(() => new Promise((done) => {
      if (req.aborted || res.destroyed) return done();
      res.once('close', done);
      next();
    }));
  });
  // The provider deadline starts once the input is here, so an upload that
  // stops arriving must give its place back on its own.
  router.post('/api/ai/requests', (req, res, next) => {
    let received = req.socket.bytesRead;
    const watch = setInterval(() => {
      if (req.complete || res.headersSent) return clearInterval(watch);
      if (req.socket.bytesRead !== received) { received = req.socket.bytesRead; return; }
      clearInterval(watch);
      res.status(408).set('Connection', 'close').json({ error: 'The upload stopped before it was complete. Check your connection and try again.' });
    }, Math.min(timeoutMs, 30000));
    res.once('close', () => clearInterval(watch));
    next();
  }, express.raw({ type: 'multipart/form-data', limit: AI_AUDIO_MAX_BYTES + 131072 }));
  router.use('/api/ai', express.json({ limit: AI_JSON_MAX_BYTES }));
  router.get('/api/ai/config', (req, res) => res.json(store.publicSettings(req.user.id)));
  router.put('/api/ai/config', (req, res) => res.json(store.save(req.user.id, req.body || {})));
  router.get('/api/ai/requests', (req, res) => {
    const before = req.query.before === undefined ? null : Number(req.query.before);
    if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw badRequest('Invalid request history cursor.');
    res.json(store.list(req.user.id, before));
  });
  router.get('/api/ai/requests/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw notFound('AI request not found.');
    res.json({ request: store.detail(req.user.id, id) });
  });
  router.post('/api/ai/requests', async (req, res) => {
    const controller = new AbortController();
    const disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    if (req.aborted || res.destroyed) controller.abort();
    let requestId, reply, timedOut = false;
    let started = Date.now();
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    // Provider errors can echo credentials. Never persist or return them.
    let hideKey = (value) => value;
    try {
      const request = await parseRequest(req);
      const config = store.resolve(req.user.id, request.type === 'voice' ? 'voice' : request.level);
      if (config.apiKey) hideKey = (value) => value.split(config.apiKey).join('[REDACTED]');
      // A short placeholder key such as "test" is also an ordinary word, which
      // must survive in what the user wrote and in the answer.
      const hideSecret = config.apiKey.length >= SECRET_LENGTH ? hideKey : (value) => value;
      const send = async () => {
        reply = requestId = undefined;
        const outbound = await providerRequest(request, config);
        controller.signal.throwIfAborted();
        started = Date.now();
        requestId = store.begin(req.user.id, config, { ...request, label: hideSecret(request.label), request: redactWith((value) => withoutWebResults(hideSecret(value)), outbound.audit) });
        reply = await sendToProvider(new URL(`${config.baseUrl}${outbound.path}`), {
          body: outbound.body, signal: controller.signal,
          headers: { 'Content-Type': outbound.contentType, Accept: 'application/json',
            ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
        });
      };
      // JSON mode is optional in OpenAI-compatible servers, and the prompts ask
      // for JSON anyway. A refused request produced nothing, so it is safe to
      // send once more without it.
      const target = `${config.baseUrl} ${config.model}`;
      const jsonMode = request.body?.response_format?.type === 'json_object';
      if (jsonMode && withoutJsonMode.has(target)) delete request.body.response_format;
      await send();
      if (jsonMode && request.body.response_format && [400, 422].includes(reply.status)) {
        store.finish(req.user.id, requestId, { status: 'failed', response: redactReply(hideKey, reply.text), durationMs: Date.now() - started,
          error: `The AI provider rejected JSON mode (HTTP ${reply.status}). ${brand.name} asked again without it.` });
        delete request.body.response_format;
        await send();
        if (reply.status >= 200 && reply.status < 300) {
          if (withoutJsonMode.size >= 1000) withoutJsonMode.clear();
          withoutJsonMode.add(target);
        }
      }
      if (reply.status < 200 || reply.status >= 300) {
        throw httpError(502, reply.status >= 300 && reply.status < 400
          ? 'The AI endpoint redirected the request. Set its final API base URL; redirects are not followed.'
          : `The AI provider rejected the request (HTTP ${reply.status}). Check the model, credentials and provider quota.`);
      }
      const response = redactReply(hideSecret, reply.text);
      const output = result(request, response);
      store.finish(req.user.id, requestId, { status: 'succeeded', response, durationMs: Date.now() - started });
      res.json({ requestId, type: request.type, level: request.level, ...output });
    } catch (error) {
      const status = timedOut ? 'timed_out' : controller.signal.aborted ? 'cancelled' : 'failed';
      const message = timedOut ? 'The AI request timed out. Review request history before trying again.'
        : controller.signal.aborted ? 'The AI request was cancelled.'
          : error.status ? hideKey(error.message) : 'Could not reach the AI provider. Check the endpoint and try again.';
      if (requestId) store.finish(req.user.id, requestId, { status, response: reply && redactReply(hideKey, reply.text), error: message, durationMs: Date.now() - started });
      if (!res.destroyed) res.status(timedOut ? 504 : error.status || 502).json({ error: message, code: error.status ? error.code : undefined, requestId });
    } finally {
      clearTimeout(timeout);
      res.removeListener('close', disconnected);
      req.releaseAI();
    }
  });
  // One web search, which the user approved word for word. History keeps what
  // was sent, but not what was found.
  router.post('/api/ai/web-search', async (req, res) => {
    const userId = req.user.id;
    const limit = searchLimiter.consume(userId, 20, 60000);
    if (!limit.allowed) return res.status(429).set('Retry-After', String(limit.retryAfterSec)).json({ error: 'Too many web searches. Try again in a minute.' });
    const query = searchQuery(req.body?.query);
    const service = store.resolveSearch(userId);
    const controller = new AbortController();
    const disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, Math.min(timeoutMs, SEARCH_TIMEOUT_MS));
    const started = Date.now();
    const requestId = store.begin(userId, service, { type: 'search', level: null, label: 'Lena · web search', request: { query } });
    try {
      const results = await searchWeb(query, { apiKey: service.apiKey, signal: controller.signal });
      store.finish(userId, requestId, { status: 'succeeded', durationMs: Date.now() - started });
      res.json({ requestId, results });
    } catch (error) {
      const status = timedOut ? 'timed_out' : controller.signal.aborted ? 'cancelled' : 'failed';
      const message = timedOut ? 'The web search took too long.' : controller.signal.aborted ? 'The web search was cancelled.'
        : error.status ? error.message : 'Could not reach Brave Search. Check the server\'s internet connection and try again.';
      store.finish(userId, requestId, { status, error: message, durationMs: Date.now() - started });
      if (!res.destroyed) res.status(timedOut ? 504 : error.status || 502).json({ error: message, requestId });
    } finally {
      clearTimeout(timeout);
      res.removeListener('close', disconnected);
    }
  });
  router.use('/api/ai', (error, req, res, next) => {
    if (res.headersSent) return next(error);
    // Parser messages can quote the private request body.
    const unreadable = error.type === 'entity.too.large' ? httpError(413, 'AI input exceeds the upload or text limit.')
      : error.type === 'entity.parse.failed' ? badRequest('Invalid JSON request.') : null;
    // In the AI API a reply's requestId names an entry in the request history.
    sendError(req, res, unreadable || error, { message: 'AI settings are unavailable. Please try again.', includeRequestId: false });
  });
  return router;
};
