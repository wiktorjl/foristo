const express = require('express');
const { generateId } = require('./ids');
const { unknownAccountHash } = require('./passwords');
const { escapeInvisible } = require('./observability');
const { authRateLimiter, accountRateLimiter, clientNetwork, createRateLimiter } = require('./rateLimit');
const { admitRequest } = require('./requestBudget');
const { DEMO_USER_ID, demoEnabled, demoHoldsWork, starterProject } = require('./seed');
const { SESSION_TOUCH_MS, makeRoomForSession, sessionCutoffs } = require('./sessions');

module.exports = function createAuth({ db, hashPassword, verifyPassword, isLegacyPasswordHash, generateSessionToken, hashSessionToken, isSignupAllowed, setSignupAllowed, createSeededMap }) {
  const router = express.Router();
  const MAX_USERNAME_LENGTH = 64;
  const MAX_PASSWORD_LENGTH = 1024;
  // Letters of every script and ordinary spaces are fine in a new name; other
  // white space and characters nobody can see could imitate another name or
  // break up a line. Accounts that already have such a name can still sign in.
  const UNSAFE_USERNAME = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}]|[^\S ]/u;

  // --- In-memory rate limiting for auth endpoints ---
  const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
  const clientAddress = (req) => clientNetwork(req.ip || req.socket?.remoteAddress || 'unknown');
  // Usernames that signed in from an address lately. Other people's failed
  // attempts from the same address, such as an office's or a reverse proxy's,
  // do not lock them out, and their password checks go first.
  const RECOGNIZED_MS = 30 * 24 * 60 * 60 * 1000;
  const recognized = createRateLimiter();
  const accountKeyFor = (req, username) => `${clientAddress(req)}:${username.toLowerCase()}`;
  const recognize = (req, username) => recognized.consume(accountKeyFor(req, username), Infinity, RECOGNIZED_MS);
  // Password checks in progress per address, so one client cannot fill the queue.
  const MAX_CHECKS_PER_ADDRESS = 5;
  const checks = new Map();
  // Runs work that hashes a password. A server too busy to do so replies at once
  // with 503, and refund() takes back what the attempt counted.
  async function hashing(req, res, { urgent, refund }, work) {
    const address = clientAddress(req);
    const running = checks.get(address) || 0;
    if (running >= MAX_CHECKS_PER_ADDRESS && !urgent) {
      refund();
      res.setHeader('Retry-After', '3');
      return res.status(429).json({ error: 'Too many sign-ins at the same time. Try again in a few seconds.' });
    }
    checks.set(address, running + 1);
    try {
      return await work({ urgent });
    } catch (error) {
      if (error.code !== 'PASSWORD_CHECKS_BUSY') throw error;
      refund();
      res.setHeader('Retry-After', '3');
      // Not reported as an error: a flood of attempts would fill the log.
      return res.status(error.status).json({ error: error.message });
    } finally {
      if (checks.get(address) > 1) checks.set(address, checks.get(address) - 1);
      else checks.delete(address);
    }
  }
  function rateLimited(res, result, message) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    return res.status(429).json({ error: message });
  }

  function publicUser(user) {
    return { id: user.id, username: user.username, created_at: user.created_at, is_admin: Boolean(user.is_admin) };
  }

  // Verifies a password and transparently upgrades legacy static-salt hashes
  async function checkUserPassword(user, password, queue) {
    if (!user) return verifyPassword(password, unknownAccountHash(), queue);
    if (!(await verifyPassword(password, user.password_hash, queue))) {
      // An older hash is quicker to check; take as long as for other names.
      if (isLegacyPasswordHash(user.password_hash)) await verifyPassword(password, unknownAccountHash(), queue);
      return false;
    }
    if (isLegacyPasswordHash(user.password_hash)) {
      const upgraded = await hashPassword(password, queue);
      if (db.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?').run(upgraded, user.id, user.password_hash).changes) {
        user.password_hash = upgraded;
      } else {
        // Another sign-in may have upgraded this same password while hashing.
        // Verify its committed hash without replacing a concurrent password change.
        const latest = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
        if (!latest || !(await verifyPassword(password, latest.password_hash, queue))) return false;
        user.password_hash = latest.password_hash;
      }
    }
    return Boolean(db.prepare('SELECT 1 FROM users WHERE id = ? AND password_hash = ?').get(user.id, user.password_hash));
  }

  function createSession(userId) {
    const token = generateSessionToken();
    const now = new Date().toISOString();
    makeRoomForSession(db, userId);
    db.prepare('INSERT INTO sessions (token, user_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)').run(
      hashSessionToken(token),
      userId,
      now,
      now
    );
    return token;
  }

  // Authentication middleware verifying the Bearer session token issued at login.
  // (HTTP Basic Auth was removed: the SPA only uses Bearer tokens, and per-request
  // scrypt verification let unauthenticated clients burn CPU on every API call.)
  function authenticate(req, res, next) {
    const authHeader = req.headers.authorization || '';

    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const session = db.prepare(`
          SELECT s.token, s.last_seen_at, u.id, u.username, u.is_admin, u.created_at
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ? AND s.last_seen_at > ? AND s.created_at > ?
        `).get(hashSessionToken(token), ...sessionCutoffs());
        if (session) {
          const now = Date.now();
          if (session.last_seen_at <= new Date(now - SESSION_TOUCH_MS).toISOString()) {
            db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token = ?').run(new Date(now).toISOString(), session.token);
          }
          // Requests with a body come here twice: before the body is read, and
          // in the route, by when the session may have ended. They count once.
          const counted = Boolean(req.user);
          req.user = publicUser(session);
          req.token = token;
          if (!counted && !admitRequest(req, res)) return;
          return next();
        }
      }
    }

    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  // --- Auth & DB Settings Routes ---

  // Cache verification by stored hash so public config reads do not run scrypt
  // repeatedly. An administrator changing/removing the demo account invalidates it.
  // Concurrent reads share the in-flight check, so a burst of unauthenticated
  // requests cannot queue scrypt work ahead of real sign-ins.
  let demoCheck = { hash: undefined, available: Promise.resolve(false) };
  const demoAllowed = () => demoEnabled() || demoHoldsWork(db);
  async function isDemoAvailable() {
    const hash = db.prepare('SELECT password_hash FROM users WHERE username = ?').get('demo')?.password_hash;
    if (hash !== demoCheck.hash) {
      demoCheck = { hash, available: hash ? verifyPassword('demo', hash, { urgent: true }).catch(() => { demoCheck = { hash: undefined, available: Promise.resolve(false) }; return false; }) : Promise.resolve(false) };
    }
    return (await demoCheck.available) && demoAllowed();
  }

  router.get('/api/auth/config', async (req, res) => {
    res.json({ allowSignups: isSignupAllowed(), demoAvailable: await isDemoAvailable() });
  });

  router.put('/api/auth/config', authenticate, (req, res) => {
    if (!req.user.is_admin) {
      return res.status(403).json({ error: 'Only admin accounts can change sign-up settings.' });
    }
    const { allowSignups } = req.body;
    if (typeof allowSignups !== 'boolean') return res.status(400).json({ error: 'allowSignups must be true or false.' });
    const updated = setSignupAllowed(allowSignups);
    res.json({ allowSignups: updated });
  });

  router.post('/api/auth/login', async (req, res) => {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    // Reject oversized names before allocating any per-account rate-limit entry.
    if (username.length > MAX_USERNAME_LENGTH) {
      return res.status(400).json({ error: `Username must be at most ${MAX_USERNAME_LENGTH} characters.` });
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'Password is too long.' });
    }

    // Count per client address first, so a blocked address cannot allocate
    // per-account buckets, then per account to slow password guessing. Only
    // failures count in the end.
    const addressKey = `login:ip:${clientAddress(req)}`;
    const accountKey = accountKeyFor(req, username);
    const urgent = recognized.has(accountKey);
    const perAddress = authRateLimiter.consume(addressKey, 100, SIGN_IN_WINDOW_MS);
    if (!perAddress.allowed && !urgent) {
      return rateLimited(res, perAddress, 'Too many sign-in attempts. Please wait a few minutes and try again.');
    }
    const perAccount = accountRateLimiter.consume(accountKey, 10, SIGN_IN_WINDOW_MS);
    if (!perAccount.allowed) {
      return rateLimited(res, perAccount, 'Too many sign-in attempts. Please wait a few minutes and try again.');
    }
    const refund = () => { authRateLimiter.refund(addressKey); accountRateLimiter.refund(accountKey); };

    return hashing(req, res, { urgent, refund }, async (queue) => {
      const user = db.prepare('SELECT id, username, password_hash, is_admin, created_at FROM users WHERE username = ?').get(username);
      if (!(await checkUserPassword(user, password, queue))) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      if (user.username === 'demo' && password === 'demo' && !demoAllowed()) {
        return res.status(403).json({ error: 'The demo is turned off on this server. Use an account of your own.' });
      }
      refund();
      recognize(req, username);

      const token = createSession(user.id);

      res.json({
        token,
        user: publicUser(user),
        allowSignups: isSignupAllowed()
      });
    });
  });

  router.post('/api/auth/signup', async (req, res) => {
    if (!isSignupAllowed()) {
      return res.status(403).json({
        error: 'New account sign-ups are currently disabled in the database.'
      });
    }

    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || username.length < 2 || username.length > MAX_USERNAME_LENGTH) {
      return res.status(400).json({ error: `Username must be between 2 and ${MAX_USERNAME_LENGTH} characters.` });
    }
    if (UNSAFE_USERNAME.test(username)) {
      return res.status(400).json({ error: 'Username must not contain line breaks or invisible characters.' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      return res.status(400).json({ error: 'Password is too long.' });
    }

    const signupKey = `signup:${clientAddress(req)}`;
    const signupLimit = authRateLimiter.consume(signupKey, 10, 60 * 60 * 1000);
    if (!signupLimit.allowed) {
      return rateLimited(res, signupLimit, 'Too many sign-up attempts. Please try again later.');
    }

    return hashing(req, res, { urgent: false, refund: () => authRateLimiter.refund(signupKey) }, async (queue) => {
      const findUser = () => db.prepare('SELECT id, username, password_hash, is_admin, created_at FROM users WHERE username = ?').get(username);
      // Correct credentials sign the user in directly, so probing sign-ups only
      // confirms a username when the password is already known
      const signInExisting = async (existing) => {
        if (!(await checkUserPassword(existing, password, queue))) return res.status(409).json({ error: 'Username is already taken.' });
        const token = createSession(existing.id);
        return res.json({ token, user: publicUser(existing), allowSignups: isSignupAllowed() });
      };
      const existing = findUser();
      if (existing) return signInExisting(existing);

      const passwordHash = await hashPassword(password, queue);
      // A retried sign-up can create the account while this one hashes.
      const created = findUser();
      if (created) return signInExisting(created);

      const userId = generateId('user');
      const now = new Date().toISOString();
      // On a new server the first person to create an account runs it. Accounts of
      // an existing server without an administrator are never promoted by
      // themselves; the operator does that with scripts/reset-password.mjs.
      db.prepare(`INSERT INTO users (id, username, password_hash, is_admin, created_at)
        SELECT ?, ?, ?, NOT EXISTS (SELECT 1 FROM users WHERE id <> ?), ?`).run(userId, username, passwordHash, DEMO_USER_ID, now);
      const { is_admin } = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(userId);
      if (is_admin) console.log(`The first account, "${escapeInvisible(username)}", is the administrator of this server.`);

      createSeededMap(userId, starterProject(username));

      const token = createSession(userId);
      recognize(req, username);

      res.status(201).json({
        token,
        user: publicUser({ id: userId, username, created_at: now, is_admin }),
        allowSignups: isSignupAllowed()
      });
    });
  });

  router.post('/api/auth/logout', authenticate, (req, res) => {
    if (req.token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(hashSessionToken(req.token));
    }
    res.json({ ok: true });
  });

  router.get('/api/auth/me', authenticate, (req, res) => {
    res.json({
      user: req.user,
      allowSignups: isSignupAllowed()
    });
  });

  return { routes: router, authenticate };
};
