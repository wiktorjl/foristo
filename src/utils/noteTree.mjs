import { isPassingFailure } from './nodeSaveQueue.mjs';
import { compareSiblings, forestRoots, isHierarchy } from '../../shared/hierarchy.mjs';
import { embedKind, frontMatterEnd, parseWikiLink } from './markdownSyntax.mjs';
import { sliceText } from './sliceText.mjs';

// Pure helpers for the notes view. Every idea of the project is a note, and the
// mind map's hierarchy is the folder tree: an idea with ideas under it is a
// folder, listed in the order the map shows them.

export function buildNoteTree(nodes, edges, rootId) {
  const notes = nodes.map((node) => ({ id: node.id, title: node.label }));
  const noteById = new Map(notes.map((note) => [note.id, note]));
  const parentById = new Map();
  const childrenById = new Map();
  for (const edge of edges.filter(isHierarchy).sort(compareSiblings)) {
    if (!noteById.has(edge.source_node_id) || !noteById.has(edge.target_node_id)) continue;
    parentById.set(edge.target_node_id, edge.source_node_id);
    if (!childrenById.has(edge.source_node_id)) childrenById.set(edge.source_node_id, []);
    childrenById.get(edge.source_node_id).push(noteById.get(edge.target_node_id));
  }
  // The project's root, then branches that are not connected to it.
  const roots = forestRoots(nodes, edges, rootId).map((node) => noteById.get(node.id));
  return { notes, noteById, parentById, childrenById, roots, rootId, edges };
}

// Whether tree still describes these ideas, so typing in a note does not
// rebuild and redraw the sidebar.
export function isCurrentNoteTree(tree, nodes, edges, rootId) {
  return Boolean(tree) && tree.edges === edges && tree.rootId === rootId && tree.notes.length === nodes.length
    && nodes.every((node, index) => node.id === tree.notes[index].id && node.label === tree.notes[index].title);
}

// The notes a note is inside, outermost first.
export function notePath(tree, id) {
  const path = [];
  const seen = new Set([id]);
  for (let parent = tree.parentById.get(id); parent && !seen.has(parent); parent = tree.parentById.get(parent)) {
    seen.add(parent);
    path.unshift(tree.noteById.get(parent));
  }
  return path;
}

// Whether a note can move inside parentId: the root stays where it is, and a
// note cannot go inside itself or a note inside it.
export function canMoveNote(tree, id, parentId) {
  return id !== tree.rootId && id !== parentId && tree.noteById.has(id) && tree.noteById.has(parentId)
    && tree.parentById.get(id) !== parentId && !notePath(tree, parentId).some((note) => note.id === id);
}

// Where "New note" adds one: inside the open note when it is a folder, else
// beside it.
export function newNoteParent(tree, activeId) {
  if (!tree.noteById.has(activeId)) return tree.rootId;
  return tree.childrenById.has(activeId) ? activeId : tree.parentById.get(activeId) ?? activeId;
}

const SEARCH_RESULTS = 50;
// Notes whose title or text contains the query, most recently edited first,
// with the text around the first match.
export function searchNotes(nodes, query) {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const results = [];
  for (const node of nodes) {
    const content = node.description || '';
    const at = content.toLowerCase().indexOf(text);
    if (at < 0 && !node.label.toLowerCase().includes(text)) continue;
    const start = Math.max(0, at - 60);
    const end = Math.min(content.length, at + text.length + 120);
    results.push({ id: node.id, title: node.label, updated_at: node.updated_at, excerpt: at < 0 ? ''
      : `${start ? '…' : ''}${sliceText(content, start, end).replace(/\s+/g, ' ').trim()}${end < content.length ? '…' : ''}` });
  }
  return results.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0)).slice(0, SEARCH_RESULTS);
}

// What the toolbar says about a note's text, from the save lanes that hold it.
export function noteSaveStatus(...lanes) {
  const states = lanes.filter(Boolean);
  const failed = states.find((state) => state.status === 'error');
  if (!failed) return states.length ? 'saving' : 'saved';
  if (failed.conflict) return 'conflict';
  if (failed.httpStatus === 404) return 'missing';
  return isPassingFailure(failed) ? 'retrying' : 'error';
}

// Finds the note a [[wikilink]] names, as Obsidian does: by title, ignoring
// case and a trailing ".md"; a path ("Folder/Note") also matches by its last
// part. notes are [id, title] pairs; the first of several equal titles wins.
const linkKey = (text) => String(text || '').trim().replace(/\.md$/i, '').trim().toLowerCase();
export function noteLinkResolver(notes) {
  const byTitle = new Map();
  for (const [id, title] of notes) if (!byTitle.has(linkKey(title))) byTitle.set(linkKey(title), id);
  return (target) => {
    const key = linkKey(target);
    return byTitle.get(key) ?? byTitle.get(key.split('/').pop().trim()) ?? null;
  };
}

// Heading text as the outline shows it: Markdown marks, link targets and
// escapes removed.
function plainHeading(text) {
  return text
    .replace(/(`+)(.+?)\1/g, '$2')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/\*(\S(?:.*?\S)?)\*/g, '$1')
    .replace(/(^|[^\p{L}\p{N}])_(\S(?:.*?\S)?)_(?![\p{L}\p{N}])/gu, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/==(.+?)==/g, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// The headings of a Markdown note in order, each with its level (1-6), text
// and 0-based line. Follows CommonMark closely enough for an outline: # and
// underlined (=== / ---) headings count; code blocks and front matter do not.
export function noteHeadings(content) {
  const lines = String(content || '').split(/\r\n?|\n/);
  const headings = [];
  let start = 0;
  // YAML front matter, as Obsidian writes it, is not part of the outline.
  const end = frontMatterEnd(lines);
  if (end > 0) start = end + 1;
  let fence = null;
  let paragraph = null;
  // After a list item, quote or table row, lines up to the next blank line
  // continue that block, so an underline below them is not a heading.
  let continuing = false;
  for (let index = start; index < lines.length; index++) {
    const line = lines[index];
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = { char: open[1][0], length: open[1].length };
      paragraph = null;
      continuing = false;
      continue;
    }
    if (!line.trim()) { paragraph = null; continuing = false; continue; }
    if (!paragraph && !continuing && /^(?: {4}|\t)/.test(line)) continue;
    const atx = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/);
    if (atx) {
      const text = plainHeading(atx[2] || '');
      if (text) headings.push({ level: atx[1].length, text, line: index });
      paragraph = null;
      continuing = false;
      continue;
    }
    const underline = line.match(/^ {0,3}(=+|-+)[ \t]*$/);
    if (underline && paragraph) {
      const text = plainHeading(paragraph.lines.join(' '));
      if (text) headings.push({ level: underline[1][0] === '=' ? 1 : 2, text, line: paragraph.start });
      paragraph = null;
      continue;
    }
    if (/^ {0,3}(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|\|)/.test(line) || /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
      paragraph = null;
      continuing = true;
      continue;
    }
    if (continuing) continue;
    if (paragraph) paragraph.lines.push(line.trim());
    else paragraph = { start: index, lines: [line.trim()] };
  }
  return headings;
}

// Nest headings under the nearest earlier heading of a higher level, so a
// ### after a # sits inside it even with no ## between them.
export function noteOutline(content) {
  const root = { level: 0, children: [] };
  const stack = [root];
  for (const heading of noteHeadings(content)) {
    while (stack[stack.length - 1].level >= heading.level) stack.pop();
    const node = { ...heading, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }
  return root.children;
}

// Extracts parsed [[wikilinks]] from Markdown content while skipping fenced
// code blocks, inline code spans, and non-note ![[file]] embeds.
export function findWikiLinks(content) {
  const text = String(content || '');
  if (!text.includes('[[')) return [];
  const results = [];
  const lines = text.split(/\r\n?|\n/);
  let fence = null;
  for (const line of lines) {
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = { char: open[1][0], length: open[1].length };
      continue;
    }
    let pos = 0;
    while (pos < line.length) {
      if (line[pos] === '`') {
        const run = /^`+/.exec(line.slice(pos))[0];
        const close = line.indexOf(run, pos + run.length);
        pos = close < 0 ? pos + run.length : close + run.length;
        continue;
      }
      if (line[pos] === '[' && line[pos + 1] === '[') {
        const isEmbed = pos > 0 && line[pos - 1] === '!';
        const close = line.indexOf(']]', pos + 2);
        if (close > pos + 2) {
          const inner = line.slice(pos + 2, close);
          if (!inner.includes('[') && !inner.includes(']')) {
            const parsed = parseWikiLink(inner);
            if (parsed.target && (!isEmbed || embedKind(parsed.target) === 'note')) {
              results.push({ ...parsed, raw: inner });
            }
          }
          pos = close + 2;
          continue;
        }
      }
      pos += 1;
    }
  }
  return results;
}

// Ranks notes/ideas in the open project for [[ autocomplete.
export function searchWikiNotes(notes, query = '', excludeId = null, limit = 10) {
  const q = linkKey(query);
  const scored = [];
  for (const note of notes || []) {
    if (!note || note.id === excludeId) continue;
    const title = String(note.title ?? note.label ?? '').trim();
    if (!title) continue;
    const key = linkKey(title);
    let score;
    if (!q) score = 1;
    else if (key === q) score = 100;
    else if (key.startsWith(q)) score = 70;
    else if (key.includes(q)) score = 40;
    else continue;
    scored.push({ id: note.id, title, score });
  }
  scored.sort((a, b) => (b.score - a.score) || a.title.localeCompare(b.title));
  return scored.slice(0, limit);
}

// Deduplicated outgoing [[wikilinks]] from a note/idea's Markdown text.
export function findOutgoingWikiLinks(content, resolveNote, notesById) {
  const seen = new Set();
  const links = [];
  for (const link of findWikiLinks(content)) {
    const id = resolveNote ? resolveNote(link.target) : null;
    const key = id ? `id:${id}` : `missing:${linkKey(link.target)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = id ? notesById?.get(id) ?? null : null;
    links.push({ link, id, title: item?.title ?? item?.label ?? link.target, exists: Boolean(id) });
  }
  return links;
}

// All other ideas/notes in the open project whose text contains a [[wikilink]]
// resolving to targetId, with the headings of it that they name.
export function findNoteBacklinks(targetId, nodes, resolveNote) {
  if (!targetId || !resolveNote) return [];
  const backlinks = [];
  for (const node of nodes || []) {
    if (!node || node.id === targetId || !node.description || !node.description.includes('[[')) continue;
    const found = findWikiLinks(node.description).filter((link) => resolveNote(link.target) === targetId);
    if (found.length) {
      backlinks.push({ id: node.id, title: node.label || 'Untitled', headings: [...new Set(found.map((link) => link.heading).filter(Boolean))] });
    }
  }
  return backlinks.sort((a, b) => a.title.localeCompare(b.title));
}
