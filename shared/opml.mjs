import { brand } from './branding.mjs';

// An import may embed as many files as an account can store by default (1 GiB,
// a third more as base64) with a project's notes. It passes through temporary
// files, so its size mostly costs disk space and time. Exports have no limit:
// whatever the app stores can be exported.
export const OPML_IMPORT_MAX_BYTES = 1.5 * 1024 * 1024 * 1024;
export const OPML_IMPORT_LIMIT = `${OPML_IMPORT_MAX_BYTES / (1024 * 1024 * 1024)} GiB`;

export const OPML_NAMESPACE = 'https://gitlab.com/wiktorjl/turbo-maps/opml/1';
// Bounds on what an import may hold in memory. Projects within the default text
// limit (server/textLimits.js) have at most this many ideas.
export const OPML_MAX_IDEAS = 131_072;
export const OPML_MAX_CROSS_LINKS = 200_000;
// Nested XML elements, of which <opml> and <body> are the first two.
export const OPML_MAX_DEPTH = 5000;
export const OPML_TOO_MANY_IDEAS = `This file has more than ${OPML_MAX_IDEAS.toLocaleString('en-US')} ideas, the most ${brand.name} can import at once. Split it into smaller outlines.`;

// XML has no way to write most control characters, U+FFFE, U+FFFF or half of a
// surrogate pair, not even escaped. They must not stop an export, so readable
// text shows U+FFFD in their place and the app's own data keeps the original.
const NOT_XML = /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\r': '&#13;', '\n': '&#10;', '\t': '&#9;' };
/** @param {any} value */
export const xmlText = (value) => String(value).replace(NOT_XML, '\ufffd');
/** @param {any} value */
export const xml = (value) => xmlText(value).replace(/[&<>"'\r\n\t]/g, (char) => ESCAPES[char]);
// JSON escapes all of those characters itself, except U+FFFE and U+FFFF.
/** @param {any} value */
export const xmlJson = (value) => xml(JSON.stringify(value).replace(/[\ufffe\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16)}`));
