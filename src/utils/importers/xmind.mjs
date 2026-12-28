import { MAX_BORDER_WIDTH, MAX_LINE_WIDTH } from '../../../shared/nodeStyle.mjs';
import { calendarDate, hexColor, numberedPriority, paletteColor, progressStatus, strokeWidth } from './appearance.mjs';
import { createReferences } from './references.mjs';
import { htmlToMarkdown, xmlToMarkdown } from './richText.mjs';
import { buildTree, newTopic } from './topics.mjs';
import { childOf, childrenOf, decodeText, parseXml, textOf } from './xmlTree.mjs';

// Xmind files are zip archives. Current versions store content.json, Xmind 8 and
// older content.xml with styles.xml and comments.xml. Each kind of topic is first
// brought into one shape (jsonTopic, xmlTopic), which topicFrom then maps.

const MAX_CONTENT_BYTES = 256 * 1024 * 1024;
const PASSWORD = 'This Xmind file is protected with a password. In Xmind, remove the password and save the file, then import it again.';
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
const words = (value) => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** @param {Awaited<ReturnType<typeof import('./zip.mjs').openZip>>} archive */
export async function readXmind(archive) {
  const text = async (name) => decodeText(await archive.read(name, MAX_CONTENT_BYTES)).text;
  for (const name of ['manifest.json', 'META-INF/manifest.xml']) {
    if (archive.has(name) && (await text(name)).includes('encryption-data')) throw new Error(PASSWORD);
  }
  // Current files also hold a content.xml, which only tells old versions to update.
  if (archive.has('content.json')) {
    const source = await text('content.json');
    let sheets;
    try { sheets = JSON.parse(source); } catch { throw new Error(/^\s*[[{]/.test(source) ? 'This Xmind file is damaged: its content.json cannot be read. Save it again in Xmind.' : PASSWORD); }
    sheets = list(Array.isArray(sheets) ? sheets : [sheets]).filter((sheet) => sheet.rootTopic && typeof sheet.rootTopic === 'object');
    if (!sheets.length) throw new Error('This Xmind file contains no mind map.');
    return { format: 'Xmind', sheets: sheets.map((sheet) => ({ title: words(sheet.title), read: (context) => readSheet(jsonSheet(sheet), archive, context) })) };
  }
  const content = parseXml(await text('content.xml'), 'Xmind file');
  if (content?.name !== 'xmap-content') throw new Error('This Xmind file is damaged: its content.xml holds no mind map.');
  const sheets = childrenOf(content, 'sheet').filter((sheet) => childOf(sheet, 'topic'));
  if (!sheets.length) throw new Error('This Xmind file contains no mind map.');
  const styles = new Map();
  if (archive.has('styles.xml')) {
    for (const group of parseXml(await text('styles.xml'), 'Xmind file').children) {
      for (const style of childrenOf(group, 'style')) styles.set(style.attrs.id, Object.assign({}, ...style.children.filter((child) => typeof child !== 'string').map((child) => child.attrs)));
    }
  }
  const comments = new Map();
  if (archive.has('comments.xml')) {
    for (const comment of childrenOf(parseXml(await text('comments.xml'), 'Xmind file'), 'comment')) {
      const id = comment.attrs['object-id'];
      if (!comments.has(id)) comments.set(id, []);
      comments.get(id).push({ author: comment.attrs.author, time: comment.attrs.time, text: textOf(childOf(comment, 'content')) });
    }
  }
  return { format: 'Xmind 8', sheets: sheets.map((sheet) => ({ title: textOf(childOf(sheet, 'title')),
    read: (context) => readSheet(xmlSheet(sheet, { styles, comments }), archive, context) })) };
}

const jsonStyle = (item) => Object.fromEntries(Object.entries(item?.style?.properties ?? {}).map(([name, value]) => [name.slice(name.indexOf(':') + 1), words(value)]));

function jsonSheet(sheet) {
  return {
    topic: sheet.rootTopic, normalize: jsonTopic,
    legend: sheet.legend?.visibility === 'visible',
    relationships: list(sheet.relationships).map((item) => ({ from: item.end1Id, to: item.end2Id, title: words(item.title), styled: Boolean(item.style?.properties) }))
  };
}

function jsonTopic(item) {
  const children = item.children && typeof item.children === 'object' ? item.children : {};
  const notes = item.notes || {};
  const paragraphs = list(notes.html?.content?.paragraphs);
  return {
    id: item.id, title: words(item.title), href: words(item.href), folded: item.branch === 'folded', structure: words(item.structureClass),
    styledTitle: list(item.attributedTitle).length > 1,
    image: words(item.image?.src), markers: list(item.markers).map((marker) => words(marker.markerId)),
    labels: Array.isArray(item.labels) ? item.labels.map(words) : [],
    attached: list(children.attached), detached: list(children.detached), callouts: list(children.callout), summaryTopics: list(children.summary),
    boundaries: list(item.boundaries).map((boundary) => ({ id: boundary.id, range: words(boundary.range), title: words(boundary.title), style: jsonStyle(boundary) })),
    summaries: list(item.summaries).map((summary) => ({ id: summary.id, range: words(summary.range), topicId: summary.topicId, style: jsonStyle(summary) })),
    style: jsonStyle(item),
    comments: list(item.comments).map((comment) => ({ author: words(comment.author?.name ?? comment.author), time: comment.creationTime ?? comment.time, text: words(comment.content) })),
    numbering: words(item.numbering?.numberFormat ?? item.numbering?.format),
    extensions: list(item.extensions).map((extension) => ({ provider: words(extension.provider), content: extension.content, values: jsonValues(extension.content), files: insideFiles(JSON.stringify(shallow(extension))) })),
    note: (image) => (words(notes.realHTML?.content) ? htmlToMarkdown(notes.realHTML.content, { image })
      : paragraphs.length ? xmlToMarkdown({ name: 'div', attrs: {}, children: paragraphs.map((paragraph) => ({ name: 'div', attrs: {}, children: list(paragraph.spans).map((span) => noteSpan(span)) })) }, { image })
      : { markdown: words(notes.plain?.content), lossy: Boolean(notes.ops) })
  };
}

// Extensions are small; anything nested further is not one the app knows.
const shallow = (value, depth = 0) => (value && typeof value === 'object' ? depth > 6 ? null
  : Array.isArray(value) ? value.slice(0, 1000).map((item) => shallow(item, depth + 1))
  : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shallow(item, depth + 1)])) : value);
const insideFiles = (text) => [...new Set([...text.matchAll(/xap:[^"\\<>\s]+/g)].map(([address]) => address))];
const jsonValues = (content) => (Array.isArray(content) ? list(content).map((item) => [words(item.name), words(item.content)])
  : content && typeof content === 'object' ? Object.entries(content).map(([name, value]) => [name, words(value?.content ?? value)]) : []).filter(([name, value]) => name && value);

const css = (style) => Object.entries(style).filter(([name, value]) => !(/^(?:color|background-color)$/.test(name) && /^#(?:0{6}|f{6})$/i.test(value))).map(([name, value]) => `${name}:${value}`).join(';');
function noteSpan(span) {
  if (words(span.image)) return { name: 'img', attrs: { src: span.image }, children: [] };
  const node = { name: 'span', attrs: { style: css(jsonStyle(span)) }, children: [words(span.text)] };
  return words(span.href) ? { name: 'a', attrs: { href: span.href }, children: [node] } : node;
}

function xmlSheet(sheet, { styles, comments }) {
  const styleOf = (node) => styles.get(node.attrs['style-id']) ?? {};
  const normalize = (node) => {
    const topics = (type) => childrenOf(childOf(node, 'children'), 'topics').filter((group) => group.attrs.type === type).flatMap((group) => childrenOf(group, 'topic'));
    const notes = childOf(node, 'notes');
    return {
      id: node.attrs.id, title: textOf(childOf(node, 'title')), href: node.attrs.href ?? '', folded: node.attrs.branch === 'folded', structure: node.attrs['structure-class'] ?? '',
      image: childOf(node, 'img')?.attrs.src ?? '', markers: childrenOf(childOf(node, 'marker-refs'), 'marker-ref').map((marker) => marker.attrs['marker-id'] ?? ''),
      labels: childrenOf(childOf(node, 'labels'), 'label').map(textOf),
      attached: topics('attached'), detached: topics('detached'), callouts: topics('callout'), summaryTopics: topics('summary'),
      boundaries: childrenOf(childOf(node, 'boundaries'), 'boundary').map((item) => ({ id: item.attrs.id, range: item.attrs.range ?? '', title: textOf(childOf(item, 'title')), style: styleOf(item) })),
      summaries: childrenOf(childOf(node, 'summaries'), 'summary').map((item) => ({ id: item.attrs.id, range: item.attrs.range ?? '', topicId: item.attrs['topic-id'], style: styleOf(item) })),
      style: styleOf(node), comments: comments.get(node.attrs.id) ?? [],
      numbering: childOf(node, 'numbering')?.attrs['number-format'] ?? '',
      extensions: childrenOf(childOf(node, 'extensions'), 'extension').map((extension) => ({ provider: extension.attrs.provider ?? '',
        content: textOf(childOf(extension, 'content')),
        values: (childOf(extension, 'content')?.children ?? []).filter((child) => typeof child !== 'string').map((child) => [child.name, textOf(child).trim()]).filter(([, value]) => value),
        files: childrenOf(childOf(extension, 'resource-refs'), 'resource-ref').map((item) => item.attrs['resource-id'] ?? '').filter((address) => address.startsWith('xap:')) })),
      note: (image) => {
        const html = childOf(notes, 'html');
        if (!html) return { markdown: textOf(childOf(notes, 'plain')), lossy: false };
        const stack = [html];
        while (stack.length) for (const child of stack.pop().children) if (typeof child !== 'string') { if (child.attrs['style-id']) child.attrs.style = css(styleOf(child)); stack.push(child); }
        return xmlToMarkdown(html, { image });
      }
    };
  };
  return { topic: childOf(sheet, 'topic'), normalize, legend: childOf(sheet, 'legend')?.attrs.visibility === 'visible',
    relationships: childrenOf(childOf(sheet, 'relationships'), 'relationship').map((item) => ({ from: item.attrs.end1, to: item.attrs.end2, title: textOf(childOf(item, 'title')), styled: Boolean(item.attrs['style-id']) })) };
}

const TASK_MARKERS = { 'task-start': 0, 'task-oct': 12.5, 'task-quarter': 25, 'task-3oct': 37.5, 'task-half': 50, 'task-5oct': 62.5, 'task-3quar': 75, 'task-7oct': 87.5, 'task-done': 100 };
const ICON_MARKERS = [[/question/, 'question'], [/exclam|attention|warning/, 'warning'], [/lightbulb|idea|bulb/, 'idea'], [/target|goal|trophy/, 'goal']];

function applyMarker(topic, marker, report) {
  const priority = /^priority-(\d)$/.exec(marker)?.[1];
  if (priority) {
    topic.task = { ...topic.task, priority: numberedPriority(priority) };
    if (priority > 4) topic.details.push(['Priority', priority]);
  } else if (Object.hasOwn(TASK_MARKERS, marker)) {
    const percent = TASK_MARKERS[marker];
    topic.task = { ...topic.task, status: progressStatus(percent) };
    if (percent > 0 && percent < 100) topic.details.push(['Progress', `${percent}%`]);
  } else if (marker === 'task-pause') topic.task = { ...topic.task, status: 'blocked' };
  else if (marker.startsWith('star-') && !topic.starred) topic.starred = true;
  else {
    const icon = ICON_MARKERS.find(([pattern]) => pattern.test(marker))?.[1];
    if (icon && topic.icon === 'none') topic.icon = icon;
    else if (marker) report.add('marker', topic.title, marker);
  }
}

const SHAPES = { rect: 'rectangle', ellipserect: 'ellipse', ellipse: 'ellipse', circle: 'ellipse', diamond: 'diamond', underline: 'underline', noborder: 'none',
  parallelogram: 'parallelogram', hexagon: 'hexagon', stadium: 'pill', capsule: 'pill', roundedrect: 'rounded' };
const PATTERNS = { solid: 'solid', dash: 'dashed', 'dash-dot': 'dashed', 'dash-dot-dot': 'dashed', dot: 'dotted' };

function lineStyle(style) {
  return Object.fromEntries(Object.entries({ line_color: hexColor(style['line-color']), line_style: PATTERNS[style['line-pattern']], line_width: strokeWidth(style['line-width'], MAX_LINE_WIDTH) }).filter(([, value]) => value));
}

function applyStyle(topic, style, report) {
  const shape = (style['shape-class'] ?? '').split('.').at(-1).toLowerCase();
  if (shape && !Object.hasOwn(SHAPES, shape)) report.add('shape', topic.title);
  const noBorder = style['border-line-width'] !== undefined && !(parseFloat(style['border-line-width']) > 0);
  Object.assign(topic.style, Object.fromEntries(Object.entries({
    shape: SHAPES[shape], fill: hexColor(style.fill), text_color: hexColor(style.color), border_color: hexColor(style['border-line-color']),
    border_style: noBorder ? 'none' : PATTERNS[style['border-line-pattern']], border_width: strokeWidth(style['border-line-width'], MAX_BORDER_WIDTH)
  }).filter(([, value]) => value)));
  if (/^(?:bold|[6-9]00)$/.test(style['font-weight'] ?? '')) topic.emphasis = 'strong';
  if (['font-family', 'font-size', 'font-style', 'text-decoration', 'text-transform'].some((name) => style[name] && !/^(?:normal|none|manual)$/.test(style[name]))) report.add('title-style', topic.title);
}

const TASK_STATES = { done: 'done', complete: 'done', completed: 'done', finished: 'done', todo: 'todo', doing: 'in_progress', 'in-progress': 'in_progress', inprogress: 'in_progress', canceled: 'canceled', cancelled: 'canceled' };

// Task details have had several spellings over Xmind's versions, so go by what
// a name says, and list what is not recognized in the notes.
function applyTask(topic, values) {
  const task = { ...topic.task };
  for (const [name, value] of values) {
    const key = name.toLowerCase();
    if (/assign|responsib|resource/.test(key)) task.people = [...(task.people ?? []), ...value.split(/[,;]/)];
    else if (/^(?:end|due|finish|deadline)/.test(key)) { task.due = calendarDate(value) ?? value; }
    else if (/priority/.test(key) && /^\d$/.test(value)) task.priority = numberedPriority(value);
    else if (/status|state/.test(key) && TASK_STATES[value.toLowerCase()]) task.status = TASK_STATES[value.toLowerCase()];
    else if (/progress|percent/.test(key) && Number.isFinite(parseFloat(value))) {
      const percent = value.includes('.') && Number(value) <= 1 ? Number(value) * 100 : parseFloat(value);
      task.status = progressStatus(percent);
      if (percent > 0 && percent < 100) topic.details.push(['Progress', `${percent}%`]);
    } else topic.details.push([name.replaceAll('-', ' ').replace(/^./, (char) => char.toUpperCase()), calendarDate(value) ?? value]);
  }
  topic.task = task;
}

const range = (value, length) => {
  const match = /^\(\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value);
  // "master" surrounds the topic itself with its whole branch.
  return match ? { first: Number(match[1]), last: Math.min(Number(match[2]), length - 1) } : {};
};

function readSheet(sheet, archive, { files, report }) {
  const inside = (address) => {
    const name = /^xap:\/*(.+)$/.exec(address)?.[1];
    return name && [name, decode(name)].find((path) => archive.has(path));
  };
  const references = createReferences({ files, report,
    locate: (address) => { const path = inside(address); return path ? { key: path, name: path.split('/').at(-1), size: archive.size(path), read: () => archive.read(path, archive.size(path)) } : null; },
    topicId: (address) => /^xmind:(?:.*)#(.+)$/.exec(address)?.[1] ?? null });
  // Relationships may start or end at a boundary or summary.
  const groupTopics = new Map();
  if (sheet.legend) report.add('content', undefined, 'Legend');

  const topicFrom = (source, { lines = {}, isRoot = false }) => {
    const item = sheet.normalize(source);
    const topic = newTopic({ id: item.id, title: item.title, folded: item.folded });
    applyStyle(topic, item.style, report);
    if (item.styledTitle) report.add('title-style', topic.title);
    Object.assign(topic.style, lines);
    for (const marker of item.markers) applyMarker(topic, marker, report);
    const note = item.note(references.noteImage(topic.title));
    topic.notes.push(note.markdown);
    if (note.lossy) report.add('note-style', topic.title);
    if (item.image) references.addImage(topic, item.image);
    if (item.href) references.addLink(topic, item.href);
    if (item.labels.length) topic.details.push(['Labels', item.labels.join(', ')]);
    if (item.numbering && !/none$/i.test(item.numbering)) report.add('content', undefined, 'Topic numbering');
    if (item.structure && !/\.ui\.(?:map|logic)\b/.test(item.structure)) report.add('map-style', topic.title, item.structure.replace(/^org\.xmind\.ui\./, ''));
    for (const extension of item.extensions) applyExtension(topic, extension, { references, report });
    if (item.comments.length) report.add('comments', topic.title);
    for (const comment of item.comments) topic.notes.push(`> **${[comment.author, calendarDate(comment.time)].filter(Boolean).join(', ') || 'Comment'}:** ${comment.text.trim().replace(/\r?\n/g, '\n> ')}`);

    const below = item.attached.map((child) => [child, { lines: { ...lines, ...lineStyle(item.style) } }]);
    // The main idea's lines are its own; branches pass theirs on.
    if (isRoot) for (const [, context] of below) context.lines = lineStyle(item.style);
    const summaryTopics = new Map(item.summaryTopics.map((child) => [sheet.normalize(child).id, child]));
    for (const group of [...item.boundaries.map((boundary) => ({ ...boundary, kind: 'boundary' })), ...item.summaries.map((summary) => ({ ...summary, kind: 'summary' }))]) {
      const summary = group.topicId && summaryTopics.get(group.topicId);
      let label = group.title;
      if (summary) {
        const text = sheet.normalize(summary);
        label = text.title;
        // A summary holds one line of text. Anything more stays as an idea.
        if (text.attached.length || text.href || text.image || text.markers.length || text.labels.length || text.comments.length || text.extensions.length || text.note(() => 'image').markdown.trim()) report.add('summary', text.title);
        else { summaryTopics.delete(group.topicId); groupTopics.set(group.topicId, item.id); }
      }
      const place = range(group.range, item.attached.length);
      const color = paletteColor(hexColor(group.style['line-color']) || hexColor(group.style.fill));
      topic.groups.push({ kind: group.kind, label, color, ...place });
      const first = place.first === undefined ? source : item.attached[place.first];
      if (first) for (const id of [group.id, summary && !summaryTopics.has(group.topicId) ? group.topicId : null]) if (id) groupTopics.set(id, sheet.normalize(first).id);
    }
    for (const child of summaryTopics.values()) below.push([child, {}]);
    for (const child of item.callouts) { report.add('callout', sheet.normalize(child).title); below.push([child, {}]); }
    for (const child of item.detached) { report.add('floating', sheet.normalize(child).title); below.push([child, {}]); }
    return { topic, below };
  };
  const root = buildTree(sheet.topic, { isRoot: true }, topicFrom);
  const links = sheet.relationships.map((item) => {
    const end = (id) => { if (!groupTopics.has(id)) return id; report.add('group-connection'); return groupTopics.get(id); };
    if (item.styled) report.add('connection-style');
    return { source: end(item.from), target: end(item.to), label: item.title };
  });
  return { root, links };
}

const decode = (name) => { try { return decodeURIComponent(name); } catch { return name; } };

function applyExtension(topic, { provider, content, values, files }, { references, report }) {
  const name = provider.split('.').at(-1);
  if (/task/i.test(name)) applyTask(topic, values);
  else if (/math|latex|equation/i.test(name)) {
    const formula = values.map(([, value]) => value).join('\n') || words(content?.content ?? content).trim();
    if (formula) { report.add('formula', topic.title); topic.notes.push(`\`\`\`latex\n${formula}\n\`\`\``); }
  } else if (files.length) { for (const address of files) references.addLink(topic, address); }
  // Layout settings, such as how many branches go right, mean nothing here.
  else if (!/\.map\.|structure|skeleton/.test(provider)) report.add('content', undefined, provider.replace(/^org\.xmind\.ui\./, ''));
}
