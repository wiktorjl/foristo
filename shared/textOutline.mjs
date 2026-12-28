import { MAX_IDEA_LABEL_LENGTH } from './ideaFields.mjs';

/**
 * An idea read from text. `description` is Markdown; `task` is a complete task.
 * @typedef {{label: string, description: string, children: OutlineIdea[], task?: {status: string, priority: null, due_date: null, assignee: null}}} OutlineIdea
 */

/** @typedef {{indent: number, plain: boolean, number: string, content: number, idea: any}} Item */

const BULLET = /^([-*+•◦▪▫‣●○■–—·])[ \t]+/;
const NUMBER = /^(\d{1,3}(?:\.\d{1,3})*)([.)]?)[ \t]+/;
const LETTER = /^[a-zA-Z]\)[ \t]+/;
const CHECKBOX = /^\[([ xX/-])\](?=[ \t]|$)[ \t]*/;
const CHECK_MARK = /^([☐□☑☒✓✔✅])\ufe0f?[ \t]*/;
const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const RULE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const STATUS = Object.freeze({ ' ': 'todo', '☐': 'todo', '□': 'todo', x: 'done', X: 'done', '/': 'in_progress', '-': 'canceled' });

/**
 * Reads text as a tree of ideas: indented lines, Markdown headings, bulleted,
 * numbered and task lists, and mixtures of them.
 *
 * - Deeper indentation (tabs or spaces, however uneven) and deeper headings make
 *   children. A list right under a line belongs to that line.
 * - Text under a heading or a list item becomes its notes. Code blocks, quotes
 *   and tables are kept as written in the notes of the idea before them.
 * - Text without headings or lists gives one idea per line.
 * - Markdown marks are removed from labels. A label that had a link or image,
 *   or was too long, has its full original text at the start of its notes.
 *
 * `notices` says, for people, how the text was changed to fit. Unreadable input
 * does not exist: any text gives ideas, and blank text gives none. The ideas are
 * what outlineBranches (src/utils/ideaBranches.mjs) takes.
 * @param {string} text
 * @returns {{ideas: OutlineIdea[], notices: string[]}}
 */
export function parseTextOutline(text) {
  const lines = String(text).replace(/^\ufeff/, '').replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n');
  const numbered = numberedLines(lines);
  /** @type {any[]} */
  const ideas = [];
  /** @type {{level: number, idea: any}[]} */
  let headings = [];
  /** @type {Item[]} */
  let items = [];
  // Where notes go: the last heading or item, once there is one.
  let last = null;
  let afterBlank = false;
  // Blocks before the first idea wait for it.
  const waiting = [];
  let long = 0;

  const add = (parent, raw, task = null) => {
    const { label, original, shortened } = readLabel(raw);
    if (shortened) long++;
    const idea = { label, notes: [...(original ? [original, ''] : []), ...waiting.splice(0)], children: [], ...(task ? { task } : {}) };
    (parent ? parent.children : ideas).push(idea);
    last = idea;
    return idea;
  };
  const note = (idea, line) => {
    const notes = idea ? idea.notes : waiting;
    // Text that other ideas came between is a paragraph of its own.
    if (idea !== last && notes.at(-1)?.trim()) notes.push('');
    notes.push(line);
    last = idea;
  };

  let index = 0;
  // Properties at the top of an Obsidian note are kept as they are.
  if (lines[0].trim() === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 1 && lines.slice(1, end).every((line) => /^(?:[\w-]+:|[ \t]|$|- |#)/.test(line))) {
      for (const line of ['```yaml', ...lines.slice(1, end), '```', '']) waiting.push(line);
      index = end + 1;
    }
  }

  for (; index < lines.length; index++) {
    const line = lines[index].replace(/^[\s\u200b]+/, (space) => space.replace(/[^\t ]/g, ' '));
    if (!line.trim()) {
      if (last) note(last, '');
      afterBlank = true;
      continue;
    }
    const separated = afterBlank;
    afterBlank = false;

    const fence = FENCE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      const owner = blockOwner(line, separated);
      const indent = /^[ \t]*/.exec(line)[0];
      const closing = new RegExp(`^[ \\t]*${fence[1][0]}{${fence[1].length},}[ \\t]*$`);
      const inside = (value) => value.startsWith(indent) ? value.slice(indent.length) : value.trimStart();
      let end = index + 1;
      while (end < lines.length && !closing.test(lines[end])) end++;
      note(owner, inside(line));
      for (const code of lines.slice(index + 1, end)) note(owner, inside(code));
      // An unclosed block runs to the end of the text.
      note(owner, end < lines.length ? inside(lines[end]) : fence[1]);
      index = end;
      continue;
    }

    const heading = HEADING.exec(line);
    const underline = !heading && lines[index + 1]?.match(/^ {0,3}(=+|-{3,})[ \t]*$/)?.[1];
    if (heading || (underline && !readItem(line) && !isBlock(line) && !RULE.test(line))) {
      if (underline) index++;
      const level = heading ? heading[1].length : underline[0] === '=' ? 1 : 2;
      const title = heading ? headingText(line.trim().slice(level)) : line.trim();
      if (!title) continue;
      headings = headings.filter((entry) => entry.level < level);
      headings.push({ level, idea: add(headings.at(-1)?.idea, title) });
      items = [];
      continue;
    }

    if (RULE.test(line)) {
      if (last) note(blockOwner(line, separated), line.trim());
      continue;
    }
    if (isBlock(line)) { note(blockOwner(line, separated), line.trimStart()); continue; }

    const indent = width(line);
    const item = readItem(line);
    if (item) {
      while (items.length && !contains(items.at(-1), indent, item)) items.pop();
      const parent = items.at(-1)?.idea || headings.at(-1)?.idea;
      // A bullet without text says nothing; what is under it goes to its parent.
      if (!item.text.trim()) continue;
      const task = item.status ? { status: item.status, priority: null, due_date: null, assignee: null } : null;
      items.push({ indent, plain: false, number: item.number, content: indent + item.marker, idea: add(parent, item.text, task) });
      continue;
    }

    // Unmarked text: a note of the list item it continues or of its heading,
    // and otherwise an idea of its own.
    const current = items.at(-1);
    if (current && !current.plain) {
      const owner = items.findLast((entry) => !entry.plain && indent > entry.indent);
      const wraps = !separated && !items.some((entry) => entry.plain);
      if (owner || wraps) {
        const target = owner || current;
        note(target.idea, outdent(line, target.content));
        // Notes that returned to an outer item close the items inside it.
        items = items.slice(0, items.indexOf(target) + 1);
        continue;
      }
    }
    const section = headings.at(-1)?.idea;
    if (section) {
      items = [];
      note(section, line.trimEnd());
      continue;
    }
    while (items.length && items.at(-1).indent >= indent) items.pop();
    items.push({ indent, plain: true, number: '', content: indent, idea: add(items.at(-1)?.idea, line) });
  }
  if (waiting.some((line) => line.trim())) add(null, 'Pasted text');

  // A block belongs to the item it is indented under, or else to the idea
  // before it. After a blank line it is the section's rather than a list item's.
  function blockOwner(line, separated) {
    const indent = width(line);
    return items.findLast((entry) => indent > entry.indent)?.idea || (separated && headings.at(-1)?.idea) || last;
  }

  // The marker of a list item, or null.
  function readItem(line) {
    const body = line.trimStart();
    let rest = body;
    let number = '';
    const bullet = BULLET.exec(body) || LETTER.exec(body);
    const digits = NUMBER.exec(body);
    if (bullet) rest = body.slice(bullet[0].length);
    else if (/^[-*+•]$/.test(body.trim())) rest = '';
    else if (digits && isListNumber(digits, width(line))) {
      rest = body.slice(digits[0].length);
      number = digits[1];
    }
    const mark = CHECKBOX.exec(rest) || CHECK_MARK.exec(rest);
    const isItem = rest !== body || mark;
    if (!isItem) return null;
    const marker = body.length - rest.length;
    return { text: mark ? rest.slice(mark[0].length) : rest, number, marker, status: mark ? STATUS[mark[1]] || 'done' : null };
  }

  // "3. May" or "1.5 litres" is text unless its neighbours are numbered too.
  function isListNumber(match, indent) {
    const [, number, end] = match;
    const parts = number.split('.');
    const parent = parts.slice(0, -1).join('.');
    if (parts.length > 1) {
      const position = Number(parts.at(-1));
      return items.some((entry) => (position < 2 ? entry.number === parent : entry.number === `${parent}.${position - 1}`));
    }
    if (!end) return false;
    const value = Number(number);
    return value < 2 || numbered.has(`${indent}:${value - 1}`) || numbered.has(`${indent}:${value + 1}`)
      || items.some((entry) => entry.indent === indent && Number(entry.number) > 0 && Number(entry.number) < value);
  }

  // Whether a list item at this indentation goes inside an earlier one.
  function contains(entry, indent, item) {
    if (indent !== entry.indent) return indent > entry.indent;
    if (entry.plain) return true;
    return Boolean(entry.number) && item.number.startsWith(`${entry.number}.`);
  }

  // Iterative: a deeply indented text nests deeper than the call stack allows.
  const queue = [...ideas];
  for (const idea of queue) {
    idea.description = trimBlankLines(idea.notes).join('\n');
    delete idea.notes;
    for (const child of idea.children) queue.push(child);
  }
  const notices = long ? [long === 1 ? 'One line is too long for a title. Its idea has the full text in its notes.'
    : `${long} lines are too long for a title. Their ideas have the full text in their notes.`] : [];
  return { ideas, notices };
}

/** Every idea of an outline in reading order, with its depth. @param {OutlineIdea[]} ideas */
export function outlineRows(ideas) {
  const rows = [];
  const stack = ideas.map((idea) => ({ idea, depth: 0 })).reverse();
  while (stack.length) {
    const row = stack.pop();
    rows.push(row);
    for (let index = row.idea.children.length - 1; index >= 0; index--) stack.push({ idea: row.idea.children[index], depth: row.depth + 1 });
  }
  return rows;
}

// Quotes and tables have no title to give an idea.
const isBlock = (line) => /^[ \t]*[>|]/.test(line);

// A heading without the marks that may close it: "## Title ##".
function headingText(text) {
  const title = text.trim();
  let end = title.length;
  while (title[end - 1] === '#') end--;
  return end === 0 || /[ \t]/.test(title[end - 1]) ? title.slice(0, end).trim() : title;
}

// The column where a line's text starts, with tab stops every four columns.
function width(line) {
  let column = 0;
  for (const character of line) {
    if (character === '\t') column += 4 - column % 4;
    else if (character === ' ') column++;
    else break;
  }
  return column;
}

// Without its first `columns` columns of indentation.
function outdent(line, columns) {
  let column = 0, index = 0;
  while (column < columns && (line[index] === ' ' || line[index] === '\t')) {
    column += line[index] === '\t' ? 4 - column % 4 : 1;
    index++;
  }
  return line.slice(index).trimEnd();
}

function numberedLines(lines) {
  return new Set(lines.flatMap((line) => {
    const match = /^[ \t]*(\d{1,3})[.)][ \t]/.exec(line);
    return match ? [`${width(line)}:${Number(match[1])}`] : [];
  }));
}

function trimBlankLines(lines) {
  let start = 0, end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

// A one-line label without Markdown marks. `original` is the line as written
// when the label leaves some of it out.
function readLabel(raw) {
  const original = raw.trim();
  // More than this never fits, whatever its marks take away.
  const source = original.slice(0, MAX_IDEA_LABEL_LENGTH * 4);
  const { text, lossy } = plainText(source);
  const label = text.replace(/\s+/g, ' ').trim() || source.replace(/\s+/g, ' ');
  if (label.length < MAX_IDEA_LABEL_LENGTH && source === original) return { label, original: lossy ? original : '', shortened: false };
  const start = label.slice(0, MAX_IDEA_LABEL_LENGTH - 1);
  const word = start.lastIndexOf(' ');
  // Never cut a character in half.
  const cut = (word > MAX_IDEA_LABEL_LENGTH / 2 ? start.slice(0, word) : start).replace(/[\ud800-\udbff]$/, '');
  return { label: `${cut.trimEnd()}…`, original, shortened: true };
}

function plainText(markdown) {
  let lossy = false;
  // Code and escaped characters are set aside, so their marks stay.
  const kept = [];
  const keep = (value) => `\ue000${kept.push(value) - 1}\ue001`;
  let text = markdown
    .replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, _marks, code) => keep(code.trim() || code))
    .replace(/\\([!-/:-@[-`{-~])/g, (_, character) => keep(character));
  const link = (label) => { lossy = true; return label; };
  text = text
    .replace(/!\[([^[\]]*)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"]*")?\)/g, (_, alt) => link(alt || 'Image'))
    .replace(/\[([^[\]]+)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"]*")?\)/g, (_, label) => link(label))
    .replace(/!?\[\[([^[\]]+)\]\]/g, (_, target) => link(target.split('|').at(-1)))
    .replace(/<((?:https?:\/\/|mailto:)[^<>\s]+)>/g, (_, url) => keep(url))
    .replace(/https?:\/\/[^\s<>*]+/g, keep);
  for (const pattern of [/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, /(?<![\w*])(\*)(?=[^\s*])(.+?)(?<=[^\s*])\1(?![\w*])/g,
    // __init__ and snake_case are names, not emphasis.
    /(?<!\w)(__)(?![a-z][a-z0-9_]*__)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, /(?<![\w_])(_)(?=[^\s_])(.+?)(?<=[^\s_])\1(?![\w_])/g]) {
    text = text.replace(pattern, '$2');
  }
  text = text.replace(/^#{1,6}[ \t]+/, '');
  return { text: text.replace(/\ue000(\d+)\ue001/g, (mark, position) => kept[position] ?? mark), lossy };
}
