const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns').promises;
const net = require('node:net');
const { badRequest, httpError } = require('../shared/errors.mjs');


function allowedOrigins() {
  return new Set((process.env.TURBO_AI_ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean));
}

function baseUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw badRequest('Enter a valid API base URL.');
  if (!value.trim()) return '';
  let url;
  try { url = new URL(value.trim()); } catch { throw badRequest('Enter an absolute API base URL.'); }
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) {
    throw badRequest('API URLs must use HTTP(S) without credentials, query parameters or fragments.');
  }
  if (url.protocol !== 'https:' && !allowedOrigins().has(url.origin)) {
    throw badRequest('Use HTTPS, or ask the server administrator to allow this origin with TURBO_AI_ALLOWED_ORIGINS.');
  }
  return url.href.replace(/\/+$/, '');
}

function subnets(...ranges) {
  const list = new net.BlockList();
  for (const [network, prefix] of ranges) list.addSubnet(network, prefix, 'ipv6');
  return list;
}
// Compared as numbers, because one IPv6 address can be written in many ways.
// IPv4-mapped, translation, loopback, link-local, ULA and multicast addresses
// are outside global unicast. Within it, protocol assignments, documentation
// and 6to4, which can lead to a private IPv4 address, are not public either.
const GLOBAL_UNICAST = subnets(['2000::', 3]);
const RESERVED_UNICAST = subnets(['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 16]);

// Only globally routable addresses are allowed by default. A private Whisper
// server needs an explicit, exact origin in the administrator's allowlist.
function publicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 2))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  // An address with a zone (fe80::1%eth0) belongs to one network link.
  return net.isIP(address) === 6 && !address.includes('%')
    && GLOBAL_UNICAST.check(address, 'ipv6') && !RESERVED_UNICAST.check(address, 'ipv6');
}

// Every address of the host, once all of them are allowed: one private address
// refuses the name.
async function resolveTargets(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host, family: net.isIP(host) }]
    : await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || (!allowedOrigins().has(url.origin) && addresses.some(({ address }) => !publicAddress(address)))) {
    throw badRequest('This AI endpoint uses a private or reserved address. Ask the server administrator to allow its exact origin with TURBO_AI_ALLOWED_ORIGINS.');
  }
  return addresses;
}

// body is text, or buffers to send one after another; a GET has none.
async function sendToProvider(url, { method = 'POST', body = [], headers, signal }) {
  signal.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => { onAbort = () => reject(signal.reason); signal.addEventListener('abort', onAbort, { once: true }); });
  let targets;
  try { targets = await Promise.race([resolveTargets(url), aborted]); }
  finally { signal.removeEventListener('abort', onAbort); }
  signal.throwIfAborted();
  const parts = [body].flat();
  const length = parts.reduce((total, part) => total + Buffer.byteLength(part), 0);
  return new Promise((resolve, reject) => {
    // Pin the checked DNS results to the actual connection; never follow a
    // redirect, which could forward a credential to another host or network.
    // Node tries the checked addresses in order until one connects: localhost
    // is often ::1 first, while a local AI server listens on 127.0.0.1 only.
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method, headers: method === 'GET' ? headers : { ...headers, 'Content-Length': length }, signal,
      autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 2000,
      lookup: (_host, options, callback) => options.all
        ? callback(null, targets) : callback(null, targets[0].address, targets[0].family),
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > 1024 * 1024) {
          const error = httpError(502, 'The AI response exceeded the 1 MiB limit. Request a shorter response.');
          response.destroy(error);
          request.destroy(error);
        } else chunks.push(chunk);
      });
      response.on('error', (error) => reject(error.status || signal.aborted ? error
        : httpError(502, 'The connection to the AI provider was lost before its answer was complete, so the answer was not used. Try again.')));
      response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    for (const part of parts) request.write(part);
    request.end();
  });
}

module.exports = { baseUrl, publicAddress, resolveTargets, sendToProvider };
