import { MAX_BORDER_WIDTH } from '../../../shared/nodeStyle.mjs';
import { calendarDate, hexColor, numberedPriority, paletteColor, progressStatus, strokeWidth } from './appearance.mjs';
import { createReferences } from './references.mjs';
import { xmlToMarkdown } from './richText.mjs';
import { buildTree, dataUrlBytes, newTopic } from './topics.mjs';
import { childOf, childrenOf, decodeText, parseXml, textOf } from './xmlTree.mjs';

// A MindManager file is a zip archive with Document.xml and, in bin/, the files
// it refers to as mmarch://bin/<name>. An .xmmap file is the document alone.

const MAX_DOCUMENT_BYTES = 256 * 1024 * 1024;

export async function readMindManager(archive) {
  return readMindManagerXml(decodeText(await archive.read('Document.xml', MAX_DOCUMENT_BYTES)).text, archive);
}

export function readMindManagerXml(text, archive = null) {
  const map = parseXml(text, 'MindManager map');
  const root = childOf(map, 'OneTopic', 'Topic');
  if (map?.name !== 'Map' || !root) throw new Error('This file contains no MindManager map.');
  return { format: 'MindManager', sheets: [{ title: '', read: (context) => readMap(map, root, archive, context) }] };
}

const urn = (value) => String(value ?? '').split(':').at(-1);
// Colors are written alpha first.
const argb = (value) => (/^[\da-f]{8}$/i.test(value ?? '') && !value.startsWith('00') ? hexColor(value.slice(2)) : '');
const plainText = (topic) => childOf(topic, 'Text')?.attrs.PlainText ?? '';

const SHAPES = { None: 'none', Line: 'underline', Rectangle: 'rectangle', RoundedRectangle: 'rounded', Hexagon: 'hexagon', Circle: 'ellipse', Oval: 'ellipse', Diamond: 'diamond', Capsule: 'pill', Data: 'parallelogram' };
const ICONS = { ExclamationMark: 'warning', Emergency: 'warning', QuestionMark: 'question', Lightbulb: 'idea' };
const DASHES = { Solid: 'solid', RoundDot: 'dotted', SquareDot: 'dotted', Dash: 'dashed', DashDot: 'dashed', LongDash: 'dashed', LongDashDot: 'dashed', LongDashDotDot: 'dashed' };
// What a topic can hold that the app has nothing like, by element.
const UNSUPPORTED = { InkGroup: 'Ink drawings', OneInkSketch: 'Ink drawings', Formulas: 'Formulas', TopicFormulas: 'Formulas', ConditionalRules: 'Conditional formatting', BusinessDataGroup: 'Spreadsheets, charts and database links' };

function readMap(map, root, archive, { files, report }) {
  const references = createReferences({ files, report,
    locate(address) {
      const path = /^mmarch:\/\/(.+)$/.exec(address)?.[1];
      return path && archive?.has(path) ? { key: path, name: path.split('/').at(-1), size: archive.size(path), read: () => archive.read(path, archive.size(path)) } : null;
    },
    topicId: (address) => /@OId='([^']+)'/.exec(address)?.[1] ?? /^#?oid:([\w+/=]+)$/i.exec(address)?.[1] ?? null });
  // Files are stored beside the document, or written into it.
  const addressOf = (data, type) => (textOf(childOf(data, 'Uri')).trim() || (childOf(data, 'Base64') ? `data:${type};base64,${textOf(childOf(data, 'Base64'))}` : ''));
  const groupTopics = new Map();

  const topicFrom = (node, { isRoot = false }) => {
    const text = childOf(node, 'Text');
    const topic = newTopic({ id: node.attrs.OId, title: plainText(node),
      folded: childrenOf(node, 'TopicViewGroup').some((view) => childOf(view, 'Collapsed')?.attrs.Collapsed === 'true') });
    applyLook(topic, node, text, report);
    applyTask(topic, childOf(node, 'Task')?.attrs);
    for (const icon of childrenOf(childOf(node, 'IconsGroup', 'Icons'), 'Icon')) {
      const type = urn(icon.attrs.IconType);
      const priority = /^(?:Prio|Marker)(\d)$/.exec(type)?.[1];
      if (priority) topic.task = { ...topic.task, priority: topic.task?.priority ?? numberedPriority(priority) };
      else if (type === 'Check') topic.task = { ...topic.task, status: 'done' };
      else if (ICONS[type] && topic.icon === 'none') topic.icon = ICONS[type];
      else report.add('marker', topic.title, type || 'Custom icon');
    }

    const notes = childOf(node, 'NotesGroup');
    const html = childOf(notes, 'NotesXhtmlData', 'html');
    if (html) {
      // Images in notes are listed beside them, by the address the text uses.
      const pictures = new Map(childrenOf(notes, 'NotesData').map((data) => [data.attrs.ImageUri, addressOf(data, 'image/png')]));
      const image = references.noteImage(topic.title);
      const note = xmlToMarkdown(html, { image: (src, alt) => image(pictures.get(src) || src, alt) });
      topic.notes.push(note.markdown);
      if (note.lossy) report.add('note-style', topic.title);
    } else topic.notes.push(childOf(notes, 'NotesXhtmlData')?.attrs.PreviewPlainText ?? '');

    const picture = childOf(node, 'OneImage', 'Image', 'ImageData');
    if (picture) references.addImage(topic, addressOf(picture, 'image/png'));
    for (const attachment of childrenOf(childOf(node, 'AttachmentGroup'), 'AttachmentData')) addAttachment(topic, attachment, addressOf(attachment, 'application/octet-stream'));
    for (const link of [...childrenOf(node, 'Hyperlink'), ...childrenOf(childOf(node, 'HyperlinkGroup'), 'IndexedHyperlink')]) references.addLink(topic, link.attrs.Url, link.attrs.Title);
    const labels = childrenOf(childOf(node, 'TextLabels'), 'TextLabel').map((label) => label.attrs.TextLabelName).filter(Boolean);
    if (labels.length) topic.details.push(['Labels', labels.join(', ')]);
    const comments = childrenOf(childOf(node, 'Comments'), 'Comment');
    if (comments.length) report.add('comments', topic.title);
    for (const { attrs } of comments) topic.notes.push(`> **${[attrs.AuthorName, calendarDate(attrs.DateTime)].filter(Boolean).join(', ') || 'Comment'}:** ${(attrs.Text ?? '').trim().replace(/\r?\n/g, '\n> ')}`);
    for (const [name, what] of Object.entries(UNSUPPORTED)) if (childOf(node, name)?.children.length) report.add('content', undefined, what);

    const below = childrenOf(childOf(node, 'SubTopics'), 'Topic').map((child) => [child, {}]);
    const boundary = childOf(node, 'OneBoundary', 'Boundary');
    if (boundary) {
      const shape = urn(childOf(boundary, 'BoundaryShape')?.attrs.BoundaryShape);
      const summary = childOf(boundary, 'OneSummaryTopic', 'Topic');
      const color = childOf(boundary, 'Color')?.attrs ?? {};
      topic.groups.push({ kind: shape.startsWith('Summary') || summary ? 'summary' : 'boundary', label: plainText(summary), color: paletteColor(argb(color.LineColor) || argb(color.FillColor)) });
      groupTopics.set(boundary.attrs.OId, topic.id);
      if (summary) {
        if (summary.children.some((child) => ['SubTopics', 'NotesGroup', 'OneImage', 'Task', 'IconsGroup', 'Hyperlink', 'HyperlinkGroup', 'AttachmentGroup', 'TextLabels'].includes(child.name))) {
          report.add('summary', plainText(summary));
          below.push([summary, {}]);
        } else groupTopics.set(summary.attrs.OId, topic.id);
      }
    }
    for (const child of childrenOf(childOf(node, 'FloatingTopics'), 'Topic')) { report.add(isRoot ? 'floating' : 'callout', plainText(child)); below.push([child, {}]); }
    return { topic, below };
  };

  function addAttachment(topic, attachment, address) {
    const name = attachment.attrs.FileName || 'attachment';
    const written = dataUrlBytes(address);
    if (written) topic.files.push({ id: files.add(address, { name, size: written.bytes.length, read: async () => written.bytes }) });
    else if (address.startsWith('mmarch://') && archive?.has(address.slice('mmarch://'.length))) {
      const path = address.slice('mmarch://'.length);
      topic.files.push({ id: files.add(path, { name, size: archive.size(path), read: () => archive.read(path, archive.size(path)) }) });
    } else report.add('file-missing', topic.title, name);
  }

  const tree = buildTree(root, { isRoot: true }, topicFrom);
  const links = childrenOf(childOf(map, 'Relationships'), 'Relationship').map((relationship) => {
    const [source, target] = childrenOf(relationship, 'ConnectionGroup').sort((a, b) => a.attrs.Index - b.attrs.Index).map((group) => {
      const id = childOf(group, 'Connection', 'ObjectReference')?.attrs.OIdRef;
      if (!groupTopics.has(id)) return id;
      report.add('group-connection');
      return groupTopics.get(id);
    });
    if (childOf(relationship, 'Color') || childOf(relationship, 'LineStyle')) report.add('connection-style');
    return { source, target, label: childrenOf(childOf(relationship, 'FloatingTopics'), 'Topic').map(plainText).filter(Boolean).join(' · ') };
  });
  if (childOf(map, 'SlidesGroup')?.children.length) report.add('content', undefined, 'Slides');
  if (childOf(map, 'BackgroundObjects')?.children.length) report.add('content', undefined, 'Background objects');
  return { root: tree, links };
}

function applyLook(topic, node, text, report) {
  const shape = childrenOf(node, 'SubTopicShape')[0]?.attrs.SubTopicShape ?? childOf(node, 'LabelFloatingTopicShape')?.attrs.LabelFloatingTopicShape
    ?? childOf(node, 'CalloutFloatingTopicShape')?.attrs.CalloutFloatingTopicShape;
  const name = urn(shape).replace(/^(\w+)Balloon$/, '$1');
  if (shape && !SHAPES[name]) report.add('shape', topic.title);
  const color = childOf(node, 'Color')?.attrs ?? {};
  const line = childOf(node, 'LineStyle')?.attrs ?? {};
  const font = childOf(text, 'Font')?.attrs ?? {};
  Object.assign(topic.style, Object.fromEntries(Object.entries({ shape: SHAPES[name], fill: argb(color.FillColor), border_color: argb(color.LineColor), text_color: argb(font.Color),
    border_style: DASHES[urn(line.LineDashStyle)], border_width: strokeWidth(line.LineWidth, MAX_BORDER_WIDTH) }).filter(([, value]) => value)));
  if (font.Bold === 'true') topic.emphasis = 'strong';
  if (font.Italic === 'true' || font.Underline === 'true' || font.Strikethrough === 'true' || font.Name || font.Size || childOf(text, 'FontRange')) report.add('title-style', topic.title);
}

function applyTask(topic, task) {
  if (!task) return;
  const percent = task.TaskPercentage === undefined ? null : Number(task.TaskPercentage);
  topic.task = { status: percent === null ? null : progressStatus(percent), priority: task.TaskPriority ? numberedPriority(urn(task.TaskPriority).slice(-1)) : null,
    due: calendarDate(task.DeadlineDate), people: (task.Resources ?? '').split(/[;,]/) };
  if (percent > 0 && percent < 100) topic.details.push(['Progress', `${percent}%`]);
  if (Number(urn(task.TaskPriority).slice(-1)) > 4) topic.details.push(['Priority', urn(task.TaskPriority).slice(-1)]);
  if (task.StartDate) topic.details.push(['Start', calendarDate(task.StartDate) ?? task.StartDate]);
  if (Number(task.DurationHours) > 0) topic.details.push(['Duration', `${task.DurationHours} hours`]);
  if (Number(task.EffortMinutes) > 0) topic.details.push(['Effort', `${task.EffortMinutes} minutes`]);
  if (task.Milestone === 'true') topic.details.push(['Milestone', 'yes']);
  if (task.Categories) topic.details.push(['Categories', task.Categories]);
  if (Number(task.TotalCost) > 0) topic.details.push(['Cost', task.TotalCost]);
}
