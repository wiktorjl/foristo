import { MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import { frontMatterEnd } from '../markdownSyntax.mjs';
import { clip } from './topics.mjs';

// A Markdown document as an outline: headings and list items become ideas, and
// everything between them (paragraphs, tables, quotes, code) the notes of the
// idea it follows, as written.

const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const UNDERLINE = /^ {0,3}(=+|-{2,})[ \t]*$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const TASK = /^\[([ xX/-])\](?:[ \t]+(.*))?$/;
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const DEFINITION = /^ {0,3}\[(?!\^)([^\]]+)\]:[ \t]*<?([^\s>]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/;
const TASK_STATUS = { ' ': 'todo', x: 'done', X: 'done', '/': 'in_progress', '-': 'canceled' };

const width = (space) => { let column = 0; for (const char of space) column += char === '\t' ? 4 - (column % 4) : 1; return column; };
// The line without up to `columns` of its indentation.
function dedent(line, columns) {
  let column = 0, index = 0;
  while (index < line.length && column < columns && (line[index] === ' ' || line[index] === '\t')) column += line[index++] === '\t' ? 4 - (column % 4) : 1;
  return ' '.repeat(Math.max(0, column - columns)) + line.slice(index);
}

// The text of a title without Markdown's marks; code keeps its content.
function plainTitle(text) {
  return text.split(/(`[^`]+`)/).map((part, index) => (index % 2 ? part.slice(1, -1) : part
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
    .replace(/(\*\*\*|\*\*|~~|==)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}_])(__|_)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, '$2')
    .replace(/(?<!\*)\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?!\*)/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1'))).join('').trim();
}

// Links by reference keep working when their definition is in another idea's notes.
function inlineReferences(lines) {
  const addresses = new Map();
  const kept = [];
  let fence = null;
  for (const line of lines) {
    const mark = FENCE.exec(line)?.[2];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    const definition = !fence && !mark && DEFINITION.exec(line);
    if (definition) addresses.set(definition[1].trim().toLowerCase(), definition[2]);
    else kept.push(line);
  }
  if (!addresses.size) return lines;
  const address = (name) => addresses.get(name.trim().toLowerCase());
  fence = null;
  return kept.map((line) => {
    const mark = FENCE.exec(line)?.[2];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) { fence = fence ? null : mark; return line; }
    if (fence) return line;
    return line.replace(/(?<!`)(`+)(?!`)[^`]*\1(?!`)|\[([^[\]]+)\](?:\[([^[\]]*)\])?(?![([:])/g, (whole, code, text, name) =>
      (code || !text || address(name || text) === undefined ? whole : `[${text}](${address(name || text)})`));
  });
}

/**
 * Reads Markdown or plain text. Text without any headings or lists gives an
 * idea per line, nested by indentation.
 * @param {string} text
 * @returns {{title: string, preamble: string, ideas: any[], notices: string[], footnotes: number, shortened: string[]}}
 * title is what the front matter names, preamble the front matter and the text
 * before the first idea; ideas are { label, description, children, task? }.
 */
export function parseMarkdownOutline(text) {
  let lines = String(text).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n');
  const matterEnd = frontMatterEnd(lines);
  const matter = matterEnd > 0 ? lines.slice(0, matterEnd + 1) : [];
  lines = inlineReferences(lines.slice(matter.length));
  const title = matter.map((line) => /^title:[ \t]*(["']?)(.+?)\1[ \t]*$/i.exec(line)?.[2]).find(Boolean) ?? '';
  const top = { level: 0, indent: -1, idea: { children: [], notes: [] } };
  const structured = lines.some((line, index) => HEADING.test(line) || (ITEM.test(line) && !RULE.test(line)) || FENCE.test(line)
    || (index > 0 && UNDERLINE.test(line) && lines[index - 1].trim() && /=/.test(line)));
  if (structured) readBlocks(lines, top);
  else readLines(lines, top);
  const { children: ideas, notes } = top.idea;
  const shortened = [];
  const stack = [...ideas];
  while (stack.length) {
    const idea = stack.pop();
    if (idea.shortened) shortened.push(idea.label);
    idea.description = textOfLines(idea.notes);
    delete idea.shortened;
    delete idea.notes;
    for (const child of idea.children) stack.push(child);
  }
  const footnotes = lines.filter((line) => /^ {0,3}\[\^[^\]]+\]:/.test(line)).length;
  const notices = [
    ...(shortened.length ? [`${shortened.length} ${shortened.length === 1 ? 'title was' : 'titles were'} too long, so the full text opens the notes.`] : []),
    ...(footnotes ? [`${footnotes} ${footnotes === 1 ? 'footnote is' : 'footnotes are'} kept as plain text in the notes.`] : [])
  ];
  return { title, preamble: textOfLines([...matter, ...(matter.length ? [''] : []), ...notes]), ideas, notices, footnotes, shortened };
}

function textOfLines(lines) {
  const first = lines.findIndex((line) => line.trim());
  return first < 0 ? '' : lines.slice(first).join('\n').trimEnd();
}

function newIdea(text) {
  const task = TASK.exec(text);
  const written = (task ? task[2] ?? '' : text).trim();
  // Marks far beyond the limit cannot matter, except the end of an embedded image.
  const title = plainTitle(written.replace(/\(data:[^()\s]*\)/g, '()').slice(0, 4 * MAX_IDEA_LABEL_LENGTH));
  const shortened = title.length > MAX_IDEA_LABEL_LENGTH;
  const label = shortened ? `${clip(title, MAX_IDEA_LABEL_LENGTH - 1).trimEnd()}…` : title;
  return { label, shortened, notes: shortened || written.includes('](') ? [written] : [], children: [],
    ...(task ? { task: { status: TASK_STATUS[task[1]], priority: null, due_date: null, assignee: null } } : {}) };
}

function readBlocks(lines, top) {
  // Open headings and list items, outermost first. indent is the item's marker
  // column, content the column its text starts at.
  let open = [top];
  let blank = false;
  let fence = null;
  // Lines right below a list item go on with its title.
  let titled = null;
  const current = () => open.at(-1);
  const finishTitle = () => {
    if (titled && titled.lines.length > 1) {
      const { label, shortened, notes } = newIdea(titled.lines.join(' '));
      Object.assign(titled.idea, { label, shortened, notes });
    }
    titled = null;
  };
  const note = (line) => {
    const { idea } = current();
    if (blank && idea.notes.length) idea.notes.push('');
    idea.notes.push(line);
    blank = false;
  };
  lines.forEach((line, row) => {
    if (fence) {
      const text = dedent(line, fence.indent);
      const end = FENCE.exec(text);
      if (end && end[2][0] === fence.mark[0] && end[2].length >= fence.mark.length && !end[3].trim()) { current().idea.notes.push('```'); fence = null; }
      else current().idea.notes.push(text);
      return;
    }
    if (!line.trim()) { blank = true; finishTitle(); return; }
    const indent = width(/^[ \t]*/.exec(line)[0]);
    const inList = current().content !== undefined;
    const item = ITEM.exec(line);
    const isItem = item && !RULE.test(line) && (item[4]?.trim() || inList) && (indent < 4 || inList);
    // Text that is not indented further than a list item is no longer part of it.
    const closeLists = (column) => { while (current().content !== undefined && column <= current().indent) open.pop(); };

    const start = FENCE.exec(line);
    if (start && !(start[2][0] === '`' && start[3].includes('`')) && (indent < 4 || inList)) {
      finishTitle();
      closeLists(indent);
      note(`\`\`\`${start[3].trim()}`);
      fence = { mark: start[2], indent };
      return;
    }
    const heading = indent < 4 && HEADING.exec(line);
    const underlined = !heading && !inList && indent < 4 && !isItem && !RULE.test(line) && !/^ {0,3}(?:>|\|)/.test(line) && lines[row + 1]?.trim() && UNDERLINE.test(lines[row + 1])
      && (row === 0 || !lines[row - 1].trim() || HEADING.test(lines[row - 1])) && 2 - Number(lines[row + 1].includes('='));
    if (heading || underlined) {
      finishTitle();
      const level = heading ? heading[1].length : underlined;
      open = open.filter((entry) => entry.content === undefined && entry.level < level);
      const idea = newIdea(heading ? heading[2].trim().replace(/(?:^|[ \t])#+$/, '') : line);
      current().idea.children.push(idea);
      open.push({ level, idea });
      blank = false;
      if (underlined) lines[row + 1] = '';
      return;
    }
    if (isItem) {
      finishTitle();
      // Two columns further in make a child, as in lists that are not aligned exactly.
      while (current().content !== undefined && indent < current().indent + 2) open.pop();
      const idea = newIdea(item[4] ?? '');
      current().idea.children.push(idea);
      open.push({ indent, content: indent + item[2].length + Math.min(4, width(item[3] ?? ' ')), idea });
      titled = { idea, lines: [item[4] ?? ''] };
      blank = false;
      return;
    }
    if (titled && !blank && !/^[ \t]*[>|]/.test(line) && !RULE.test(line)) { titled.lines.push(line.trim()); return; }
    finishTitle();
    if (inList && (blank || RULE.test(line))) closeLists(indent);
    note(dedent(line, current().content ?? 0).trimEnd());
  });
  finishTitle();
  if (fence) current().idea.notes.push('```');
}

function readLines(lines, top) {
  const open = [top];
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = width(/^[ \t]*/.exec(line)[0]);
    while (open.at(-1).indent >= indent) open.pop();
    const idea = newIdea(line.trim());
    open.at(-1).idea.children.push(idea);
    open.push({ indent, idea });
  }
}
