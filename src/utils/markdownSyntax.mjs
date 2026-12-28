// Markdown that notes written in Obsidian use beyond CommonMark and GitHub's
// additions: callouts, [[wikilinks]] and ![[embeds]], #tags, %% comments %%,
// ^block-ids and YAML front matter (properties). The Reading renderer
// (markdown.jsx) and the editor (noteMarkdown.mjs, notes/livePreview.js) both
// read them with these helpers, so every view agrees.

// Callout types and their aliases, as in Obsidian. A type Obsidian does not
// define looks like a note there, and here too.
const CALLOUT_ALIASES = {
  note: 'note',
  abstract: 'abstract', summary: 'abstract', tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip', hint: 'tip', important: 'tip',
  success: 'success', check: 'success', done: 'success',
  question: 'question', help: 'question', faq: 'question',
  warning: 'warning', caution: 'warning', attention: 'warning',
  failure: 'failure', fail: 'failure', missing: 'failure',
  danger: 'danger', error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote', cite: 'quote'
};

// "[!type]" at the start of a blockquote, an optional + (folds, open) or -
// (folds, closed), then an optional title. Text after a | in the type is
// metadata for Obsidian themes.
const CALLOUT_HEADER = /^\[!([^\]]+)\]([+-]?)[ \t]*(.*?)[ \t]*$/;

// The callout a blockquote's first line (without its ">") starts, or null.
// title is the written title, which may hold Markdown; without one a callout
// is titled by its type.
export function parseCallout(text) {
  const match = CALLOUT_HEADER.exec(text);
  const type = match?.[1].split('|')[0].trim().toLowerCase();
  if (!type) return null;
  return {
    type,
    kind: Object.hasOwn(CALLOUT_ALIASES, type) ? CALLOUT_ALIASES[type] : 'note',
    fold: match[2],
    title: match[3],
    defaultTitle: type.charAt(0).toUpperCase() + type.slice(1)
  };
}

// The parts of a wikilink, from the text between its brackets: "Note",
// "Note#Heading", "#Heading" in the same note, "Note#^block-id", each with an
// optional "|shown text". Pipes may be escaped (\|), as inside tables. label is
// what the link shows, as Obsidian shows it.
export function parseWikiLink(inner) {
  const text = String(inner).replace(/\\\|/g, '|');
  const bar = text.indexOf('|');
  const reference = (bar < 0 ? text : text.slice(0, bar)).trim();
  const alias = bar < 0 ? '' : text.slice(bar + 1).trim();
  const hash = reference.indexOf('#');
  const target = (hash < 0 ? reference : reference.slice(0, hash)).trim();
  const subpath = hash < 0 ? [] : reference.slice(hash + 1).split('#').map((part) => part.trim()).filter(Boolean);
  const last = subpath[subpath.length - 1] || '';
  return {
    target,
    heading: last.startsWith('^') ? '' : last,
    alias,
    label: alias || [target, ...subpath].filter(Boolean).join(' > ')
  };
}

const IMAGE_FILE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const OTHER_FILE = /\.(?:3gp|base|canvas|csv|docx?|flac|m4a|mkv|mov|mp3|mp4|ogg|ogv|pdf|pptx?|txt|wav|webm|xlsx?|zip)$/i;

// What an ![[embed]] shows in Obsidian: an image, another file, or a note.
export function embedKind(target) {
  if (IMAGE_FILE.test(target)) return 'image';
  if (OTHER_FILE.test(target)) return 'file';
  return 'note';
}

// A #tag: letters, digits, _, - and / (for nested/tags), with at least one
// letter, so "#1" is not a tag. Use with the u flag, after whitespace or at the
// start of the text.
export const TAG_SOURCE = '#(?=[\\p{N}\\p{M}_/-]*[\\p{L}])[\\p{L}\\p{N}\\p{M}_/-]+';
export const LEADING_TAG = new RegExp(`^${TAG_SOURCE}`, 'u');

// "^id" closing a paragraph or list item, or on a line of its own after a
// block: an anchor for Obsidian's block links, which reading hides.
const BLOCK_ID = /(?:^|[ \t])\^[A-Za-z0-9-]+[ \t]*$/;
export const stripBlockId = (text) => text.replace(BLOCK_ID, '');
export const isBlockIdLine = (line) => /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/.test(line);

// A code fence opening on this line: three or more ` or ~, then what the code
// is. char, length and info; null when the line opens none.
export function openFence(line) {
  const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return { char: match[1][0], length: match[1].length, info: match[2].trim() };
}
export function closesFence(line, fence) {
  const match = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
  return Boolean(match) && match[1][0] === fence.char && match[1].length >= fence.length;
}
const unquoted = (line) => line.replace(/^\s*(?:>\s?)+/, '');

// Calls visit(line, index) for the lines outside fenced code, also inside
// quotes and callouts.
export function eachTextLine(lines, visit) {
  let fence = null;
  lines.forEach((line, index) => {
    const text = unquoted(line);
    if (fence) { if (closesFence(text, fence)) fence = null; return; }
    fence = openFence(text);
    if (!fence) visit(line, index);
  });
}

// The lines with %% comments %% removed. Comments may span lines; their line
// breaks stay, so line numbers still match the source. Code is left alone, and
// a %% that is never closed stays as written.
export function stripComments(lines) {
  const marks = [];
  eachTextLine(lines, (line, row) => {
    for (let column = 0; column < line.length;) {
      if (line[column] === '`') {
        const run = /^`+/.exec(line.slice(column))[0];
        const close = line.indexOf(run, column + run.length);
        column = close < 0 ? column + run.length : close + run.length;
      } else if (line.startsWith('%%', column)) {
        marks.push([row, column]);
        column += 2;
      } else {
        column += 1;
      }
    }
  });
  const result = lines.slice();
  // Last comment first, so the columns of earlier ones on a line still hold.
  for (let index = (marks.length & ~1) - 2; index >= 0; index -= 2) {
    const [startRow, startColumn] = marks[index];
    const [endRow, endColumn] = marks[index + 1];
    if (startRow === endRow) {
      result[startRow] = result[startRow].slice(0, startColumn) + result[startRow].slice(endColumn + 2);
      continue;
    }
    result[startRow] = result[startRow].slice(0, startColumn);
    for (let row = startRow + 1; row < endRow; row += 1) result[row] = '';
    result[endRow] = result[endRow].slice(endColumn + 2);
  }
  return result;
}

// YAML front matter, where Obsidian keeps a note's properties: a --- line that
// opens the note, closed by a --- or ... line.
export const isFrontMatterOpen = (line) => /^---[ \t]*$/.test(line ?? '');
export const isFrontMatterClose = (line) => /^(?:---|\.\.\.)[ \t]*$/.test(line ?? '');

// The index of the line closing the front matter, or -1 when there is none.
export function frontMatterEnd(lines) {
  if (!isFrontMatterOpen(lines[0])) return -1;
  for (let index = 1; index < lines.length; index += 1) if (isFrontMatterClose(lines[index])) return index;
  return -1;
}

const unquote = (value) => {
  const text = value.trim();
  if (/^"[^"]*"$/.test(text)) return text.slice(1, -1);
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  return text;
};
// The items of a [flow, "list"]: quoted items may hold commas, and YAML writes
// a ' inside single quotes as ''.
const flowList = (text) => [...text.matchAll(/\s*(?:"([^"]*)"|'((?:[^']|'')*)'|([^,]+))/g)]
  .map((match) => match[1] ?? match[2]?.replace(/''/g, "'") ?? match[3].trim()).filter(Boolean);

// Properties as Obsidian writes them: "key: value" lines, where a value may be
// a [flow, list] or "- item" lines below its key, with or without quotes, and
// indented lines continue the value above them. Returns [{ key, values }], or
// null for YAML that is not written like that, which is then shown as written.
export function parseProperties(lines) {
  const properties = [];
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const current = properties[properties.length - 1];
    const item = /^\s*-(?:\s+(.*?))?\s*$/.exec(line);
    if (item && current?.list) {
      if (item[1]) current.values.push(unquote(item[1]));
      continue;
    }
    const pair = /^("[^"]*"|'[^']*'|[^\s"'#:-][^:]*?)[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (pair) {
      const value = pair[2] ?? '';
      const flow = /^\[(.*)\]$/.exec(value);
      const block = /^[|>][+-]?$/.test(value);
      properties.push({
        key: unquote(pair[1]),
        values: flow ? flowList(flow[1]) : value && !block ? [unquote(value)] : [],
        list: !value
      });
      continue;
    }
    if (current && /^\s+\S/.test(line)) {
      current.list = false;
      const text = line.trim();
      if (current.values.length) current.values[current.values.length - 1] += ` ${text}`;
      else current.values.push(text);
      continue;
    }
    return null;
  }
  return properties.map(({ key, values }) => ({ key, values }));
}

// The position of the box's mark in a task line ("- [ ] task", also in quotes
// and callouts: "> - [x] task"), or -1 when the line is not a task.
export function taskMarkOffset(line) {
  const match = /^((?:[ \t]*>[ \t]?)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)[ xX]\]/.exec(line);
  return match ? match[1].length : -1;
}

// Check or uncheck the task on a 0-based line of the text.
export function toggleTaskLine(content, lineIndex, checked) {
  const lines = content.split('\n');
  const line = lines[lineIndex];
  const offset = line === undefined ? -1 : taskMarkOffset(line);
  if (offset < 0) return content;
  lines[lineIndex] = `${line.slice(0, offset)}${checked ? 'x' : ' '}${line.slice(offset + 1)}`;
  return lines.join('\n');
}

// The size Obsidian writes after an image's text: "Photo|300" or "Photo|300x200".
export function parseImageText(text) {
  const match = /^(.*)\|[ \t]*(\d{1,4})(?:x(\d{1,4}))?[ \t]*$/.exec(text);
  if (!match) return { alt: text, width: null, height: null };
  return { alt: match[1].trim(), width: Number(match[2]), height: match[3] ? Number(match[3]) : null };
}

// The anchor GitHub, VS Code and Obsidian give a heading, for [text](#heading).
export const headingSlug = (text) => String(text).trim().toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
const plainAnchor = (anchor) => { try { return decodeURIComponent(anchor); } catch { return anchor; } };

// The heading a link names, by its text or its anchor. headings have a text.
export function findHeading(headings, wanted) {
  const text = plainAnchor(wanted).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text) return null;
  return headings.find((heading) => heading.text.toLowerCase() === text)
    || headings.find((heading) => headingSlug(heading.text) === headingSlug(text)) || null;
}
