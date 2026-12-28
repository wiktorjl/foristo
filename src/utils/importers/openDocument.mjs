import { OPML_IMPORT_LIMIT, OPML_IMPORT_MAX_BYTES } from '../../../shared/opml.mjs';
import { readFreeMind } from './freemind.mjs';
import { layoutProject } from './importLayout.mjs';
import { createReport } from './importReport.mjs';
import { parseMarkdownOutline } from './markdown.mjs';
import { isNoteFile, readNotesFolder } from './notesFolder.mjs';
import { readMindManager, readMindManagerXml } from './mindmanager.mjs';
import { opmlDocument } from './opmlDocument.mjs';
import { opmlOutline } from './opmlOutline.mjs';
import { createFiles, embeddedImage, newTopic, projectFrom } from './topics.mjs';
import { readXmind } from './xmind.mjs';
import { decodeText } from './xmlTree.mjs';
import { openZip } from './zip.mjs';
import { brand } from '../../../shared/branding.mjs';

// Opens a file of any format the app imports, recognized by its content; the
// name only decides whether text is Markdown. Runs in a worker (importWorker.js).

const MAX_TEXT_BYTES = 256 * 1024 * 1024;
const MAX_ZIPPED_FILE_BYTES = 256 * 1024 * 1024;
const nameWithoutEnding = (name) => name.replace(/\.[^.]{1,10}$/, '').trim() || 'Imported project';
const TEXT_NAME = /(?:\.(?:md|markdown|mdown|mkd|txt|text)|^[^.]*)$/i;
const FORMATS = 'OPML, Xmind, Markdown, FreeMind, Freeplane or MindManager';
const refuse = (what) => new Error(`This file is ${what}. Choose an ${FORMATS} file.`);

/** The name of the first element, or null when the text is not XML. */
function rootElement(text) {
  let at = 0;
  const start = text.replace(/^\ufeff/, '');
  const skip = /\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>)/iy;
  while (skip.lastIndex = at, skip.test(start)) at = skip.lastIndex;
  const tag = /\s*<([A-Za-z_][\w.:-]*)/y;
  tag.lastIndex = at;
  return tag.exec(start)?.[1] ?? null;
}

async function recognize(file) {
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const startsWith = (text) => [...text].every((char, index) => head[index] === char.charCodeAt(0));
  if (startsWith('PK\x03\x04')) {
    const archive = await openZip(file);
    if (archive.has('Document.xml')) return readMindManager(archive);
    if (archive.has('content.json') || archive.has('content.xml')) return readXmind(archive);
    if (!archive.has('[Content_Types].xml') && archive.names.some((path) => isNoteFile(path) && !/\.txt$/i.test(path))) {
      return readNotesFolder(archive.names.map((path) => ({ path, size: archive.size(path), read: () => archive.read(path, MAX_ZIPPED_FILE_BYTES) })), nameWithoutEnding(file.name));
    }
    throw refuse(archive.has('[Content_Types].xml') ? 'an Office document' : 'a zip archive without a mind map or Markdown notes');
  }
  if (startsWith('PK\x05\x06')) throw refuse('an empty zip archive');
  if (startsWith('%PDF-')) throw refuse('a PDF');
  if (startsWith('\x89PNG') || startsWith('\xff\xd8\xff') || startsWith('GIF8')) throw refuse('an image');
  // Password-protected Office documents and very old MindManager maps.
  if (startsWith('\xd0\xcf\x11\xe0')) throw refuse(`in an old or protected format that ${brand.name} cannot read`);
  const { text: start } = decodeText(head.at(-1) >= 0x80 ? head.subarray(0, head.findLastIndex((byte) => byte < 0x80) + 1) : head);
  if (start.includes('\0')) throw refuse('not a text file');
  const element = rootElement(start);
  const local = element?.slice(element.indexOf(':') + 1);
  if (local === 'opml') return { format: 'OPML' };
  if (!['map', 'Map', 'node'].includes(local) && !TEXT_NAME.test(file.name)) {
    // The server's own check says best what is wrong with it.
    if (/\.(?:opml|xml)$/i.test(file.name)) return { format: 'OPML' };
    throw refuse(!start.trim() ? 'empty' : /^\s*[[{]/.test(start) ? 'a JSON file' : element ? `an XML file of another kind (<${element.slice(0, 40)}>)` : 'plain text with a name for another format');
  }
  if (file.size > MAX_TEXT_BYTES) throw new Error('This file has more text than one project can hold. Split it into smaller files.');
  const { text, guessed } = decodeText(new Uint8Array(await file.arrayBuffer()));
  if (local === 'map') return readFreeMind(text);
  if (local === 'Map') return readMindManagerXml(text);
  if (!text.trim()) throw refuse('empty');
  return readMarkdown(text, guessed);
}

const DATA_IMAGE = /!\[([^[\]\n]*)\]\((data:image\/[^()\s]+)\)/g;
const LOCAL_IMAGE = /!\[[^[\]\n]*\]\((?!data:|turbo-asset:)[^()\n]+\)/gi;

function readMarkdown(text, guessed) {
  return { format: 'Markdown', sheets: [{ title: '', read({ files, report, name }) {
    const outline = parseMarkdownOutline(text);
    if (guessed) report.add('characters');
    for (let count = 0; count < outline.footnotes; count++) report.add('footnotes');
    for (const title of outline.shortened) report.add('shortened', title);
    const single = outline.ideas.length === 1;
    const root = newTopic({ title: outline.title || name });
    const stack = [];
    const topicFrom = (idea, topic = newTopic({ title: idea.label })) => {
      topic.task = idea.task ?? null;
      const image = idea.description.replace(DATA_IMAGE, (whole, alt, url) => { const link = embeddedImage(files, url, alt || 'image'); return link ? `![${alt}](${link})` : whole; });
      for (const match of image.matchAll(LOCAL_IMAGE)) report.add('picture-link', topic.title, match[0].slice(0, 100));
      topic.notes.push(image);
      stack.push([idea, topic]);
      return topic;
    };
    if (outline.preamble) topicFrom({ description: outline.preamble, children: [] }, root);
    if (single) { root.title = outline.ideas[0].label; topicFrom(outline.ideas[0], root); }
    else for (const idea of outline.ideas) root.children.push(topicFrom(idea));
    while (stack.length) { const [idea, topic] = stack.pop(); for (const child of idea.children) topic.children.push(topicFrom(child)); }
    return { root, links: [], title: outline.title };
  } }] };
}

// A copied sheet can repeat the ids of the original. Its connections belong to
// its own topics; links to a topic only another sheet has still lead there.
function separateIds(parts) {
  const used = new Set();
  parts.forEach((part, sheet) => {
    const topics = [part.root];
    for (const topic of topics) for (const child of topic.children) topics.push(child);
    const renamed = new Map(topics.filter(({ id }) => id && used.has(id)).map(({ id }) => [id, `${sheet}:${id}`]));
    const own = (id) => renamed.get(id) ?? id;
    for (const topic of topics) {
      topic.id = own(topic.id);
      for (const link of topic.links) link.target = own(link.target);
      if (topic.id) used.add(topic.id);
    }
    part.links = part.links.map((link) => ({ ...link, source: own(link.source), target: own(link.target) }));
  });
}

// Several files at once, or a folder: { name, entries: [{ path, file }] }.
function recognizeSeveral({ name, entries }) {
  if (!entries.some(({ path }) => isNoteFile(path))) throw new Error('There are no Markdown files among these. Several files or a folder can be opened together only as notes; open other maps one at a time.');
  return readNotesFolder(entries.map(({ path, file }) => ({ path, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) })), name);
}

/**
 * Opens a File, or several as { name, entries }. For OPML the result is
 * { format: 'OPML', preview } and the file itself is what to import; otherwise
 * { format, sheets, build(choice, limits) }, where choice is the index of a sheet
 * or 'all' and limits is what GET /api/import-limits says; build returns { title, ideas, notices, opml, folded }.
 */
export async function openDocument(file) {
  const found = file.entries ? recognizeSeveral(file) : await recognize(file);
  const name = file.entries ? file.name : nameWithoutEnding(file.name);
  if (found.format === 'OPML') return { format: 'OPML', preview: await opmlOutline(file, name) };
  const { format, sheets } = found;
  return {
    format,
    sheets: sheets.map((sheet, index) => sheet.title.replace(/\s+/g, ' ').trim() || `Sheet ${index + 1}`),
    async build(choice, limits) {
      const report = createReport();
      const files = createFiles();
      const context = { files, report, name };
      let read;
      if (sheets.length > 1 && choice === 'all') {
        const parts = sheets.map((sheet) => ({ ...sheet.read(context), sheet: sheet.title.trim() }));
        separateIds(parts);
        const root = newTopic({ title: name, children: parts.map((part) => part.root) });
        for (const { root: top, sheet } of parts) if (sheet && sheet !== top.title.trim()) top.details.unshift(['Sheet', sheet]);
        read = { root, links: parts.flatMap((part) => part.links) };
      } else {
        const sheet = sheets[choice === 'all' ? 0 : choice];
        read = await sheet.read(context);
        if (sheets.length > 1 && sheet.title.trim()) read.title = `${name} – ${sheet.title.trim()}`;
        // A map is known by what its center says; file names lose spaces and accents.
        else if (sheets.length === 1) read.title ||= read.root.title.replace(/\s+/g, ' ').trim();
      }
      const project = await projectFrom({ title: read.title || name, root: read.root, links: read.links }, { files, report, limits });
      const encoder = new TextEncoder();
      const textBytes = project.ideas.reduce((sum, idea) => sum + encoder.encode(idea.label).length + encoder.encode(idea.description).length, 0);
      if (textBytes > limits.projectTextBytes) throw new Error(`This map has more than ${Math.round(limits.projectTextBytes / 1024 / 1024)} MB of notes, which is the limit for one project. Split it into smaller maps.`);
      const opml = await opmlDocument(project, layoutProject(project.ideas, project.folded));
      if (opml.size > OPML_IMPORT_MAX_BYTES) throw new Error(`With its attachments this map is larger than ${OPML_IMPORT_LIMIT}, the most ${brand.name} can import at once. Remove large attachments or split the map.`);
      return { title: project.title, ideas: project.ideas.map(({ label, depth }) => ({ label, depth })), notices: report.notices(), opml, folded: project.folded };
    }
  };
}
