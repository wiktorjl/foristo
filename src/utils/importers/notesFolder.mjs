import { IMAGE_TYPES, detectType } from '../../../shared/assetTypes.mjs';
import { formatAssetLink } from '../../../shared/assetLinks.mjs';
import { embedKind } from '../markdownSyntax.mjs';
import { newTopic } from './topics.mjs';
import { decodeText } from './xmlTree.mjs';

// A folder of Markdown files, such as an Obsidian vault, as one project: every
// file is one idea holding its whole text, and every folder an idea around the
// ones in it. File names stay the titles, so the [[links]] between notes lead to
// the same notes here.

const NOTE = /\.(?:md|markdown|mdown|mkd|txt)$/i;
const IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
const MAX_NOTE_BYTES = 16 * 1024 * 1024;
// Settings and leftovers of other apps and systems, which are not notes.
const isHidden = (path) => path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX' || /^(?:thumbs\.db|desktop\.ini)$/i.test(part));
const inOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const key = (path) => path.normalize('NFC').toLowerCase();
const decode = (address) => { try { return decodeURIComponent(address); } catch { return address; } };

export const isNoteFile = (path) => NOTE.test(path) && !isHidden(path);

/** Applies change to a note's text, but not to code, where a link is only an example. */
export function outsideCode(text, change) {
  let fence = null;
  return text.split('\n').map((line) => {
    const mark = /^[ \t>]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; return line; }
    if (mark) { fence = mark; return line; }
    return line.split(/((?<!`)(`+)(?!`).*?(?<!`)\2(?!`))/).filter((_, index) => index % 3 !== 2)
      .map((part, index) => (index % 2 ? part : change(part))).join('');
  }).join('\n');
}

// The path an address in a note leads to, from the folder the note is in.
function resolvePath(folder, address) {
  const path = address.startsWith('/') ? [] : folder.split('/').filter(Boolean);
  for (const part of address.split('/')) {
    if (part === '..') path.pop();
    else if (part && part !== '.') path.push(part);
  }
  return path.join('/');
}

/**
 * The project in a folder's files, as openDocument expects a format to be read.
 * entries: { path, size, read() }, where read resolves to the bytes. name: what
 * the folder is called, unless all files are in one folder that says it itself.
 */
export function readNotesFolder(entries, name) {
  let files = entries.filter((entry) => !isHidden(entry.path));
  const tops = new Set(files.map(({ path }) => path.split('/')[0]));
  let title = name;
  if (tops.size === 1 && files.every(({ path }) => path.includes('/'))) {
    [title] = tops;
    files = files.map((entry) => ({ ...entry, path: entry.path.slice(title.length + 1) }));
  }
  files.sort((a, b) => inOrder(a.path, b.path));
  const notes = files.filter(({ path }) => NOTE.test(path));

  return { format: 'Markdown notes', sheets: [{ title: '', async read({ files: attached, report }) {
    const root = newTopic({ title });
    const folders = new Map([['', root]]);
    const folder = (path) => {
      const known = folders.get(key(path));
      if (known) return known;
      const topic = newTopic({ title: nameOf(path) });
      folders.set(key(path), topic);
      folder(folderOf(path)).children.push(topic);
      return topic;
    };
    // Folders first, so a note named like the folder beside it or around it
    // becomes the text of that folder instead of a second idea.
    for (const { path } of notes) folder(folderOf(path));

    const byPath = new Map(files.map((entry) => [key(entry.path), entry]));
    const byName = new Map();
    for (const entry of files) if (!byName.has(key(nameOf(entry.path)))) byName.set(key(nameOf(entry.path)), entry);
    const find = (from, address) => byPath.get(key(resolvePath(from, address))) ?? byPath.get(key(address)) ?? byName.get(key(nameOf(address)));

    const used = new Set();
    const titles = new Map();
    const filled = new Set();
    for (const entry of notes) {
      const parent = folderOf(entry.path);
      const noteTitle = nameOf(entry.path).replace(NOTE, '').trim() || 'Untitled idea';
      const beside = folders.get(key(entry.path.replace(NOTE, '')));
      const around = folders.get(key(parent));
      let topic = beside ?? (key(around.title) === key(noteTitle) ? around : null);
      if (!topic || filled.has(topic)) {
        topic = newTopic({ title: noteTitle });
        around.children.push(topic);
      }
      filled.add(topic);
      titles.set(key(noteTitle), (titles.get(key(noteTitle)) ?? 0) + 1);

      if (entry.size > MAX_NOTE_BYTES) throw new Error(`“${entry.path}” is too large for a note. Nothing was imported.`);
      const { text, guessed } = decodeText(await entry.read());
      if (guessed) report.add('characters', noteTitle);
      topic.notes.push(await withFiles(text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), { parent, topic, find, used, attached, report }));
    }
    for (const [title, count] of titles) if (count > 1) report.add('same-name', title);
    for (const { path } of files) if (!NOTE.test(path) && !used.has(path)) report.add('file-unused', undefined, path);
    sortByTitle(root);
    return { root, links: [], title };
  } }] };
}

function sortByTitle(root) {
  const stack = [root];
  while (stack.length) {
    const { children } = stack.pop();
    children.sort((a, b) => inOrder(a.title, b.title));
    stack.push(...children);
  }
}

// The text of a note with its pictures and files attached, and with links to
// other files written as links between notes.
async function withFiles(text, { parent, topic, find, used, attached, report }) {
  const pictures = new Map();
  const attach = (entry) => {
    used.add(entry.path);
    return attached.add(entry.path, { name: nameOf(entry.path), size: entry.size, read: entry.read });
  };
  // Which files are pictures is known only from their bytes.
  const wanted = [];
  outsideCode(text, (part) => {
    for (const match of part.matchAll(/!\[\[([^\]|#]+)[^\]]*\]\]|!?\[[^\]]*\]\(<?([^()\s>]+(?: [^()>]+)?)>?(?:\s+"[^"]*")?\)/g)) wanted.push(match[1] ?? match[2]);
    return part;
  });
  for (const address of new Set(wanted)) {
    const entry = !/^[a-z][a-z0-9+.-]*:/i.test(address) && find(parent, decode(address.split('#')[0]).trim());
    if (entry && !NOTE.test(entry.path) && IMAGE.test(entry.path)) pictures.set(entry, IMAGE_TYPES.includes(detectType(await entry.read())));
  }
  const fileLink = (entry, alt) => {
    const id = attach(entry);
    if (pictures.get(entry)) return `![${alt}](${formatAssetLink(id)})`;
    if (!topic.files.some((file) => file.id === id)) topic.files.push({ id });
    return alt || nameOf(entry.path);
  };
  return outsideCode(text, (part) => part
    .replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (whole, target, label) => {
      if (embedKind(target.trim()) === 'note') return whole;
      const entry = find(parent, target.trim());
      if (!entry) { report.add('file-missing', topic.title, target.trim()); return whole; }
      const alt = nameOf(entry.path).replace(/\.[^.]+$/, '');
      return fileLink(entry, /^\d+(?:x\d+)?$/.test(label ?? '') ? `${alt}|${label}` : label || alt);
    })
    .replace(/(!?)\[([^\]]*)\]\(<?([^()\s>]+(?: [^()>]+)?)>?(?:\s+"[^"]*")?\)/g, (whole, bang, label, address) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(address)) return whole;
      const [path, heading] = decode(address).split('#');
      const entry = find(parent, path);
      if (!entry) { if (bang) report.add('picture-link', topic.title, address); return whole; }
      if (!NOTE.test(entry.path)) return fileLink(entry, label);
      const title = nameOf(entry.path).replace(NOTE, '');
      return `[[${title}${heading ? `#${heading}` : ''}${label && label !== title ? `|${label.replace(/\|/g, '¦')}` : ''}]]`;
    }));
}
