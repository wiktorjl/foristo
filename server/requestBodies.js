// Limits on what a client may send, and for how long, before it is known who
// it is. A route that must read more raises the limit after admission.
const express = require('express');
const { httpError } = require('../shared/errors.mjs');

// The server allows a whole request an hour, which a large upload over a slow
// connection can need. Everything else must arrive much sooner.
const BODY_TIMES = { signIn: 30_000, ordinary: 5 * 60_000, upload: 60 * 60_000 };

const TIMED_OUT = 'HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n';

const sendsBody = (req) => req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;

// Ends requests whose body takes longer than allowed to arrive, also after an
// early reply, while Node still reads the rest of the body. Later middleware may
// call req.allowBodyTime() with a name from times; it counts from that call.
function bodyDeadline(times = BODY_TIMES) {
  return (req, res, next) => {
    if (!sendsBody(req)) return next();
    let timer;
    const expire = () => {
      if (req.complete || req.destroyed) return;
      // Written past res, as Node does for its own time limit: a handler that
      // waits for the body may still use res, and would throw if it was taken.
      if (!res.headersSent) req.socket.write(TIMED_OUT);
      req.socket.destroySoon();
    };
    req.allowBodyTime = (name) => {
      clearTimeout(timer);
      timer = setTimeout(expire, times[name]);
      timer.unref();
    };
    req.once('close', () => clearTimeout(timer));
    req.allowBodyTime('ordinary');
    next();
  };
}

// Express 5 leaves req.body undefined when no JSON body was sent.
function withBody(req, res, next) {
  if (!req.body || typeof req.body !== 'object') req.body = {};
  next();
}

const jsonBody = (limit) => [express.json({ limit }), withBody];

// For routes open to everyone. A body that is too large is refused by its
// declared size, unread; express.json() would first wait for all of it.
function smallJsonBody(limit, time) {
  return [(req, res, next) => {
    if (Number(req.headers['content-length']) > limit) return next(httpError(413, 'The request body is too large.'));
    req.allowBodyTime?.(time);
    next();
  }, ...jsonBody(limit)];
}

module.exports = { BODY_TIMES, bodyDeadline, sendsBody, jsonBody, smallJsonBody };
