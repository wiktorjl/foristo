const net = require('node:net');

// Fixed-window counters. Keys contain client input (usernames, addresses), so
// storage is hard-capped. A full map forgets its oldest counter rather than
// refusing new keys, which would let one flood lock out everyone else. For that
// to be safe, one client must not be able to fill a map that holds its own
// counters: keys that contain a username get a limiter of their own, and are
// counted only after the client's address passed its limit.
const DEFAULT_MAX_BUCKETS = 10_000;

function createRateLimiter({ maxBuckets = DEFAULT_MAX_BUCKETS, now = Date.now } = {}) {
  const buckets = new Map();

  return {
    consume(bucketKey, max, windowMs) {
      const at = now();
      const entry = buckets.get(bucketKey);
      if (!entry || at >= entry.resetAt) {
        // Inserted again at the end, so the first bucket is the oldest one.
        buckets.delete(bucketKey);
        if (buckets.size >= maxBuckets) buckets.delete(buckets.keys().next().value);
        buckets.set(bucketKey, { count: 1, resetAt: at + windowMs });
        return { allowed: true, retryAfterSec: Math.ceil(windowMs / 1000) };
      }
      entry.count += 1;
      return {
        allowed: entry.count <= max,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - at) / 1000))
      };
    },
    // Takes back one attempt that turned out not to count.
    refund(bucketKey) {
      const entry = buckets.get(bucketKey);
      if (entry) entry.count -= 1;
    },
    has: (bucketKey) => now() < (buckets.get(bucketKey)?.resetAt ?? 0),
    size: () => buckets.size,
    maxBuckets,
    clear: () => buckets.clear()
  };
}

// The part of an address that identifies one client. An IPv6 customer usually
// has a whole /64 network, so counting single addresses would limit nobody.
function clientNetwork(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!net.isIPv6(address)) return address;
  const [head, tail] = address.split('%')[0].toLowerCase().split('::').map((part) => (part ? part.split(':') : []));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Sign-in and sign-up attempts by address, and sign-in attempts by address and
// username.
const authRateLimiter = createRateLimiter();
const accountRateLimiter = createRateLimiter();

module.exports = { createRateLimiter, clientNetwork, authRateLimiter, accountRateLimiter };
