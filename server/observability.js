const { randomUUID } = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');

// Text from a user for a log or terminal line: control and formatting characters
// are written out, so the text can neither start a line of its own nor reorder one.
function escapeInvisible(text) {
  return String(text).replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
}

function requestContext({ buildId, logger = console } = {}) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    if (buildId) res.setHeader('X-Turbo-Build-Id', buildId);
    req.logError = (error) => {
      if (req.loggedError === error) return;
      req.loggedError = error;
      const { cause } = error;
      logger.error(JSON.stringify({ event: 'request_error', requestId: req.requestId,
        method: req.method, path: req.path, status: error.status || 500,
        error: error.name || 'Error', code: error.code,
        // Parser errors can contain fragments of a private JSON request body.
        ...(error.status >= 400 && error.status < 500 ? {} : { message: error.message, stack: error.stack }),
        // A reply that wraps a server failure keeps the failure for diagnosis.
        ...(cause instanceof Error ? { cause: { error: cause.name, code: cause.code, message: cause.message, stack: cause.stack } } : {}) }));
    };
    res.once('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      logger.log(JSON.stringify({ event: durationMs > 100 ? 'slow_request' : 'request',
        requestId: req.requestId, method: req.method, path: req.path,
        status: res.statusCode, durationMs: Math.round(durationMs * 10) / 10 }));
    });
    next();
  };
}

function errorHandler(error, req, res, next) {
  req.logError?.(error);
  if (res.headersSent) return next(error);
  const status = error.type === 'entity.too.large' ? 413
    : error.type === 'entity.parse.failed' ? 400
    : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  const message = error.type === 'entity.too.large' ? 'The request body is too large.'
    : error.type === 'entity.parse.failed' ? 'The request body must be valid JSON.'
    : status < 500 ? error.message : 'The request could not be completed. Please retry.';
  res.status(status).json({ error: message, requestId: req.requestId });
}

function observeEventLoop(server, logger = console) {
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  const timer = setInterval(() => {
    logger.log(JSON.stringify({ event: 'event_loop', p95Ms: Math.round(histogram.percentile(95) / 1e5) / 10,
      maxMs: Math.round(histogram.max / 1e5) / 10 }));
    histogram.reset();
  }, 60_000);
  timer.unref();
  server.once('close', () => { clearInterval(timer); histogram.disable(); });
}

module.exports = { escapeInvisible, requestContext, errorHandler, observeEventLoop };
