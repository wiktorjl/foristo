import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { Facet, StateEffect, StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { isSafeHref, isSafeImageSource } from '../../utils/safeUrl.mjs';
import { getCachedAssetObjectUrl, leaseAssetUrl, parseTurboAssetUrl } from '../../utils/assetUrls';
import {
  embedKind, isFrontMatterClose, isFrontMatterOpen, parseCallout, parseImageText, parseWikiLink, taskMarkOffset
} from '../../utils/markdownSyntax.mjs';
import { isDiagram, readHtmlTag } from '../../utils/markdownRich';
import { mountInlineMarkdown, mountMarkdown } from './markdownBlock.jsx';

// Live preview in the style of Obsidian: every line is shown rendered except the
// lines the cursor or selection touch, which show their Markdown source. Blocks
// that span lines (code fences, tables, callouts, math, diagrams) stay rendered
// until the cursor enters them. Nothing here changes the document; it only
// decorates it.

// How the open note links to others (see NotesWorkspace): resolve(target)
// tells whether a note has that title, open(link) follows a parsed wikilink and
// findTag(tag) searches the notes for a #tag. Null where notes cannot link.
export const noteLinks = Facet.define({ combine: (values) => values[0] ?? null });
export const noteMapId = Facet.define({ combine: (values) => values[0] ?? null });

const setFocus = StateEffect.define();
const editorFocus = StateField.define({
  create: () => false,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setFocus)) return effect.value;
    return value;
  }
});
const focusTracking = [editorFocus, EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing))];

// Line ranges [first, last] the selection touches. With the editor unfocused
// every line renders, so a note at rest reads like a preview.
function activeLineRanges(state) {
  if (!state.field(editorFocus, false)) return [];
  return state.selection.ranges.map((range) => [state.doc.lineAt(range.from).number, state.doc.lineAt(range.to).number]);
}

function touches(state, ranges, from, to) {
  if (!ranges.length) return false;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(Math.max(from, to)).number;
  return ranges.some(([start, end]) => start <= last && end >= first);
}

// YAML front matter opening the note, which renders as its properties.
// empty when nothing is written between its fences.
function frontMatter(state) {
  const { doc } = state;
  if (doc.lines < 2 || !isFrontMatterOpen(doc.line(1).text)) return null;
  for (let number = 2; number <= doc.lines; number += 1) {
    const line = doc.line(number);
    if (isFrontMatterClose(line.text)) return { from: 0, to: line.to, empty: !state.sliceDoc(doc.line(1).to, line.from).trim() };
  }
  return null;
}

// The callout a blockquote starts ("> [!type] Title"), or null.
function calloutAt(state, node) {
  return parseCallout(state.sliceDoc(node.from, state.doc.lineAt(node.from).to).replace(/^>\s?/, '').trimStart());
}

// A callout that renders as one block: not inside another block, and first on its line.
function blockCallout(state, node) {
  if (node.name !== 'Blockquote' || node.node.parent?.name !== 'Document') return null;
  if (state.sliceDoc(state.doc.lineAt(node.from).from, node.from).trim()) return null;
  return calloutAt(state, node);
}

// The "[!type]" opening a callout, which CommonMark reads as a link.
function isCalloutMark(state, node) {
  const paragraph = node.node.parent;
  const quote = paragraph?.parent;
  return paragraph?.name === 'Paragraph' && paragraph.from === node.from && quote?.name === 'Blockquote'
    && state.doc.lineAt(quote.from).number === state.doc.lineAt(node.from).number
    && /^\[![^\]]+\]$/.test(state.sliceDoc(node.from, node.to));
}

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const bullet = document.createElement('span');
    bullet.className = 'cm-md-bullet';
    bullet.textContent = '•';
    bullet.setAttribute('aria-hidden', 'true');
    return bullet;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(checked) { super(); this.checked = checked; }
  eq(other) { return other.checked === this.checked; }
  toDOM(view) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-md-checkbox';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Mark task as not done' : 'Mark task as done');
    // Toggling a task must not move the cursor onto its line.
    box.addEventListener('mousedown', (event) => event.preventDefault());
    box.addEventListener('click', (event) => {
      event.preventDefault();
      const position = view.posAtDOM(box);
      const line = view.state.doc.lineAt(position);
      const marker = /\[([ xX])\]/.exec(view.state.sliceDoc(position, line.to));
      if (!marker) return;
      const at = position + marker.index + 1;
      view.dispatch({ changes: { from: at, to: at + 1, insert: marker[1] === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' });
    });
    return box;
  }
  ignoreEvent() { return true; }
}

class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const rule = document.createElement('span');
    rule.className = 'cm-md-hr';
    rule.setAttribute('role', 'separator');
    return rule;
  }
}

class FenceWidget extends WidgetType {
  constructor(language) { super(); this.language = language; }
  eq(other) { return other.language === this.language; }
  toDOM() {
    const label = document.createElement('span');
    label.className = 'cm-md-code-language';
    label.textContent = this.language;
    return label;
  }
}

// What to undo when the editor drops a widget's element.
const mounted = new WeakMap();

class ImageWidget extends WidgetType {
  constructor(src, text, mapId) { super(); this.src = src; this.text = text; this.mapId = mapId; Object.assign(this, parseImageText(text)); }
  eq(other) { return other.src === this.src && other.text === this.text && other.mapId === this.mapId; }
  toDOM() {
    const host = document.createElement('span');
    host.className = 'cm-md-image-host';
    const showFallback = () => {
      const text = document.createElement('span');
      text.className = 'cm-md-image-missing';
      text.textContent = this.alt ? `🖼 ${this.alt}` : '🖼 Image';
      host.replaceChildren(text);
    };
    const showImage = (url) => {
      const image = document.createElement('img');
      image.className = 'cm-md-image';
      image.src = url;
      image.alt = this.alt;
      if (this.width) image.style.width = `${this.width}px`;
      if (this.height) image.style.height = `${this.height}px`;
      image.loading = 'lazy';
      image.addEventListener('error', showFallback, { once: true });
      host.replaceChildren(image);
    };
    const assetId = parseTurboAssetUrl(this.src);
    if (assetId) {
      if (!this.mapId) { showFallback(); return host; }
      const cached = getCachedAssetObjectUrl(this.mapId, assetId);
      const lease = leaseAssetUrl(this.mapId, assetId);
      mounted.set(host, lease.release);
      if (cached) { showImage(cached); return host; }
      const loading = document.createElement('span');
      loading.className = 'cm-md-image-loading';
      loading.textContent = this.alt ? `Loading ${this.alt}…` : 'Loading image…';
      host.replaceChildren(loading);
      lease.url.then((url) => {
        if (host.isConnected) showImage(url);
      }).catch(() => {
        if (host.isConnected) showFallback();
      });
      return host;
    }
    if (!isSafeImageSource(this.src)) { showFallback(); return host; }
    showImage(this.src);
    return host;
  }
  destroy(dom) { mounted.get(dom)?.(); }
}

// Text shown in place of a mark, such as the " > " between a wikilink's note and heading.
class TextWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(other) { return other.text === this.text; }
  toDOM() {
    const text = document.createElement('span');
    text.textContent = this.text;
    return text;
  }
}

// ![[file]], a file from an Obsidian vault, or $math$, drawn as Reading draws it.
class InlineWidget extends WidgetType {
  constructor(source) { super(); this.source = source; }
  eq(other) { return other.source === this.source; }
  toDOM() {
    const holder = document.createElement('span');
    mounted.set(holder, mountInlineMarkdown(holder, this.source, null));
    return holder;
  }
  destroy(dom) { mounted.get(dom)?.(); }
}

// Checks or unchecks a task drawn in a rendered block: index is its line
// within the block.
function toggleTaskInBlock(view, element, index, checked) {
  const { doc } = view.state;
  const number = doc.lineAt(view.posAtDOM(element)).number + index;
  if (number > doc.lines) return;
  const line = doc.line(number);
  const offset = taskMarkOffset(line.text);
  if (offset < 0) return;
  view.dispatch({ changes: { from: line.from + offset, to: line.from + offset + 1, insert: checked ? 'x' : ' ' }, userEvent: 'input.toggle' });
}

// A table, callout or the front matter, drawn by the Reading view's renderer.
// Clicking it opens its Markdown for editing; its links, tags, tasks and
// folding work in place.
class MarkdownBlockWidget extends WidgetType {
  constructor(source, kind, links, mapId) { super(); this.source = source; this.kind = kind; this.links = links; this.mapId = mapId; }
  eq(other) { return other.source === this.source && other.kind === this.kind && other.links === this.links && other.mapId === this.mapId; }
  toDOM(view) {
    const block = document.createElement('div');
    block.className = `cm-md-block cm-md-${this.kind}-widget`;
    mounted.set(block, mountMarkdown(block, { content: this.source, links: this.links, mapId: this.mapId,
      onToggleTaskLine: (index, checked) => toggleTaskInBlock(view, block, index, checked) }));
    block.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      const control = event.target.closest('a, button, summary, input, label');
      if (control) {
        // Keep the editor's cursor where it is; the click still works.
        if (control.tagName !== 'A') event.preventDefault();
        return;
      }
      event.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(block) }, scrollIntoView: true });
      view.focus();
    });
    return block;
  }
  destroy(dom) { mounted.get(dom)?.(); }
  ignoreEvent() { return true; }
}

// Whether a block shows as a drawing, and which: tables, callouts, math,
// diagrams and HTML that ends in the same block.
function blockKind(state, node) {
  if (node.name === 'Table') return 'table';
  if (node.name === 'MathBlock') return 'math';
  if (node.name === 'FencedCode') {
    const info = node.node.getChild('CodeInfo');
    return info && node.node.getChildren('CodeMark').length > 1 && isDiagram(state.sliceDoc(info.from, info.to)) ? 'diagram' : null;
  }
  if (node.name === 'HTMLBlock') {
    const source = state.sliceDoc(node.from, node.to);
    const tag = /^\s*<([a-z][a-z0-9]*)/i.exec(source)?.[1];
    return tag && (/^hr$/i.test(tag) || new RegExp(`</${tag}\\s*>\\s*$`, 'i').test(source)) ? 'html' : null;
  }
  return blockCallout(state, node) ? 'callout' : null;
}

// The closing tag of an inline <tag> among the nodes beside it, or null.
function closingTag(state, node, name) {
  let depth = 0;
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.name !== 'HTMLTag') continue;
    const tag = readHtmlTag(state.sliceDoc(next.from, next.to));
    if (tag?.name !== name) continue;
    if (!tag.closing) depth += 1;
    else if (depth === 0) return next;
    else depth -= 1;
  }
  return null;
}

// The address "[label]: address" gives a [text][label] link, or ''.
function referenceAddress(state, label) {
  const wanted = label.replace(/\s+/g, ' ').trim().toLowerCase();
  let address = '';
  syntaxTree(state).iterate({ enter(node) {
    if (address) return false;
    if (node.name !== 'LinkReference') return undefined;
    const name = node.node.getChild('LinkLabel');
    const url = node.node.getChild('URL');
    if (name && url && state.sliceDoc(name.from + 1, name.to - 1).replace(/\s+/g, ' ').trim().toLowerCase() === wanted) {
      address = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '');
    }
    return false;
  } });
  return address;
}

const hide = Decoration.replace({});
const lineClass = (className) => Decoration.line({ class: className });

// Hide a mark and the single space that follows it ("# ", "> ").
function hideWithSpace(state, decorations, from, to) {
  const end = state.sliceDoc(to, to + 1) === ' ' ? to + 1 : to;
  if (end > from) decorations.push(hide.range(from, end));
}

function addLineClasses(state, decorations, from, to, className) {
  for (let position = from; position <= to;) {
    const line = state.doc.lineAt(position);
    decorations.push(lineClass(className).range(line.from));
    position = line.to + 1;
  }
}

// [[Note#Heading|text]] shows its text, or "Note > Heading", and opens the
// note on click; ![[file]] shows the file's name.
function decorateWikiLink(state, decorations, node, isRendered, links) {
  const [open, close] = node.node.getChildren('WikiLinkMark');
  if (!close) return;
  const inner = state.sliceDoc(open.to, close.from);
  const link = parseWikiLink(inner);
  if (node.name === 'Embed' && embedKind(link.target) !== 'note') {
    if (isRendered) decorations.push(Decoration.replace({ widget: new InlineWidget(state.sliceDoc(node.from, node.to)) }).range(node.from, node.to));
    return;
  }
  const exists = !links || !link.target || links.resolve(link.target);
  const mark = Decoration.mark({
    class: `cm-md-link cm-md-wikilink${exists ? '' : ' cm-md-wikilink-unresolved'}`,
    attributes: { 'data-wikilink': inner, ...(isRendered ? { 'data-rendered': 'true' } : {}) }
  });
  if (!isRendered) {
    decorations.push(mark.range(open.to, close.from));
    return;
  }
  decorations.push(hide.range(node.from, open.to), hide.range(close.from, node.to));
  const bar = inner.indexOf('|');
  if (bar >= 0 && link.alias) {
    decorations.push(hide.range(open.to, open.to + bar + 1), mark.range(open.to + bar + 1, close.from));
    return;
  }
  const end = bar >= 0 ? open.to + bar : close.from;
  if (end < close.from) decorations.push(hide.range(end, close.from));
  for (let index = inner.indexOf('#'); index >= 0 && open.to + index < end; index = inner.indexOf('#', index + 1)) {
    const at = open.to + index;
    decorations.push(inner.slice(0, index).trim()
      ? Decoration.replace({ widget: new TextWidget(' > ') }).range(at, at + 1)
      : hide.range(at, at + 1));
  }
  decorations.push(mark.range(open.to, end));
}

function buildInline(view) {
  const { state } = view;
  const ranges = activeLineRanges(state);
  const links = state.facet(noteLinks);
  const mapId = state.facet(noteMapId);
  const decorations = [];
  const tree = syntaxTree(state);
  const front = frontMatter(state);
  // A callout the cursor is in shows all its Markdown, as a table does.
  const sources = [];
  const showsSource = (from, to) => touches(state, ranges, from, to) || sources.some(([start, end]) => from >= start && from <= end);
  if (front && (front.empty || touches(state, ranges, front.from, front.to))) {
    addLineClasses(state, decorations, front.from, front.to, 'cm-md-frontmatter');
  }
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from, to,
      enter(node) {
        const name = node.name;
        // The front matter is drawn whole, or shown as its source.
        if (front && name !== 'Document' && node.from < front.to) return false;
        const rendered = (from = node.from, to = node.to) => !showsSource(from, to);
        const heading = /^(ATX|Setext)Heading(\d)$/.exec(name);
        if (heading) {
          addLineClasses(state, decorations, node.from, node.to, `cm-md-heading cm-md-h${heading[2]}`);
          if (rendered()) {
            const cursor = node.node.cursor();
            if (cursor.firstChild()) do {
              if (cursor.name !== 'HeaderMark') continue;
              if (heading[1] === 'ATX' && cursor.from === node.from) hideWithSpace(state, decorations, cursor.from, cursor.to);
              else decorations.push(hide.range(cursor.from - (state.sliceDoc(cursor.from - 1, cursor.from) === ' ' ? 1 : 0), cursor.to));
            } while (cursor.nextSibling());
          }
          return;
        }
        switch (name) {
          case 'Emphasis': case 'StrongEmphasis': case 'Strikethrough': case 'InlineCode': case 'Highlight': {
            if (!rendered()) return;
            const markName = { InlineCode: 'CodeMark', Strikethrough: 'StrikethroughMark', Highlight: 'HighlightMark' }[name] || 'EmphasisMark';
            const cursor = node.node.cursor();
            if (cursor.firstChild()) do {
              if (cursor.name === markName && cursor.to > cursor.from) decorations.push(hide.range(cursor.from, cursor.to));
            } while (cursor.nextSibling());
            return;
          }
          case 'Link': {
            if (isCalloutMark(state, node)) {
              decorations.push(Decoration.mark({ class: 'cm-md-callout-mark' }).range(node.from, node.to));
              return false;
            }
            const marks = node.node.getChildren('LinkMark');
            const url = node.node.getChild('URL');
            const label = node.node.getChild('LinkLabel');
            const href = url ? state.sliceDoc(url.from, url.to).replace(/^<|>$/g, '') : '';
            const close = marks.find((mark) => state.sliceDoc(mark.from, mark.to) === ']');
            if (!marks.length || !close) return;
            // [text][label] and [label] take their address from the note. Without
            // one the brackets are only text.
            const reference = url ? '' : state.sliceDoc(...(label && label.to - label.from > 2 ? [label.from + 1, label.to - 1] : [marks[0].to, close.from]));
            if (!url && !referenceAddress(state, reference)) return;
            const isRendered = rendered();
            if (close.from > marks[0].to) {
              decorations.push(Decoration.mark({ class: 'cm-md-link', attributes: !url || isSafeHref(href)
                ? { ...(url ? { 'data-href': href } : { 'data-reference': reference }), ...(isRendered ? { 'data-rendered': 'true' } : {}) } : {} }).range(marks[0].to, close.from));
            }
            if (isRendered) {
              decorations.push(hide.range(marks[0].from, marks[0].to));
              decorations.push(hide.range(close.from, node.to));
            }
            // The text may hold marks of its own; the address has none to draw.
            return;
          }
          case 'InlineMath':
            if (rendered()) decorations.push(Decoration.replace({ widget: new InlineWidget(state.sliceDoc(node.from, node.to)) }).range(node.from, node.to));
            return false;
          case 'FootnoteReference':
            decorations.push(Decoration.mark({ class: 'cm-md-footnote-ref' }).range(node.from, node.to));
            return false;
          case 'InlineFootnote':
            decorations.push(Decoration.mark({ class: 'cm-md-footnote-inline' }).range(node.from, node.to));
            return;
          case 'HTMLTag': {
            if (!rendered()) return false;
            const tag = readHtmlTag(state.sliceDoc(node.from, node.to));
            if (!tag || tag.closing || tag.image || tag.void) return false;
            const end = closingTag(state, node.node, tag.name);
            if (!end || !rendered(node.from, end.to)) return false;
            if (end.from > node.to) decorations.push(Decoration.mark({ tagName: tag.name === 'a' ? 'span' : tag.name }).range(node.to, end.from));
            decorations.push(hide.range(node.from, node.to), hide.range(end.from, end.to));
            return false;
          }
          case 'WikiLink': case 'Embed':
            decorateWikiLink(state, decorations, node, rendered(), links);
            return false;
          case 'Hashtag': {
            const isRendered = rendered();
            decorations.push(Decoration.mark({ ...(isRendered ? { class: 'cm-md-tag-pill' } : {}), attributes: {
              'data-tag': state.sliceDoc(node.from, node.to), ...(isRendered ? { 'data-rendered': 'true' } : {}) } }).range(node.from, node.to));
            return;
          }
          case 'Image': {
            if (!rendered()) return false;
            const marks = node.node.getChildren('LinkMark');
            const url = node.node.getChild('URL');
            const close = marks.find((mark) => state.sliceDoc(mark.from, mark.to) === ']');
            const alt = close ? state.sliceDoc(marks[0].to, close.from) : '';
            decorations.push(Decoration.replace({ widget: new ImageWidget(url ? state.sliceDoc(url.from, url.to) : '', alt, mapId) }).range(node.from, node.to));
            return false;
          }
          case 'Autolink': {
            const url = node.node.getChild('URL');
            if (!url) return false;
            const href = state.sliceDoc(url.from, url.to);
            const target = /^[^:/]+@/.test(href) && !href.includes(':') ? `mailto:${href}` : href;
            const isRendered = rendered();
            decorations.push(Decoration.mark({ class: 'cm-md-link', attributes: isSafeHref(target)
              ? { 'data-href': target, ...(isRendered ? { 'data-rendered': 'true' } : {}) } : {} }).range(url.from, url.to));
            if (isRendered) {
              decorations.push(hide.range(node.from, url.from));
              decorations.push(hide.range(url.to, node.to));
            }
            return false;
          }
          case 'URL': {
            // A bare web or mail address (GFM autolink), not one in link syntax.
            if (/^(?:Link|Image|LinkReference|Autolink)$/.test(node.node.parent?.name)) return;
            const href = state.sliceDoc(node.from, node.to);
            const target = /^www\./i.test(href) ? `https://${href}` : /^[^:/?#]+@/.test(href) ? `mailto:${href}` : href;
            if (!isSafeHref(target)) return;
            decorations.push(Decoration.mark({ class: 'cm-md-link', attributes: { 'data-href': target,
              ...(rendered() ? { 'data-rendered': 'true' } : {}) } }).range(node.from, node.to));
            return;
          }
          case 'Escape':
            if (rendered()) decorations.push(hide.range(node.from, node.from + 1));
            return;
          case 'Blockquote': {
            const callout = calloutAt(state, node);
            if (!callout) {
              addLineClasses(state, decorations, node.from, node.to, 'cm-md-quote');
              return;
            }
            if (blockCallout(state, node)) {
              // Drawn whole (see blockPreview) until the cursor enters it.
              if (!touches(state, ranges, node.from, node.to)) return false;
              sources.push([node.from, node.to]);
            }
            addLineClasses(state, decorations, node.from, node.to, `cm-md-quote cm-md-callout-source md-callout-${callout.kind}`);
            return;
          }
          case 'QuoteMark':
            if (rendered()) hideWithSpace(state, decorations, node.from, node.to);
            return;
          case 'HorizontalRule':
            decorations.push(lineClass('cm-md-hr-line').range(state.doc.lineAt(node.from).from));
            if (rendered()) decorations.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
            return;
          case 'ListItem': {
            const mark = node.node.getChild('ListMark');
            if (!mark) return;
            const task = node.node.getChild('Task');
            const marker = task?.getChild('TaskMarker');
            const bullet = node.node.parent?.name === 'BulletList';
            const markLine = state.doc.lineAt(mark.from);
            const isRendered = !showsSource(mark.from, mark.to);
            if (marker) {
              const checked = /x/i.test(state.sliceDoc(marker.from, marker.to));
              if (checked) decorations.push(Decoration.mark({ class: 'cm-md-task-done' }).range(marker.to, Math.min(task.to, markLine.to)));
              if (isRendered) {
                decorations.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(bullet ? mark.from : marker.from, marker.to));
              }
            } else if (bullet && isRendered) {
              decorations.push(Decoration.replace({ widget: new BulletWidget() }).range(mark.from, mark.to));
            } else if (!bullet) {
              decorations.push(Decoration.mark({ class: 'cm-md-list-number' }).range(mark.from, mark.to));
            }
            return;
          }
          case 'MathBlock': case 'HTMLBlock':
            // Drawn whole (see blockPreview) until the cursor enters it.
            if (name === 'MathBlock') addLineClasses(state, decorations, node.from, node.to, 'cm-md-math-source');
            return false;
          case 'FencedCode': case 'CodeBlock': {
            if (node.node.parent?.name === 'Document' && blockKind(state, node) && !touches(state, ranges, node.from, node.to)) return false;
            const first = state.doc.lineAt(node.from);
            const last = state.doc.lineAt(node.to);
            const open = name === 'FencedCode' && !showsSource(node.from, node.to);
            for (let number = first.number; number <= last.number; number += 1) {
              const line = state.doc.line(number);
              const edge = `${number === first.number ? ' cm-md-codeblock-begin' : ''}${number === last.number ? ' cm-md-codeblock-end' : ''}`;
              decorations.push(lineClass(`cm-md-codeblock${edge}`).range(line.from));
            }
            if (open) {
              const marks = node.node.getChildren('CodeMark');
              const info = node.node.getChild('CodeInfo');
              if (marks[0]) {
                decorations.push(lineClass('cm-md-fence').range(first.from));
                decorations.push(Decoration.replace({ widget: new FenceWidget(info ? state.sliceDoc(info.from, info.to) : '') }).range(marks[0].from, first.to));
              }
              const closing = marks.length > 1 ? marks[marks.length - 1] : null;
              if (closing && state.doc.lineAt(closing.from).number !== first.number) {
                decorations.push(lineClass('cm-md-fence').range(last.from));
                decorations.push(hide.range(closing.from, state.doc.lineAt(closing.from).to));
              }
            }
            return false;
          }
          case 'Table':
            // Rendered tables are blocks (see blockPreview); their cells need nothing here.
            if (node.node.parent?.name === 'Document' && !touches(state, ranges, node.from, node.to)) return false;
            addLineClasses(state, decorations, node.from, node.to, 'cm-md-table-source');
            return;
          default:
        }
      }
    });
  }
  return Decoration.set(decorations, true);
}

const linksChanged = (before, after) => before.facet(noteLinks) !== after.facet(noteLinks) || before.facet(noteMapId) !== after.facet(noteMapId);

const inlinePreview = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = buildInline(view); }
  update(update) {
    const focusChanged = update.startState.field(editorFocus, false) !== update.state.field(editorFocus, false);
    if (update.docChanged || update.viewportChanged || update.selectionSet || focusChanged
      || syntaxTree(update.startState) !== syntaxTree(update.state) || linksChanged(update.startState, update.state)) {
      this.decorations = buildInline(update.view);
    }
  }
}, {
  decorations: (plugin) => plugin.decorations,
  eventHandlers: {
    mousedown(event, view) {
      const target = event.target.closest?.('.cm-md-link[data-href], [data-reference], [data-wikilink], [data-tag]');
      if (!target || event.button !== 0) return false;
      // Rendered links and tags open on click; while they show their source,
      // a modified click opens them and a plain click places the cursor.
      if (!target.dataset.rendered && !event.metaKey && !event.ctrlKey) return false;
      const links = view.state.facet(noteLinks);
      const href = target.dataset.reference !== undefined ? referenceAddress(view.state, target.dataset.reference) : target.dataset.href;
      if (href && !isSafeHref(href)) return false;
      if (href?.startsWith('#')) {
        // A heading of this note.
        if (!links) return false;
        links.open(parseWikiLink(href));
      } else if (href) window.open(href, '_blank', 'noopener,noreferrer');
      else if (!links) return false;
      else if (target.dataset.wikilink !== undefined) links.open(parseWikiLink(target.dataset.wikilink));
      else links.findTag(target.dataset.tag);
      event.preventDefault();
      return true;
    }
  }
});

// Blocks drawn whole: the front matter and those of blockKind. Multi-line
// replacements must come from a state field, not a view plugin.
function buildBlocks(state) {
  const ranges = activeLineRanges(state);
  const links = state.facet(noteLinks);
  const mapId = state.facet(noteMapId);
  const decorations = [];
  const block = (from, to, kind) => decorations.push(Decoration.replace({
    widget: new MarkdownBlockWidget(state.sliceDoc(from, to), kind, links, mapId), block: true
  }).range(from, to));
  const front = frontMatter(state);
  if (front && !front.empty && !touches(state, ranges, front.from, front.to)) block(front.from, front.to, 'properties');
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'Document') return true;
      if (front && node.from < front.to) return false;
      const kind = blockKind(state, node);
      if (!kind || touches(state, ranges, node.from, node.to)) return false;
      const from = state.doc.lineAt(node.from).from;
      if (state.sliceDoc(from, node.from).trim()) return false;
      block(from, state.doc.lineAt(node.to).to, kind);
      return false;
    }
  });
  return Decoration.set(decorations, true);
}

const blockPreview = StateField.define({
  create: (state) => buildBlocks(state),
  update(value, transaction) {
    const focusChanged = transaction.effects.some((effect) => effect.is(setFocus));
    if (transaction.docChanged || transaction.selection || focusChanged
      || syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
      || linksChanged(transaction.startState, transaction.state)) return buildBlocks(transaction.state);
    return value;
  },
  provide: (field) => EditorView.decorations.from(field)
});

export function livePreview() {
  return [focusTracking, inlinePreview, blockPreview, EditorView.editorAttributes.of({ class: 'cm-live-preview' })];
}
