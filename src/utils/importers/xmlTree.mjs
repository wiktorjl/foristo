import { SaxesParser } from 'saxes';
import { brand } from '../../../shared/branding.mjs';

// XML from other apps as plain objects: { name, attrs, children }, where
// children are nodes and strings. Names lose their namespace prefix, which the
// formats read here use consistently and never to tell two names apart.
// Entities other than HTML's common ones stop the import, so nothing is ever
// expanded or fetched.

const MAX_NODES = 3_000_000;
const MAX_DEPTH = 20_000;
const CHUNK = 256 * 1024;
const HTML_ENTITIES = { nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', euro: '€', pound: '£', deg: '°', times: '×', rarr: '→', larr: '←' };
const localName = (name) => name.slice(name.indexOf(':') + 1);

/** The parser every XML format here is read with. onError gets the line. */
export function xmlParser(what) {
  const parser = new SaxesParser({ xmlns: false });
  Object.assign(parser.ENTITIES, HTML_ENTITIES);
  parser.on('error', () => { throw new Error(`This file is damaged or not a valid ${what}: its XML has an error on line ${parser.line}. Save or export it again from the app that made it.`); });
  parser.on('doctype', (text) => { if (/<!ENTITY/i.test(text)) throw new Error(`This file declares XML entities, which ${brand.name} does not read for safety. Nothing was imported.`); });
  return parser;
}

export function parseXml(source, what) {
  const parser = xmlParser(what);
  const top = { name: '', attrs: {}, children: [] };
  const stack = [top];
  let count = 0;
  parser.on('opentag', (tag) => {
    if (++count > MAX_NODES || stack.length > MAX_DEPTH) throw new Error('This file is nested too deeply or has too many elements to import.');
    const attrs = {};
    for (const [name, value] of Object.entries(tag.attributes)) {
      const local = localName(name);
      if (local === name || !Object.hasOwn(attrs, local)) attrs[local] = value;
    }
    const node = { name: localName(tag.name), attrs, children: [] };
    stack.at(-1).children.push(node);
    stack.push(node);
  });
  const text = (value) => { if (stack.length > 1) stack.at(-1).children.push(value); };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => { stack.pop(); });
  for (let start = 0; start < source.length; start += CHUNK) parser.write(source.slice(start, start + CHUNK));
  parser.close();
  return top.children[0];
}

export const childrenOf = (node, name) => node?.children.filter((child) => child.name === name) ?? [];
export const childOf = (node, ...path) => path.reduce((at, name) => at?.children.find((child) => child.name === name), node);

/** All text inside a node, in document order. */
export function textOf(node) {
  let result = '';
  const stack = node ? [node] : [];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === 'string') result += item;
    else for (let index = item.children.length - 1; index >= 0; index--) stack.push(item.children[index]);
  }
  return result;
}

/** Text in the encoding its byte order mark or XML declaration names, else UTF-8. guessed: it was neither. */
export function decodeText(bytes) {
  const [first, second] = bytes;
  if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) {
    return { text: new TextDecoder(first === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes), guessed: false };
  }
  const start = new TextDecoder('windows-1252').decode(bytes.subarray(0, 200));
  const declared = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([\w-]+)["']/.exec(start)?.[1];
  if (declared && !/^(?:utf-?8|us-ascii)$/i.test(declared)) {
    try { return { text: new TextDecoder(declared).decode(bytes), guessed: false }; } catch { /* An unknown name: see whether it is UTF-8. */ }
  }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), guessed: false }; }
  catch { return { text: new TextDecoder('windows-1252').decode(bytes), guessed: true }; }
}
