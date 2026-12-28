const express = require('express');
const { createHash } = require('node:crypto');
const { createRateLimiter } = require('./rateLimit');
const { accountStorageBytes } = require('./assets');
const { demoEnabled } = require('./seed');
const { immediateTransaction } = require('./transaction');
const { badRequest, conflict, httpError } = require('../shared/errors.mjs');
const sessionId = (token) => createHash('sha256').update(`public-session:${token}`).digest('hex');

function accountRoutes({ db, store, authenticate, verifyPassword, hashPassword, hashSessionToken, textLimits }) {
  const router = express.Router();
  const limits = createRateLimiter();
  const authorizeChange = async (req) => {
    const budget = limits.consume(req.user.id, 10, 15 * 60_000);
    if (!budget.allowed) throw httpError(429, 'Too many account changes. Try again in a few minutes.');
    const password = req.body.currentPassword;
    if (typeof password !== 'string' || password.length > 1024) throw badRequest('Enter your current password.');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!user || !(await verifyPassword(password, user.password_hash, { urgent: true }))) throw httpError(403, 'The current password is incorrect.');
    // Every visitor knows this password, so none may lock the others out.
    if (demoEnabled() && user.username === 'demo' && password === 'demo') {
      throw httpError(403, 'This is the shared demo account. Its password cannot be changed and it cannot be deleted.');
    }
    return user;
  };
  const stillCurrent = (req, user) => {
    if (!db.prepare('SELECT 1 FROM users u JOIN sessions s ON s.user_id = u.id WHERE u.id = ? AND u.password_hash = ? AND s.token = ?')
      .get(user.id, user.password_hash, hashSessionToken(req.token))) {
      throw conflict('Your account changed. Sign in again before continuing.');
    }
  };
  router.get('/api/account/sessions', authenticate, (req, res) => {
    const current = hashSessionToken(req.token);
    const sessions = db.prepare('SELECT token, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC').all(req.user.id)
      .map((session) => ({ id: sessionId(session.token), createdAt: session.created_at, lastSeenAt: session.last_seen_at, current: session.token === current }));
    const storageBytes = accountStorageBytes(db, req.user.id, { publishedOnly: true });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ sessions, storageBytes, storageLimitBytes: store.config.maxPerAccount,
      textBytes: textLimits.accountBytes(req.user.id), textLimitBytes: textLimits.limits.maxPerAccount, textIncludesHistory: textLimits.limits.countsHistory });
  });
  router.delete('/api/account/sessions/:id', authenticate, (req, res) => {
    const target = db.prepare('SELECT token FROM sessions WHERE user_id = ?').all(req.user.id).find((session) => sessionId(session.token) === req.params.id);
    if (target) db.prepare('DELETE FROM sessions WHERE token = ? AND user_id = ?').run(target.token, req.user.id);
    res.json({ ok: true });
  });
  router.put('/api/account/password', authenticate, async (req, res) => {
    const next = req.body.newPassword;
    if (typeof next !== 'string' || next.length < 8 || next.length > 1024) return res.status(400).json({ error: 'The new password must be between 8 and 1024 characters.' });
    const user = await authorizeChange(req);
    const hash = await hashPassword(next, { urgent: true });
    immediateTransaction(db, () => {
      stillCurrent(req, user);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(user.id, hashSessionToken(req.token));
    });
    res.json({ ok: true });
  });
  router.delete('/api/account', authenticate, async (req, res) => {
    const user = await authorizeChange(req);
    if (req.body.confirmUsername !== user.username) return res.status(400).json({ error: 'Type your username to confirm account deletion.' });
    immediateTransaction(db, () => {
      stillCurrent(req, user);
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    });
    try { store.maintenance(); } catch (error) { req.logError?.(error); }
    res.json({ ok: true });
  });
  return router;
}

module.exports = accountRoutes;
