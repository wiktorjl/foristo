import { isSafeHref } from '../safeUrl.mjs';

// Rich text of other apps (XHTML in XML files, HTML in Xmind's JSON) as the
// Markdown that notes show. Text is not escaped, because notes have no escapes.

const BLOCKS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'pre', 'table', 'tr', 'hr', 'body', 'html', 'dl', 'dt', 'dd', 'figure', 'center']);
const SKIPPED = new Set(['head', 'style', 'script', 'title', 'template']);
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'col', 'area', 'base', 'wbr', 'embed', 'source']);
const MARKS = { b: '**', strong: '**', i: '*', em: '*', s: '~~', strike: '~~', del: '~~', code: '`', tt: '`' };
// Elements nested deeper than this only contribute their text.
const MAX_DEPTH = 200;
const STYLED = /(?:^|;)\s*(?:color|background|background-color|font-size|font-family|text-decoration\s*:\s*underline)/i;

const linkText = (text) => text.replace(/[[\]\r\n]+/g, ' ').trim();
/** A Markdown link that the notes can show, or null when its address is not one the app opens. */
export function markdownLink(href, text = '') {
  const address = String(href || '').trim();
  if (!address || !isSafeHref(address)) return null;
  // A closing bracket or space would end the address.
  const encoded = address.replace(/[\s()<>]/g, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `[${linkText(text) || linkText(address)}](${encoded})`;
}
export const markdownImage = (address, alt = '') => `![${linkText(alt)}](${address})`;

const styleMarks = (style = '') => [
  /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(style) && '**', /font-style\s*:\s*italic/i.test(style) && '*', /line-through/i.test(style) && '~~'
].filter(Boolean);

function createWriter({ image }) {
  const blocks = [];
  let line = '';
  let plain = '';
  let gap = '';
  let lossy = false;
  let skipping = 0;
  let pre = 0;
  let quote = 0;
  const lists = [];
  const open = [];
  let table = null;
  let bullet = '';

  // Marks go around the words, not the spaces beside them, or they would show as typed.
  const wrap = (from, mark, end = mark) => {
    const [, before, content, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line.slice(from));
    if (content) line = `${line.slice(0, from)}${before}${mark}${content}${end}${after}`;
  };
  const closeMarks = () => {
    for (const item of [...open].reverse()) for (const mark of [...item.marks].reverse()) wrap(item.from, mark);
    for (const item of open) item.from = 0;
  };
  const flush = (nextGap = '\n') => {
    if (table) { line = line.replace(/\s*\n\s*/g, ' '); return; }
    closeMarks();
    const text = pre ? line.replace(/\n$/, '') : line.replace(/[ \t]*\n[ \t]*/g, '\n').trim();
    if (text) {
      const indent = '  '.repeat(Math.max(0, lists.length - 1));
      const [first, rest] = lists.length ? [`${indent}${bullet || '  '}`, `${indent}  `] : ['', ''];
      const written = text.split('\n').map((part, index) => `${'> '.repeat(quote)}${index ? rest : first}${part}`).join('\n');
      blocks.push({ gap: blocks.length ? gap || '\n' : '', text: written, plain: plain.replace(/\s+/g, ' ').trim() });
      bullet = '';
      gap = '';
    }
    if (nextGap.length > gap.length) gap = nextGap;
    line = '';
    plain = '';
  };

  return {
    open(name, attrs) {
      if (skipping || SKIPPED.has(name)) { skipping++; return; }
      if (open.length >= MAX_DEPTH) return;
      if (BLOCKS.has(name)) flush();
      if (STYLED.test(attrs.style || '') || attrs.color || attrs.face || (name === 'font' && attrs.size) || ['u', 'sub', 'sup'].includes(name)) lossy = true;
      const active = new Set(open.flatMap((item) => item.marks));
      const marks = pre ? [] : [...new Set([MARKS[name], ...styleMarks(attrs.style)])].filter((mark) => mark && !active.has(mark));
      const heading = /^h([1-6])$/.exec(name)?.[1];
      if (heading) line = `${'#'.repeat(heading)} `;
      if (name === 'ul' || name === 'ol') lists.push({ ordered: name === 'ol', number: 0 });
      else if (name === 'li') {
        const list = lists.at(-1);
        bullet = list?.ordered ? `${++list.number}. ` : '- ';
        if (!lists.length) line = '- ';
      } else if (name === 'blockquote') quote++;
      else if (name === 'pre') { pre++; line = '```\n'; }
      else if (name === 'table' && !table) table = { rows: [], from: 0 };
      else if (name === 'tr' && table) table.rows.push([]);
      else if ((name === 'td' || name === 'th') && table) line = '';
      else if (name === 'br') { line += '\n'; plain += ' '; }
      else if (name === 'hr') { line = '---'; flush('\n\n'); }
      else if (name === 'img') line += image(attrs.src || '', attrs.alt || '') || '';
      open.push({ name, marks, from: line.length, href: name === 'a' ? attrs.href : undefined });
    },
    close(name) {
      if (skipping) { skipping--; return; }
      const index = open.findLastIndex((item) => item.name === name);
      if (index < 0) return;
      // HTML may leave elements open; closing one closes those inside it.
      while (open.length > index) {
        const item = open.pop();
        if (item.href !== undefined) {
          const text = line.slice(item.from);
          const link = markdownLink(item.href, text);
          // A link to a file or another app's page still names its address.
          line = `${line.slice(0, item.from)}${link ?? (item.href && !text.includes(item.href) ? `${text} (${item.href})` : text)}`;
        }
        for (const mark of [...item.marks].reverse()) wrap(item.from, mark);
        if ((item.name === 'td' || item.name === 'th') && table?.rows.length) { table.rows.at(-1).push(line.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim()); line = ''; }
        if (item.name === 'pre') { line = `${line.replace(/\n$/, '')}\n\`\`\``; flush('\n\n'); pre--; }
        if (item.name === 'table' && table && !open.some((other) => other.name === 'table')) {
          const rows = table.rows.filter((row) => row.length);
          const width = Math.max(0, ...rows.map((row) => row.length));
          table = null;
          line = rows.flatMap((row, position) => [`| ${Array.from({ length: width }, (_, cell) => row[cell] ?? '').join(' | ')} |`,
            ...(position ? [] : [`|${' --- |'.repeat(width)}`])]).join('\n');
          plain = rows.flat().join(' ');
          flush('\n\n');
        }
        if (BLOCKS.has(item.name)) flush(['li', 'div', 'tr', 'dt', 'dd'].includes(item.name) || lists.length > 1 ? '\n' : '\n\n');
        if (item.name === 'ul' || item.name === 'ol') lists.pop();
        if (item.name === 'blockquote') quote--;
      }
    },
    text(value) {
      if (skipping) return;
      const text = pre ? value : value.replace(/[\s\u00a0]+/g, ' ');
      line += !pre && (!line || line.endsWith('\n')) ? text.trimStart() : text;
      plain += text;
    },
    finish() {
      flush();
      return { markdown: blocks.map((block) => block.gap + block.text).join(''), plain: blocks.map((block) => block.plain).filter(Boolean), lossy };
    }
  };
}

/**
 * Markdown for a node of an XML tree (see xmlTree.mjs). image(src, alt) returns
 * the Markdown to show for an image. Also returns the text of each paragraph
 * without marks, and whether colors, fonts or other styles were left out.
 */
export function xmlToMarkdown(node, { image = () => '' } = {}) {
  const writer = createWriter({ image });
  const stack = [node];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === 'string') writer.text(item);
    else if (item.close) writer.close(item.close);
    else {
      const name = item.name.toLowerCase();
      writer.open(name, item.attrs);
      stack.push({ close: name });
      for (let index = item.children.length - 1; index >= 0; index--) stack.push(item.children[index]);
    }
  }
  return writer.finish();
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', copy: '©' };
const unescapeHtml = (text) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (whole, decimal, hex, name) => {
  if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : whole;
  const code = decimal ? Number(decimal) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

/** The same for HTML text, which need not be well-formed. */
export function htmlToMarkdown(html, { image = () => '' } = {}) {
  const writer = createWriter({ image });
  const token = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let from = 0;
  for (const match of html.matchAll(token)) {
    if (match.index > from) writer.text(unescapeHtml(html.slice(from, match.index)));
    from = match.index + match[0].length;
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    if (match[1]) { if (!VOID.has(name)) writer.close(name); continue; }
    const attrs = {};
    for (const [, key, double, single, bare] of match[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) attrs[key.toLowerCase()] = unescapeHtml(double ?? single ?? bare);
    writer.open(name, attrs);
    if (VOID.has(name) || match[3].endsWith('/')) writer.close(name);
  }
  writer.text(unescapeHtml(html.slice(from)));
  return writer.finish();
}
