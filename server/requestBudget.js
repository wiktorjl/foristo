const { createRateLimiter } = require('./rateLimit');
const { httpError } = require('../shared/errors.mjs');
const limits = createRateLimiter();

function positiveSetting(name, fallback) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`${name} must be a positive integer.`);
  return number;
}
const requestLimit = positiveSetting('TURBO_REQUESTS_PER_MINUTE', 1200);
const transferLimit = positiveSetting('TURBO_TRANSFERS_PER_MINUTE', 30);
const projectLimit = positiveSetting('TURBO_ACCOUNT_PROJECT_LIMIT', 200);

function admitRequest(req, res) {
  const transfer = /\/api\/maps(?:\/import|\/[^/]+\/export)\/?$/i.test(req.path);
  const budget = limits.consume(`${transfer ? 'transfer' : 'request'}:${req.user.id}`, transfer ? transferLimit : requestLimit, 60_000);
  if (budget.allowed) return true;
  res.setHeader('Retry-After', String(budget.retryAfterSec));
  res.status(429).json({ error: 'Your account has sent too many requests. Please retry shortly.', requestId: req.requestId });
  return false;
}

function assertProjectBudget(db, userId) {
  if (db.prepare('SELECT COUNT(*) AS count FROM maps WHERE user_id = ?').get(userId).count >= projectLimit) {
    throw httpError(413, `Your account can hold at most ${projectLimit} projects. Delete a project before creating another.`);
  }
}
module.exports = { admitRequest, assertProjectBudget };
