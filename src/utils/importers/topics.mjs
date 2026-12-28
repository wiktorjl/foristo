import { IMAGE_TYPES, detectType, safeFileName } from '../../../shared/assetTypes.mjs';
import { formatAssetLink } from '../../../shared/assetLinks.mjs';
import { MAX_RELATIONSHIP_LABEL_LENGTH } from '../../../shared/formatting.mjs';
import { MAX_IDEA_DESCRIPTION_LENGTH, MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import { MAX_GROUPS_PER_IDEA, MAX_GROUP_LABEL_LENGTH, MAX_GROUP_MEMBERS } from '../../../shared/ideaGroups.mjs';
import { nodeStyle } from '../../../shared/nodeStyle.mjs';
import { MAX_ASSIGNEE_LENGTH, isTaskDueDate, normalizeTask } from '../../../shared/tasks.mjs';
import { OPML_MAX_CROSS_LINKS, OPML_MAX_DEPTH, OPML_MAX_IDEAS } from '../../../shared/opml.mjs';
import { readableText } from './appearance.mjs';
import { brand } from '../../../shared/branding.mjs';

// The form every reader turns its format into: a tree of topics, plus links
// between them. projectFrom makes it a project that the server will
// accept, and reports what had to change.

/** A topic as readers fill it in. */
export const newTopic = (fields) => ({
  id: null, title: '', children: [],
  notes: [],      // Markdown, one entry per block
  details: [],    // [name, value]: what the app has no field for, listed in the notes
  files: [],      // { id, alt?, name?, image? }: files from the collection below
  groups: [],     // { kind, label, color, first, last }: positions in children, or none for the topic itself
  links: [],      // { target, label }: ids of other topics
  task: null, style: {}, emphasis: 'default', icon: 'none', starred: false, folded: false,
  ...fields
});

/**
 * Builds a tree without recursion, since files can nest deeper than the call
 * stack. convert(source, context) returns { topic, below: [[source, context]] }.
 */
export function buildTree(source, context, convert) {
  const top = convert(source, context);
  const stack = [top];
  while (stack.length) {
    const { topic, below } = stack.pop();
    const made = below.map(([child, childContext]) => convert(child, childContext));
    for (const item of made) topic.children.push(item.topic);
    for (let index = made.length - 1; index >= 0; index--) stack.push(made[index]);
  }
  return top.topic;
}

/** The files a document holds. add returns the id for topics and links in notes. */
export function createFiles() {
  const byKey = new Map();
  return {
    // key: the same for each use of a file. read() resolves to its bytes.
    add(key, { name, size, read }) {
      if (!byKey.has(key)) byKey.set(key, { id: `asset_${(byKey.size + 1).toString(16).padStart(32, '0')}`, name: safeFileName(name), size, read });
      return byKey.get(key).id;
    },
    list: () => [...byKey.values()]
  };
}

/** The bytes of a data: URL, or null when it is not one with base64 content. */
export function dataUrlBytes(url) {
  const match = /^data:([\w/+.-]*)[^,]*;base64,([A-Za-z0-9+/=\s%]*)$/i.exec(url);
  if (!match) return null;
  try {
    const binary = atob(decodeURIComponent(match[2]).replace(/\s/g, ''));
    return { type: match[1], bytes: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
  } catch { return null; }
}

/** Adds an image written into the text itself and returns the address for it in notes. */
export function embeddedImage(files, url, name = 'image') {
  const data = dataUrlBytes(url);
  if (!data) return null;
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[detectType(data.bytes) ?? ''] ?? 'bin';
  return formatAssetLink(files.add(url, { name: `${name}.${extension}`, size: data.bytes.length, read: async () => data.bytes }));
}

export const clip = (value, max) => value.slice(0, max).replace(/[\ud800-\udbff]$/, '');
const oneLine = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
const cleanText = (value) => value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
const joinBlocks = (blocks) => blocks.map((block) => cleanText(String(block ?? ''))).filter(Boolean).join('\n\n');

/** A title within the limit, with the full text at the top of the notes when it was longer. */
function fitTitle(title, notes) {
  if (title.length <= MAX_IDEA_LABEL_LENGTH) return { title, notes, shortened: false };
  return { title: `${clip(title, MAX_IDEA_LABEL_LENGTH - 1).trimEnd()}…`, notes: notes.startsWith(title) ? notes : joinBlocks([title, notes]), shortened: true };
}

// Loads each file once and keeps those the server will accept. limits: see
// GET /api/import-limits.
async function loadFiles(list, uses, limits, report) {
  const kept = new Map();
  let bytesLeft = limits.storageBytes;
  for (const file of list) {
    const ideas = uses.get(file.id);
    if (!ideas) continue;
    const refuse = (kind) => { for (const idea of ideas) report.add(kind, idea, file.name); };
    if (file.size > limits.maxBytes) { refuse('file-large'); continue; }
    if (kept.size >= limits.maxPerMap) { refuse('file-many'); continue; }
    const bytes = await file.read();
    if (!bytes.length) { refuse('file-empty'); continue; }
    if (bytes.length > limits.maxBytes) { refuse('file-large'); continue; }
    const type = detectType(bytes);
    if (!limits.allowedTypes.includes(type)) { refuse('file-type'); continue; }
    if (bytes.length > bytesLeft) { refuse('file-storage'); continue; }
    bytesLeft -= bytes.length;
    // A Blob keeps the bytes out of this page's memory while the rest is read.
    kept.set(file.id, { id: file.id, name: file.name, image: IMAGE_TYPES.includes(type), content: new Blob([bytes]) });
  }
  return kept;
}

const NOTE_FILE = /(!?)\[([^[\]\n]*)\]\(turbo-asset:\/\/(asset_[a-f0-9]{32})\)/g;

/** The task with only the values the app accepts; the rest is listed as details. */
function fitTask(topic) {
  if (!topic.task) return null;
  const { status = null, priority = null, due = null, people = [] } = topic.task;
  const names = [...new Set(people.map(oneLine).filter(Boolean))];
  const assignee = names.join(', ');
  const fits = assignee.length <= MAX_ASSIGNEE_LENGTH;
  if (!fits) topic.details.push(['Assigned to', assignee]);
  if (due && !isTaskDueDate(due)) topic.details.push(['Due', due]);
  const task = { status, priority, due_date: due && isTaskDueDate(due) ? due : null, assignee: fits && assignee ? assignee : null };
  return Object.values(task).some(Boolean) ? normalizeTask(task) : null;
}

/**
 * A project from a tree of topics: ideas in outline order with their
 * parent's index, the links, the files to embed, and which ideas were folded.
 */
export async function projectFrom({ title, root, links = [] }, { files, report, limits }) {
  const ideas = [];
  const indexes = new Map();
  const indexByTopic = new Map();
  const topics = [];
  const stack = [{ topic: root, parent: -1, depth: 0 }];
  const allLinks = [...links];
  while (stack.length) {
    const { topic, parent, depth } = stack.pop();
    if (ideas.length >= OPML_MAX_IDEAS) throw new Error(`This file has more than ${OPML_MAX_IDEAS.toLocaleString('en-US')} ideas, the most ${brand.name} can import at once. Split it into smaller maps.`);
    if (depth > OPML_MAX_DEPTH - 3) throw new Error(`This file has more than ${(OPML_MAX_DEPTH - 2).toLocaleString('en-US')} levels, the most ${brand.name} can import.`);
    const index = ideas.length;
    const written = cleanText(topic.title);
    // Several lines are a paragraph: the first is the title, and the notes keep them all.
    const lines = written.split('\n').filter((line) => line.trim());
    if (lines.length > 3) { topic.notes.unshift(written); report.add('shortened', lines[0]); }
    let label = oneLine(lines.length > 3 ? lines[0] : written);
    if (!label) { label = topic.files.some((file) => file.image) ? 'Image' : 'Untitled idea'; if (index) report.add('unnamed'); }
    const task = fitTask(topic);
    if (topic.details.length) report.add('details', label);
    const readable = readableText(topic.style);
    if (readable.changed) report.add('text-color', label);
    ideas.push({ parent, depth, label, data: { emphasis: topic.emphasis, icon: topic.icon, is_starred: topic.starred ? 1 : 0, task, style: nodeStyle(readable.style) } });
    topics.push(topic);
    indexByTopic.set(topic, index);
    if (topic.id && !indexes.has(topic.id)) indexes.set(topic.id, index);
    for (const link of topic.links) allLinks.push({ source: topic.id, ...link });
    for (let child = topic.children.length - 1; child >= 0; child--) stack.push({ topic: topic.children[child], parent: index, depth: depth + 1 });
  }

  const crossLinks = [];
  const seen = new Set();
  for (const link of allLinks) {
    const source = indexes.get(link.source), target = indexes.get(link.target);
    if (source === undefined || target === undefined || source === target) {
      const known = source ?? target;
      report.add(source === target && source !== undefined ? 'link-self' : 'link-target', ideas[known]?.label);
      if (oneLine(link.label)) topics[known ?? 0].details.push(['Connection', oneLine(link.label)]);
      continue;
    }
    const text = oneLine(link.label);
    const key = `${source}:${target}:${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (crossLinks.length >= OPML_MAX_CROSS_LINKS) throw new Error(`This file has more than ${OPML_MAX_CROSS_LINKS.toLocaleString('en-US')} connections, the most ${brand.name} can import.`);
    if (text.length > MAX_RELATIONSHIP_LABEL_LENGTH) {
      report.add('link-label', ideas[source].label);
      topics[source].details.push([`Connection to ${ideas[target].label}`, text]);
    }
    crossLinks.push({ source, target, label: text.length > MAX_RELATIONSHIP_LABEL_LENGTH ? `${clip(text, MAX_RELATIONSHIP_LABEL_LENGTH - 1)}…` : text });
  }

  const uses = new Map();
  topics.forEach((topic, index) => {
    const use = (id) => { if (!uses.has(id)) uses.set(id, new Set()); uses.get(id).add(ideas[index].label); };
    for (const file of topic.files) use(file.id);
    for (const note of topic.notes) for (const match of String(note ?? '').matchAll(NOTE_FILE)) use(match[3]);
  });
  const kept = await loadFiles(files.list(), uses, limits, report);

  const folded = [];
  const groups = ideas.map(() => []);
  topics.forEach((topic, index) => {
    if (topic.folded && topic.children.length) folded.push(index);
    for (const group of topic.groups) {
      const members = group.first === undefined ? [index] : topic.children.slice(group.first, group.last + 1).map((child) => indexByTopic.get(child));
      // One idea alone owns its group; it may be a child of this one.
      const owned = groups[members.length === 1 ? members[0] : index];
      if (!members.length || members.length > MAX_GROUP_MEMBERS || owned.length >= MAX_GROUPS_PER_IDEA) { report.add('group', ideas[index].label, group.label || undefined); continue; }
      const label = oneLine(group.label);
      const long = label.length > MAX_GROUP_LABEL_LENGTH;
      if (long) {
        report.add('group-label', ideas[index].label);
        topic.details.push([group.kind === 'summary' ? 'Summary' : 'Boundary', label]);
      }
      owned.push({ id: `group_${index}_${owned.length}`, kind: group.kind, color: group.color || 'default',
        label: long ? `${clip(label, MAX_GROUP_LABEL_LENGTH - 1)}…` : label, node_ids: members });
    }
  });

  const continuations = [];
  topics.forEach((topic, index) => {
    const idea = ideas[index];
    idea.data.groups = groups[index];
    // Values may span lines; a list item is one.
    const details = topic.details.map(([name, value]) => `- **${oneLine(name).replace(/:$/, '')}:** ${oneLine(value)}`).join('\n');
    let notes = joinBlocks([...topic.notes, details]).replace(NOTE_FILE, (link, bang, alt, id) => (kept.has(id) ? link : `*(${alt || 'file'}: not imported)*`));
    const fitted = fitTitle(idea.label, notes);
    if (fitted.shortened) report.add('shortened', idea.label);
    idea.label = fitted.title;
    notes = fitted.notes;
    // What is written after the list starts a paragraph of its own.
    if (details && notes.endsWith(oneLine(topic.details.at(-1)[1]))) notes += '\n\n';
    idea.description = clip(notes, MAX_IDEA_DESCRIPTION_LENGTH);
    if (idea.description.length < notes.length) {
      report.add('continued', idea.label);
      continuations.push({ after: index, rest: notes.slice(idea.description.length) });
    }
    const references = topic.files.filter((file, position) => kept.has(file.id) && topic.files.findIndex((other) => other.id === file.id) === position);
    for (const file of references.splice(limits.maxPerNode)) report.add('file-many', idea.label, kept.get(file.id).name);
    idea.data.asset_ids = references.map((file) => file.id);
    idea.data.images = references.filter((file) => kept.get(file.id).image && file.image).map((file) => ({ asset_id: file.id, alt: clip(oneLine(file.alt), 2000) }));
    idea.data.attachment_labels = Object.fromEntries(references.filter((file) => file.name && oneLine(file.name) !== kept.get(file.id).name)
      .map((file) => [file.id, clip(oneLine(file.name).replace(/[\u202a-\u202e\u2066-\u2069]/g, ''), 180).trim()]).filter(([, name]) => name));
  });

  const project = { title: clip(oneLine(title), 200).trim() || ideas[0].label.slice(0, 200), ideas, links: crossLinks, files: [...kept.values()], folded };
  return continuations.length ? withContinuations(project, continuations) : project;
}

// Notes over the limit go on in ideas of their own, first below the idea. The
// places of all later ideas move, and with them every reference by place.
function withContinuations(project, continuations) {
  const ideas = [];
  const moved = [];
  const pending = new Map(continuations.map(({ after, rest }) => [after, rest]));
  project.ideas.forEach((idea, index) => {
    moved[index] = ideas.length;
    ideas.push({ ...idea, parent: idea.parent < 0 ? -1 : moved[idea.parent] });
    for (let rest = pending.get(index) ?? ''; rest;) {
      const part = clip(rest, MAX_IDEA_DESCRIPTION_LENGTH);
      rest = rest.slice(part.length);
      ideas.push({ parent: moved[index], depth: idea.depth + 1, label: `${clip(idea.label, MAX_IDEA_LABEL_LENGTH - 12)} (continued)`, description: part, data: {} });
    }
  });
  for (const idea of ideas) if (idea.data.groups?.length) idea.data = { ...idea.data, groups: idea.data.groups.map((group) => ({ ...group, node_ids: group.node_ids.map((index) => moved[index]) })) };
  return { ...project, ideas, folded: project.folded.map((index) => moved[index]), links: project.links.map((link) => ({ ...link, source: moved[link.source], target: moved[link.target] })) };
}
