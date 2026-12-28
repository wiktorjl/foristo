import { MAX_BORDER_WIDTH, MAX_LINE_WIDTH } from '../../../shared/nodeStyle.mjs';
import { calendarDate, hexColor, numberedPriority, paletteColor, progressStatus, strokeWidth } from './appearance.mjs';
import { createReferences } from './references.mjs';
import { htmlToMarkdown, xmlToMarkdown } from './richText.mjs';
import { buildTree, newTopic } from './topics.mjs';
import { childOf, childrenOf, parseXml, textOf } from './xmlTree.mjs';

// FreeMind and Freeplane share the .mm format. Freeplane adds styles, details,
// summaries, floating nodes and more, mostly as <hook> elements.

export function readFreeMind(text) {
  const map = parseXml(text, 'FreeMind or Freeplane map');
  const root = childOf(map, 'node');
  if (map?.name !== 'map' || !root) throw new Error('This file contains no FreeMind or Freeplane map.');
  const freeplane = /freeplane/i.test(map.attrs.version ?? '');
  return { format: freeplane ? 'Freeplane' : 'FreeMind', sheets: [{ title: '', read: (context) => readMap(root, context) }] };
}

const hooks = (node) => childrenOf(node, 'hook');
const hookNamed = (node, name) => hooks(node).find((hook) => hook.attrs.NAME === name);

// The map's own styles by name. "default" and the automatic ones by level are
// the look of the whole map, which the app's theme replaces.
function namedStyles(root) {
  const styles = new Map();
  const stack = [childOf(hookNamed(root, 'MapStyle'), 'map_styles')].filter(Boolean);
  while (stack.length) {
    for (const node of childrenOf(stack.pop(), 'stylenode')) {
      const name = node.attrs.TEXT ?? node.attrs.LOCALIZED_TEXT;
      if (name && name !== 'default' && !name.startsWith('AutomaticLayout')) styles.set(name, node);
      stack.push(node);
    }
  }
  return styles;
}

const SHAPES = { bubble: 'rounded', fork: 'underline', oval: 'ellipse', rectangle: 'rectangle', wide_hexagon: 'hexagon', narrow_hexagon: 'hexagon' };
const DASHES = { SOLID: 'solid', CLOSE_DOTS: 'dotted', DOTS: 'dotted', DISTANT_DOTS: 'dotted', DASHES: 'dashed', DOTS_AND_DASHES: 'dashed' };
const ICONS = { idea: 'idea', help: 'question', yes: 'warning', messagebox_warning: 'warning', 'stop-sign': 'warning', stop: 'warning' };
const set = (target, values) => Object.assign(target, Object.fromEntries(Object.entries(values).filter(([, value]) => value)));

function applyIcon(topic, icon, report) {
  const priority = /^(?:full|priority)-(\d)$/.exec(icon)?.[1];
  const percent = /^(\d{1,3})%$/.exec(icon)?.[1];
  const emoji = /^emoji-([\dA-F]{2,6}(?:-[\dA-F]{2,6})*)$/i.exec(icon)?.[1];
  if (priority) {
    topic.task = { ...topic.task, priority: numberedPriority(priority) };
    if (priority > 4) topic.details.push(['Priority', priority]);
  } else if (percent) {
    topic.task = { ...topic.task, status: progressStatus(Number(percent)) };
    if (percent > 0 && percent < 100) topic.details.push(['Progress', `${percent}%`]);
  } else if (icon === 'button_ok' || icon === 'checked') topic.task = { ...topic.task, status: 'done' };
  else if (icon === 'unchecked') topic.task = { ...topic.task, status: 'todo' };
  else if (icon === 'button_cancel') topic.task = { ...topic.task, status: 'canceled' };
  else if (icon === 'bookmark') topic.starred = true;
  else if (emoji && emoji.split('-').every((code) => parseInt(code, 16) <= 0x10ffff)) topic.title = `${String.fromCodePoint(...emoji.split('-').map((code) => parseInt(code, 16)))} ${topic.title}`;
  else if (ICONS[icon] && topic.icon === 'none') topic.icon = ICONS[icon];
  else report.add('marker', topic.title, icon);
}

function readMap(root, { files, report }) {
  const references = createReferences({ files, report, topicId: (address) => /^#(.+)$/.exec(address)?.[1] ?? null });
  const styles = namedStyles(root);
  const styleOf = (node) => styles.get(node.attrs.STYLE_REF ?? node.attrs.LOCALIZED_STYLE_REF);
  const originals = new Map();
  const clones = [];
  const all = [root];
  while (all.length) {
    const node = all.pop();
    if (node.attrs.ID) originals.set(node.attrs.ID, node);
    for (const child of childrenOf(node, 'node')) all.push(child);
  }

  const topicFrom = (node, { line }) => {
    // A clone shows the content of another node; that one is imported in full.
    const original = originals.get(node.attrs.TREE_ID ?? node.attrs.CONTENT_ID);
    const cloned = original && original !== node && node.attrs.TEXT === undefined;
    const styled = styleOf(node);
    const attrs = { ...styled?.attrs, TEXT: cloned ? original.attrs.TEXT : undefined, ...node.attrs };
    const own = (name) => childOf(node, name) ?? childOf(styled, name);
    const topic = newTopic({ id: node.attrs.ID ?? null, folded: node.attrs.FOLDED === 'true' });

    const rich = childrenOf(node, 'richcontent').concat(cloned ? childrenOf(original, 'richcontent').filter((item) => item.attrs.TYPE === 'NODE') : []);
    const pictures = [];
    const picture = (src, alt) => { pictures.push([src, alt]); return ''; };
    const nodeText = rich.find((item) => item.attrs.TYPE === 'NODE');
    const written = node.attrs.TEXT === undefined && node.attrs.LOCALIZED_TEXT ? node.attrs.LOCALIZED_TEXT : attrs.TEXT ?? '';
    const title = nodeText ? xmlToMarkdown(childOf(nodeText, 'html') ?? nodeText, { image: picture })
      : /^\s*<html\b/i.test(written) ? htmlToMarkdown(written, { image: picture }) : { plain: [written], markdown: written, lossy: false };
    // Text with links, lists or several paragraphs is more than a title can show.
    const isNote = title.markdown !== written && (title.plain.length > 3 || /\]\(|^\s*(?:[-*+]|\d+\.) |^\||^```/m.test(title.markdown));
    topic.title = isNote ? title.plain[0] ?? '' : title.plain.join(' ');
    if (isNote) topic.notes.push(title.markdown);
    if (title.lossy) report.add('title-style', topic.title);
    for (const [src, alt] of pictures) references.addImage(topic, src, alt);
    const latex = /^\\(?:latex|unparsedlatex)\s+/i.exec(topic.title);
    if (latex) topic.title = topic.title.slice(latex[0].length);
    if (latex || attrs.FORMAT === 'latexPatternFormat' || /^=\S/.test(topic.title)) report.add('formula', topic.title);
    if (cloned) {
      report.add('clone', topic.title);
      topic.id ??= `clone:${clones.length}`;
      clones.push(topic.id);
      topic.links.push({ target: original.attrs.ID, label: '' });
    }

    for (const type of ['DETAILS', 'NOTE']) {
      for (const item of childrenOf(node, 'richcontent').filter((content) => content.attrs.TYPE === type)) {
        const html = childOf(item, 'html');
        const note = html ? xmlToMarkdown(html, { image: references.noteImage(topic.title) }) : { markdown: textOf(childOf(item, 'text')), lossy: false };
        topic.notes.push(note.markdown);
        if (note.lossy) report.add('note-style', topic.title);
      }
    }

    applyLook(topic, attrs, own, report);
    set(topic.style, line);
    for (const icon of [...childrenOf(styled, 'icon'), ...childrenOf(node, 'icon')]) applyIcon(topic, icon.attrs.BUILTIN ?? '', report);
    for (const attribute of childrenOf(node, 'attribute')) topic.details.push([attribute.attrs.NAME ?? '', attribute.attrs.VALUE ?? '']);
    if (node.attrs.LINK) references.addLink(topic, node.attrs.LINK);
    if (node.attrs.ENCRYPTED_CONTENT) report.add('encrypted', topic.title);
    if (node.attrs.NUMBERED === 'true') report.add('content', undefined, 'Node numbering');
    for (const arrow of childrenOf(node, 'arrowlink')) {
      topic.id ??= `node:${originals.size}:${topic.title}`;
      topic.links.push({ target: arrow.attrs.DESTINATION, label: [arrow.attrs.SOURCE_LABEL, arrow.attrs.MIDDLE_LABEL, arrow.attrs.TARGET_LABEL].filter(Boolean).join(' · ') });
      if (arrow.attrs.DASH || !/^#(?:b0b0b0|000000)$/i.test(arrow.attrs.COLOR ?? '#000000')) report.add('connection-style');
    }
    for (const hook of hooks(node)) applyHook(topic, hook, { references, report });
    if (hookNamed(node, 'FreeNode')) report.add('floating', topic.title);

    // Where <edge> is missing, the connection looks like the one above it.
    const below = [];
    const childLine = (child) => ({ line: edgeStyle(childOf(child, 'edge') ?? childOf(styleOf(child), 'edge'), line, report) });
    let start = 0;
    for (const child of childrenOf(node, 'node')) {
      const summary = hookNamed(child, 'SummaryNode');
      if (hookNamed(child, 'FirstGroupNode') && !summary) start = below.length;
      if (summary && below.length > start) {
        const inner = childrenOf(child, 'node');
        const text = child.attrs.TEXT ?? textOf(childrenOf(child, 'richcontent').find((item) => item.attrs.TYPE === 'NODE'));
        topic.groups.push({ kind: 'summary', label: text.trim() || inner[0]?.attrs.TEXT || '', color: 'default', first: start, last: below.length - 1 });
        start = below.length;
        // A summary holds one line of text. Anything more stays as an idea.
        if (!child.children.some((item) => typeof item !== 'string' && !['hook', 'edge', 'font'].includes(item.name)) && !child.attrs.LINK) continue;
        report.add('summary', text);
        below.push([child, childLine(child)]);
        start = below.length;
        continue;
      }
      below.push([child, childLine(child)]);
    }
    return { topic, below };
  };
  return { root: buildTree(root, { line: edgeStyle(childOf(root, 'edge'), {}, report) }, topicFrom), links: [] };
}

function edgeStyle(edge, inherited, report) {
  if (!edge) return inherited;
  if (edge.attrs.STYLE === 'hide_edge') report.add('content', undefined, 'Hidden connections');
  return set({ ...inherited }, { line_color: hexColor(edge.attrs.COLOR), line_style: DASHES[edge.attrs.DASH], line_width: strokeWidth(edge.attrs.WIDTH, MAX_LINE_WIDTH) });
}

function applyLook(topic, attrs, own, report) {
  const shape = attrs.STYLE && !['as_parent', 'combined'].includes(attrs.STYLE) ? attrs.STYLE : '';
  if (shape && !SHAPES[shape]) report.add('shape', topic.title);
  set(topic.style, { shape: SHAPES[shape], fill: hexColor(attrs.BACKGROUND_COLOR), text_color: hexColor(attrs.COLOR), border_color: hexColor(attrs.BORDER_COLOR),
    border_width: strokeWidth(attrs.BORDER_WIDTH, MAX_BORDER_WIDTH), border_style: DASHES[attrs.BORDER_DASH] });
  const font = own('font')?.attrs ?? {};
  if (font.BOLD === 'true') topic.emphasis = 'strong';
  if (font.ITALIC === 'true' || font.NAME || font.SIZE) report.add('title-style', topic.title);
  const cloud = own('cloud');
  if (cloud) topic.groups.push({ kind: 'boundary', label: '', color: paletteColor(hexColor(cloud.attrs.COLOR)) });
}

// Hooks that only say how the map looks or folds.
const QUIET_HOOKS = /MapStyle|AutomaticLayout|AlwaysUnfoldedNode|SummaryNode|FirstGroupNode|FreeNode/;

function applyHook(topic, hook, { references, report }) {
  const name = hook.attrs.NAME ?? '';
  if (name === 'ExternalObject') { if (hook.attrs.URI) references.addImage(topic, hook.attrs.URI); }
  else if (/NodeNote/.test(name)) topic.notes.push(textOf(childOf(hook, 'text')));
  else if (/latex/i.test(name)) {
    if (hook.attrs.EQUATION) { report.add('formula', topic.title); topic.notes.push(`\`\`\`latex\n${hook.attrs.EQUATION}\n\`\`\``); }
  } else if (/TimeManagementReminder/.test(name)) {
    const reminder = childOf(hook, 'Parameters')?.attrs ?? hook.attrs;
    const due = calendarDate(reminder.REMINDUSERAT);
    if (due) topic.task = { ...topic.task, due };
    if (Number(reminder.PERIOD) > 0 && reminder.UNIT) topic.details.push(['Reminder period', `${reminder.PERIOD} ${reminder.UNIT.toLowerCase()}`]);
  } else if (!QUIET_HOOKS.test(name)) report.add('content', undefined, name.split(/[/.]/).filter((part) => !/^(?:accessories|plugins|properties|xml)$/.test(part)).join('.') || 'hook');
}
