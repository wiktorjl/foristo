// The rules for uploaded files that a client can check before it sends one. The
// server applies them to every upload and import.

export const MAX_FILE_NAME_LENGTH = 180;
const LONE_SURROGATE = /[\ud800-\udfff]/gu;
const UNSAFE_NAME = /[\x00-\x1f\x7f/\\<>:"|?*\u202a-\u202e\u2066-\u2069]/gu;

/** @param {any} value */
export const isFileName = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_FILE_NAME_LENGTH
  && value.search(UNSAFE_NAME) < 0 && value !== '.' && value !== '..';

/**
 * A name from another app made valid, keeping its extension.
 * @param {string} value @param {string} [fallback]
 */
export function safeFileName(value, fallback = 'file') {
  const name = value.replace(UNSAFE_NAME, '_').replace(LONE_SURROGATE, '_').trim();
  if (name.length <= MAX_FILE_NAME_LENGTH) return isFileName(name) ? name : fallback;
  const extension = /\.[^.]{1,12}$/.exec(name)?.[0] ?? '';
  return `${name.slice(0, MAX_FILE_NAME_LENGTH - extension.length).replace(LONE_SURROGATE, '')}${extension}`;
}

// Upload types an idea can show as an image (and the server can thumbnail).
export const IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** @param {Uint8Array} bytes @param {number[]} signature */
const startsWith = (bytes, signature, offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
/** @type {Array<[string, (bytes: Uint8Array) => boolean]>} */
const SIGNATURES = [
  ['image/png', (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ['image/jpeg', (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff])],
  ['image/gif', (bytes) => startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))],
  ['image/webp', (bytes) => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)],
  ['application/pdf', (bytes) => startsWith(bytes, ascii('%PDF-'))]
];

/**
 * Content type is derived from bytes, never from a filename or client MIME header.
 * These checks identify a download format; they do not promise malware detection.
 * @param {Uint8Array} bytes @returns {string | null}
 */
export function detectType(bytes) {
  const known = SIGNATURES.find(([, matches]) => matches(bytes));
  if (known) return known[0];
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (_) { return null; }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text)) return null;
  if (/<svg(?:\s|\/?>)/i.test(text)) return 'image/svg+xml';
  // Treat markup conservatively. Explicitly enabled active formats still download
  // as octet-stream with sandbox headers, never as executable app content.
  if (/<[!/?a-z]/i.test(text)) return 'text/html';
  return 'text/plain';
}
