const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { createLimiter } = require('./limiter');
const { httpError } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');
const LEGACY_SALT = 'turbo_mindmap_salt_v1';

function parameters(env = process.env) {
  const N = Number(env.TURBO_SCRYPT_N || 131072);
  const maxmem = Number(env.TURBO_SCRYPT_MAXMEM_BYTES || 256 * 1024 * 1024);
  if (!Number.isSafeInteger(N) || N < 16384 || N > 1048576 || (N & (N - 1)) !== 0) {
    throw new Error('TURBO_SCRYPT_N must be a power of two between 16384 and 1048576.');
  }
  if (!Number.isSafeInteger(maxmem) || maxmem <= 128 * N * 8 || maxmem > 2 ** 32) {
    throw new Error('TURBO_SCRYPT_MAXMEM_BYTES must exceed the scrypt working memory and be at most 4 GiB.');
  }
  return { N, r: 8, p: 1, maxmem };
}

const scrypt = promisify(crypto.scrypt);
// Each hash is made slow on purpose, so attempts beyond a short queue are
// refused at once. Urgent work, for people already known to the server, has a
// queue of its own that guessing cannot fill.
const limitHashing = createLimiter(2, { maxWaiting: 20,
  onFull: () => httpError(503, `${brand.name} is busy with other sign-ins. Try again in a few seconds.`, { code: 'PASSWORD_CHECKS_BUSY' }) });
const derive = (password, salt, options, queue) => limitHashing(() => scrypt(String(password), salt, 32, options), queue);
const encode = (salt, hash, { N, r, p }) => `scrypt$${N}$${r}$${p}$${salt}$${hash.toString('hex')}`;

async function hashPassword(password, queue) {
  const options = parameters();
  const salt = crypto.randomBytes(16).toString('hex');
  return encode(salt, await derive(password, salt, options, queue), options);
}

function hashPasswordSync(password) {
  const options = parameters();
  const salt = crypto.randomBytes(16).toString('hex');
  return encode(salt, crypto.scryptSync(String(password), salt, 32, options), options);
}

function parse(storedHash) {
  const stored = String(storedHash || '');
  if (/^[a-f0-9]{64}$/i.test(stored)) return { salt: LEGACY_SALT, hash: stored, N: 16384, r: 8, p: 1, legacy: true };
  const parts = stored.split('$');
  if (parts[0] !== 'scrypt') return null;
  if (parts.length === 3 && /^[a-f0-9]{32}$/i.test(parts[1]) && /^[a-f0-9]{64}$/i.test(parts[2])) {
    return { salt: parts[1], hash: parts[2], N: 16384, r: 8, p: 1, legacy: true };
  }
  if (parts.length !== 6 || !/^[a-f0-9]{32}$/i.test(parts[4]) || !/^[a-f0-9]{64}$/i.test(parts[5])) return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (!Number.isSafeInteger(N) || N < 16384 || N > 1048576 || (N & (N - 1)) !== 0 || r !== 8 || p !== 1) return null;
  return { N, r, p, salt: parts[4], hash: parts[5], legacy: false };
}

// The key a password must derive to, and how to derive it.
function check(storedHash) {
  const parsed = parse(storedHash);
  if (!parsed) return null;
  const { N, r, p, salt, hash } = parsed;
  const { maxmem } = parameters();
  if (128 * N * r >= maxmem) throw new Error('Configured scrypt memory limit cannot verify this account; restore the previous memory limit.');
  return { salt, options: { N, r, p, maxmem }, expected: Buffer.from(hash, 'hex') };
}

async function verifyPassword(password, storedHash, queue) {
  const stored = check(storedHash);
  return Boolean(stored) && crypto.timingSafeEqual(await derive(password, stored.salt, stored.options, queue), stored.expected);
}

// For start-up only: it blocks the process while it hashes.
function verifyPasswordSync(password, storedHash) {
  const stored = check(storedHash);
  return Boolean(stored) && crypto.timingSafeEqual(crypto.scryptSync(String(password), stored.salt, 32, stored.options), stored.expected);
}

// A hash no password matches. Checking against it takes as long as checking a
// real account, so response times do not reveal which usernames exist.
const unknownAccountHash = () => encode('0'.repeat(32), Buffer.alloc(32), parameters());

function isLegacyPasswordHash(storedHash) {
  const parsed = parse(storedHash);
  return !parsed || parsed.legacy || parsed.N < parameters().N;
}

module.exports = { hashPassword, hashPasswordSync, verifyPassword, verifyPasswordSync, unknownAccountHash, isLegacyPasswordHash, parameters };
