import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Bug, Check, ChevronRight, CircleCheck, CircleHelp, ClipboardList, FileText, Flame, Image as ImageIcon, Info, List,
  Paperclip, Pencil, Quote, TriangleAlert, X, Zap
} from 'lucide-react';
import { isSafeHref, isSafeImageSource } from './safeUrl.mjs';
import { getCachedAssetObjectUrl, leaseAssetUrl, parseTurboAssetUrl } from './assetUrls';
import { ENLARGEABLE } from './enlargeable.mjs';
import whenVisible from './whenVisible';
import {
  closesFence, eachTextLine, embedKind, findHeading, frontMatterEnd, isBlockIdLine, openFence, parseCallout, parseImageText,
  parseProperties, parseWikiLink, stripBlockId, stripComments
} from './markdownSyntax.mjs';
import { FOOTNOTE_DEFINITION, MATH_BLOCK_OPEN, closesMathBlock, noteParser, readInlineMath } from './noteMarkdown.mjs';
import { CodeBlock, Diagram, HtmlBlock, MathView, decodeEntity, htmlImage, htmlTagProps, isDiagram, readHtmlTag } from './markdownRich';
import { brand } from '../../shared/branding.mjs';

/**
 * Normalize invisible copy-paste characters (non-breaking spaces, zero-width spaces)
 */
function normalizeLine(str) {
  return String(str || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '');
}

const NO_CONTEXT = {};

const typeName = (element) => noteParser.nodeSet.types[element.type].name;
const labelKey = (label) => label.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Render inline Markdown, which may span lines; each line break shows as one.
 * It is parsed with the editor's rules (see noteMarkdown.mjs), so Reading and
 * Live preview agree. context.links, where notes link to each other, resolves
 * and opens [[wikilinks]] and finds #tags; without it they are shown but do
 * nothing.
 */
export function renderInlineMarkdown(text, keyPrefix = 'inl', context = NO_CONTEXT) {
  if (text === null || text === undefined || text === '') return null;
  const source = normalizeLine(text).split('\n').map((line, index) => stripBlockId(index ? line.trimStart() : line)).join('\n');
  return renderRange(source, 0, source.length, noteParser.parseInline(source, 0), keyPrefix, context);
}

function plainText(text, key) {
  if (!text.includes('\n')) return text;
  return text.split('\n').map((line, index) => <React.Fragment key={`${key}_l${index}`}>{index > 0 && <br />}{line}</React.Fragment>);
}

// The text from from to to, with the elements parsed in it.
function renderRange(source, from, to, elements, keyPrefix, context) {
  const output = [];
  let position = from;
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];
    if (element.from < from) continue;
    if (element.to > to) break;
    const key = `${keyPrefix}_${element.from}`;
    if (element.from > position) output.push(plainText(source.slice(position, element.from), `${key}t`));
    position = element.to;
    if (typeName(element) !== 'HTMLTag') { output.push(renderElement(source, element, key, context)); continue; }
    const tagSource = source.slice(element.from, element.to);
    const tag = readHtmlTag(tagSource);
    if (tag?.image) { output.push(<React.Fragment key={key}>{htmlImage(tagSource, imageOf(context))}</React.Fragment>); continue; }
    if (tag?.void) { output.push(React.createElement(tag.name, { key })); continue; }
    const close = tag && !tag.closing ? closingTag(source, elements, index, tag.name) : -1;
    if (close < 0) { output.push(tagSource); continue; }
    const end = elements[close];
    output.push(React.createElement(tag.name, { key, ...htmlTagProps(tagSource, tag.name) },
      renderRange(source, element.to, end.from, elements.slice(index + 1, close), key, context)));
    position = end.to;
    index = close;
  }
  if (position < to) output.push(plainText(source.slice(position, to), `${keyPrefix}_end`));
  return output;
}

function closingTag(source, elements, open, name) {
  let depth = 0;
  for (let index = open + 1; index < elements.length; index += 1) {
    if (typeName(elements[index]) !== 'HTMLTag') continue;
    const tag = readHtmlTag(source.slice(elements[index].from, elements[index].to));
    if (tag?.name !== name) continue;
    if (!tag.closing) depth += 1;
    else if (depth === 0) return index;
    else depth -= 1;
  }
  return -1;
}

const imageOf = (context) => function image({ key, src, alt, width, height }) {
  return <MarkdownImage key={key} src={src} alt={alt} width={width} height={height} mapId={context.mapId} enlarge={context.enlargeImages} />;
};

const WRAPPERS = { Emphasis: 'em', StrongEmphasis: 'strong', Strikethrough: 'del', Highlight: 'mark' };

function renderElement(source, element, key, context) {
  const name = typeName(element);
  const text = source.slice(element.from, element.to);
  const children = element.children || [];
  // What stands between the marks around an element.
  const inner = () => renderRange(source, children[0].to, children[children.length - 1].from, children.slice(1, -1), key, context);
  if (WRAPPERS[name]) return React.createElement(WRAPPERS[name], { key, className: name === 'Highlight' ? 'md-highlight' : undefined }, inner());
  switch (name) {
    case 'InlineCode': {
      const code = source.slice(children[0].to, children[children.length - 1].from).replace(/\n/g, ' ');
      return <code key={key} className="md-inline-code">{/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code}</code>;
    }
    case 'InlineMath': {
      const math = readInlineMath(text);
      return <MathView key={key} tex={math.tex} display={math.display} />;
    }
    case 'WikiLink': case 'Embed': return <WikiLink key={key} source={text} context={context} />;
    case 'Hashtag': return <TagLabel key={key} tag={text} context={context} />;
    case 'TextComment': case 'BlockId': case 'Comment': return null;
    case 'Escape': return text.slice(1);
    case 'Entity': return decodeEntity(text);
    case 'HardBreak': return <br key={key} />;
    case 'FootnoteReference': return <FootnoteLink key={key} id={text.slice(2, -1)} context={context} />;
    case 'InlineFootnote': return <FootnoteLink key={key} id={text} context={context} />;
    case 'Autolink': case 'URL': {
      const address = text.replace(/^<|>$/g, '');
      const href = /^www\./i.test(address) ? `https://${address}`
        : /^[^:/?#]+@/.test(address) ? `mailto:${address}` : address;
      return isSafeHref(href) ? <TextLink key={key} href={href} context={context}>{address}</TextLink> : text;
    }
    case 'Link': case 'Image': {
      const close = children.findIndex((child, index) => index > 0 && typeName(child) === 'LinkMark');
      const label = source.slice(children[0].to, children[close].from);
      const part = (type) => { const child = children.find((item, index) => index > close && typeName(item) === type); return child && source.slice(child.from, child.to); };
      const reference = part('URL') === undefined && context.references?.get(labelKey(part('LinkLabel')?.slice(1, -1) || label));
      const href = reference ? reference.href : part('URL')?.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1');
      const title = reference ? reference.title : part('LinkTitle')?.slice(1, -1);
      if (name === 'Image' && href !== undefined) {
        const { alt, width, height } = parseImageText(label);
        return <MarkdownImage key={key} alt={alt} src={href} title={title} width={width} height={height} mapId={context.mapId} enlarge={context.enlargeImages} />;
      }
      // An image in a link follows the link.
      const content = renderRange(source, children[0].to, children[close].from, children.slice(1, close), key, { ...context, enlargeImages: false });
      if (name === 'Image' || href === undefined || !isSafeHref(href)) {
        return <React.Fragment key={key}>{source.slice(element.from, children[0].to)}{content}{source.slice(children[close].from, element.to)}</React.Fragment>;
      }
      return <TextLink key={key} href={href} title={title} context={context}>{content}</TextLink>;
    }
    default: return plainText(text, key);
  }
}

// Shows a line of the rendered note and moves the focus there.
function goTo(element) {
  if (!element) return;
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
  element.scrollIntoView({ block: 'nearest' });
  element.focus({ preventScroll: true });
}

// A web link opens in a new tab; "#heading" goes to that heading in this note.
function TextLink({ href, title, context, children }) {
  if (!href.startsWith('#')) {
    return <a href={href} title={title || undefined} target="_blank" rel="noopener noreferrer" className="md-link"
      onClick={(event) => event.stopPropagation()}>{children}</a>;
  }
  return <a href={href} title={title || undefined} className="md-link" onClick={(event) => {
    event.preventDefault();
    event.stopPropagation();
    if (context.links?.open) { context.links.open(parseWikiLink(href)); return; }
    const note = event.currentTarget.closest('.md-rendered-content');
    const headings = [...(note?.querySelectorAll('.md-heading') || [])].map((element) => ({ element, text: element.textContent }));
    goTo(findHeading(headings, href.slice(1))?.element);
  }}>{children}</a>;
}

// The number of a footnote, which goes to its text below the note.
function FootnoteLink({ id, context }) {
  const number = context.footnotes?.numbers.get(id);
  if (!number) return <sup className="md-footnote-ref">{id.startsWith('^[') ? '*' : id}</sup>;
  // A link rather than a button, so the line cannot break between it and a full stop.
  return <sup className="md-footnote-ref"><a href={`#footnote-${number}`} aria-label={`Footnote ${number}`} data-footnote-ref={number} onClick={(event) => {
    event.preventDefault();
    event.stopPropagation();
    goTo(event.currentTarget.closest('.md-rendered-content')?.querySelector(`[data-footnote="${number}"]`));
  }}>{number}</a></sup>;
}

function Footnotes({ context }) {
  const { numbers, texts } = context.footnotes;
  if (!numbers.size) return null;
  return <section className="md-footnotes" aria-label="Footnotes"><ol>
    {[...numbers].map(([id, number]) => <li key={id} data-footnote={number}>
      {id.startsWith('^[') ? renderInlineMarkdown(id.slice(2, -1), `footnote_${number}`, context)
        : renderBlocks(texts.get(id).lines, texts.get(id).offset, context)}
      <button type="button" className="md-footnote-back" aria-label={`Back to the text of footnote ${number}`} onClick={(event) => {
        event.stopPropagation();
        goTo(event.currentTarget.closest('.md-rendered-content')?.querySelector(`[data-footnote-ref="${number}"]`));
      }}>↩</button>
    </li>)}
  </ol></section>;
}

const REFERENCE = /^ {0,3}\[(?!\^)((?:\\.|[^\]\\])+)\]:[ \t]*(?:<([^>]*)>|(\S+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*$/;

// Takes the footnotes and link addresses out of the lines, leaving blank lines
// so the others keep their numbers, and numbers the footnotes as they are used.
function readDefinitions(lines) {
  const references = new Map();
  const texts = new Map();
  const numbers = new Map();
  if (!lines.some((line) => line.includes(']:') || line.includes('^['))) return { lines, references, footnotes: { numbers, texts } };
  const result = lines.slice();
  const outside = [];
  eachTextLine(lines, (_line, index) => outside.push(index));
  let open = null;
  for (const index of outside) {
    const line = lines[index];
    const note = FOOTNOTE_DEFINITION.exec(line);
    const reference = !note && REFERENCE.exec(line);
    if (note) {
      open = { offset: index, lines: [line.slice(note[0].length)] };
      if (!texts.has(note[1])) texts.set(note[1], open);
      result[index] = '';
    } else if (reference) {
      open = null;
      const key = labelKey(reference[1]);
      if (!references.has(key)) references.set(key, { href: reference[2] ?? reference[3], title: reference[4] ?? reference[5] ?? reference[6] });
      result[index] = '';
    } else if (open && index === open.offset + open.lines.length && (!line.trim() || /^(?: {2,}|\t)/.test(line))) {
      // Indented lines go on with the footnote, also after a blank one.
      open.lines.push(line.replace(/^(?: {1,4}|\t)/, ''));
      if (line.trim()) result[index] = '';
    } else {
      open = null;
    }
  }
  for (const index of outside) {
    for (const [mark, id] of result[index].replace(/(`+)[^`].*?\1/g, '').matchAll(/\[\^([^\]\s]+)\]|\^\[[^\]\n]+\]/g)) {
      const name = id ?? mark;
      if (!numbers.has(name) && (id === undefined || texts.has(id))) numbers.set(name, numbers.size + 1);
    }
  }
  return { lines: result, references, footnotes: { numbers, texts } };
}

const EMBED_ICONS = { image: ImageIcon, file: Paperclip };

function MarkdownImage({ src, alt, title, width, height, mapId, enlarge }) {
  const assetId = parseTurboAssetUrl(src);
  const direct = !assetId && isSafeImageSource(src) ? src : null;
  const cached = assetId && mapId ? getCachedAssetObjectUrl(mapId, assetId) : null;
  const [loaded, setLoaded] = useState(null);
  const [directFailed, setDirectFailed] = useState(false);
  const placeholderRef = useRef(null);
  const size = width ? { width, height: height || undefined } : undefined;

  // Cards show notes too, so a map can hold hundreds of images: download one
  // only once it comes into view, and keep its URL for as long as it is shown.
  const assetKey = assetId && mapId ? `${mapId}:${assetId}` : null;
  useEffect(() => {
    if (!assetKey) return undefined;
    let lease = null;
    let cancelled = false;
    const load = () => {
      lease = leaseAssetUrl(mapId, assetId);
      lease.url
        .then((url) => { if (!cancelled) setLoaded({ key: assetKey, url, error: false }); })
        .catch(() => { if (!cancelled) setLoaded({ key: assetKey, url: null, error: true }); });
    };
    const stopWaiting = placeholderRef.current ? whenVisible(placeholderRef.current, load) : load();
    return () => { cancelled = true; stopWaiting?.(); lease?.release(); };
  }, [assetKey, mapId, assetId]);

  if (assetId) {
    const resolvedUrl = loaded?.key === assetKey ? loaded.url : cached;
    const failed = !mapId || (loaded?.key === assetKey && loaded.error);
    if (failed) return <span className="md-image-missing">{alt ? `🖼 ${alt}` : '🖼 Image'}</span>;
    if (!resolvedUrl) return <span ref={placeholderRef} className="md-image-loading">{alt ? `Loading ${alt}…` : 'Loading image…'}</span>;
    return <img className="md-image" {...(enlarge && ENLARGEABLE)} src={resolvedUrl} alt={alt} title={title} style={size} loading="lazy" />;
  }
  if (!direct || directFailed) return <span className="md-image-missing">{alt ? `🖼 ${alt}` : '🖼 Image'}</span>;
  return <img className="md-image" {...(enlarge && ENLARGEABLE)} src={direct} alt={alt} title={title} style={size} loading="lazy" onError={() => setDirectFailed(true)} />;
}

// [[Note#Heading|text]] opens that note; ![[file.png]] names a file from an
// Obsidian vault, which the app does not have.
function WikiLink({ source, context }) {
  const embed = source.startsWith('!');
  const link = parseWikiLink(source.slice(embed ? 3 : 2, -2));
  const kind = embed ? embedKind(link.target) : 'note';
  if (kind !== 'note') {
    const Icon = EMBED_ICONS[kind];
    return (
      <span className="md-embed" title={`“${link.target}” is embedded from an Obsidian vault and is not in ${brand.name}`}>
        <Icon size="1em" aria-hidden="true" />
        {link.target}
      </span>
    );
  }
  const icon = embed && <FileText className="md-wikilink-icon" size="1em" aria-hidden="true" />;
  const { links } = context;
  if (!links) return <span className="md-wikilink">{icon}{link.label}</span>;
  const exists = !link.target || links.resolve(link.target);
  return (
    <button
      type="button"
      className={`md-wikilink${exists ? '' : ' unresolved'}`}
      title={exists ? undefined : `Create the note “${link.target}”`}
      onClick={(event) => {
        event.stopPropagation();
        links.open(link);
      }}
    >
      {icon}
      {link.label}
    </button>
  );
}

function TagLabel({ tag, context }) {
  const find = context.links?.findTag;
  if (!find) return <span className="md-tag">{tag}</span>;
  return (
    <button
      type="button"
      className="md-tag"
      title={`Find notes with ${tag}`}
      onClick={(event) => {
        event.stopPropagation();
        find(tag);
      }}
    >
      {tag}
    </button>
  );
}

const CALLOUT_ICONS = {
  note: Pencil, abstract: ClipboardList, info: Info, todo: CircleCheck, tip: Flame, success: Check, question: CircleHelp,
  warning: TriangleAlert, failure: X, danger: Zap, bug: Bug, example: List, quote: Quote
};

// A callout: its title, then its lines as Markdown of their own. A + or -
// after the type makes it fold, open or closed.
function Callout({ callout, lines, offset, context }) {
  const Icon = CALLOUT_ICONS[callout.kind];
  const title = (
    <>
      <Icon className="md-callout-icon" size="1.1em" aria-hidden="true" />
      <span className="md-callout-title-text">
        {callout.title ? renderInlineMarkdown(callout.title, `callout_${offset}`, context) : callout.defaultTitle}
      </span>
    </>
  );
  const body = lines.some((line) => line.trim()) && (
    <div className="md-callout-content">{renderBlocks(lines, offset, context)}</div>
  );
  const className = `md-callout md-callout-${callout.kind}`;
  if (callout.fold) {
    return (
      <details className={className} data-callout={callout.type} open={callout.fold === '+'}>
        <summary className="md-callout-title">
          {title}
          <ChevronRight className="md-callout-fold" size="1em" aria-hidden="true" />
        </summary>
        {body}
      </details>
    );
  }
  return (
    <div className={className} data-callout={callout.type} role="note">
      <div className="md-callout-title">{title}</div>
      {body}
    </div>
  );
}

const TAG_KEYS = new Set(['tags', 'tag']);

// YAML front matter, shown as Obsidian shows a note's properties.
function Properties({ lines, context }) {
  const properties = parseProperties(lines);
  if (properties && !properties.length) return null;
  return (
    <div className="md-properties" role="group" aria-label="Properties">
      {properties ? (
        <dl>
          {properties.map(({ key, values }, index) => (
            <div key={index} className="md-property">
              <dt>{key}</dt>
              <dd>
                {values.length ? values.map((value, valueIndex) => TAG_KEYS.has(key.toLowerCase())
                  ? <TagLabel key={valueIndex} tag={`#${value.replace(/^#/, '')}`} context={context} />
                  : (
                    <span key={valueIndex} className="md-property-value">
                      {renderInlineMarkdown(value, `property_${index}_${valueIndex}`, context)}
                    </span>
                  )) : <span className="md-property-empty">—</span>}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <pre className="md-properties-source"><code>{lines.join('\n')}</code></pre>
      )}
    </div>
  );
}

/**
 * Helpers for GFM Pipe Tables, Pipe-only Tables, ASCII Grid Tables, and TSV Tables
 */
function parseTableCells(rowLine, delimiter = '|') {
  let trimmed = normalizeLine(rowLine).trim();
  if (delimiter === '\t') {
    return trimmed.split('\t').map((c) => c.trim());
  }
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isGfmSeparatorRow(rowLine) {
  const trimmed = normalizeLine(rowLine).trim();
  if (!trimmed.includes('|')) return false;
  if (!/[-–—]/.test(trimmed)) return false;
  const cells = parseTableCells(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?[-–—\s]{1,}:?$/.test(c) && /[-–—]/.test(c));
}

function isAsciiGridBorderRow(rowLine) {
  const trimmed = normalizeLine(rowLine).trim();
  return /^\+[-=+–—]+\+$/.test(trimmed);
}

function isPipeTableRow(rowLine) {
  const trimmed = normalizeLine(rowLine).trim();
  if (!trimmed || openFence(trimmed) || trimmed.startsWith('>')) return false;
  const pipeCount = (trimmed.match(/\|/g) || []).length;
  return pipeCount >= 2;
}

function isTabTableRow(rowLine) {
  const raw = String(rowLine || '').replace(/\r$/, '');
  if (!raw.trim() || openFence(raw)) return false;
  const tabCount = (raw.match(/\t/g) || []).length;
  return tabCount >= 2;
}

function findNextNonEmptyLineIndex(lines, startIdx) {
  let j = startIdx;
  while (j < lines.length && !normalizeLine(lines[j]).trim()) {
    j++;
  }
  return j < lines.length ? j : -1;
}

function parseColumnAlignments(sepLine) {
  if (!sepLine || isAsciiGridBorderRow(sepLine)) return [];
  return parseTableCells(sepLine).map((c) => {
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    return 'left';
  });
}

function detectTableKind(lines, idx) {
  if (idx >= lines.length) return null;
  const curr = normalizeLine(lines[idx]).trim();
  const nextIdx = findNextNonEmptyLineIndex(lines, idx + 1);
  const next = nextIdx !== -1 ? normalizeLine(lines[nextIdx]).trim() : '';

  // 1. Standard GFM table: header row with | followed by | --- | --- | separator row (even across a blank line)
  if (curr.includes('|') && isGfmSeparatorRow(next)) {
    return { kind: 'gfm', sepIdx: nextIdx };
  }

  // 2. ASCII grid table: +---+---+ border row followed by | ... | row
  if (isAsciiGridBorderRow(curr) && next.includes('|')) {
    return { kind: 'ascii', headerIdx: nextIdx };
  }

  // 3. Consecutive pipe-delimited rows (| a | b | c | followed by | d | e | f |) even without separator
  if (isPipeTableRow(curr) && isPipeTableRow(next)) {
    const c1 = parseTableCells(curr).length;
    const c2 = parseTableCells(next).length;
    if (c1 >= 2 && c1 === c2) {
      return { kind: 'pipe_rows', secondIdx: nextIdx };
    }
  }

  // 4. Consecutive tab-separated rows (copied from rendered HTML table)
  if (isTabTableRow(lines[idx]) && nextIdx === idx + 1 && isTabTableRow(lines[nextIdx])) {
    return { kind: 'tsv' };
  }

  return null;
}

const HEADING = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
// HTML that starts a block, as in CommonMark; other tags belong to a line.
const HTML_BLOCK = /^ {0,3}<(?:!--|\/?(?:address|article|aside|blockquote|center|details|div|dl|dt|dd|figure|figcaption|footer|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?=[\s/>]|$))/i;

// Columns of white space before the text, with tabs to every fourth column.
function indentOf(line) {
  let width = 0;
  for (const char of line) {
    if (char === ' ') width += 1;
    else if (char === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

function dedent(line, columns) {
  let width = 0;
  let index = 0;
  while (index < line.length && width < columns && /[ \t]/.test(line[index])) {
    width += line[index] === '\t' ? 4 - (width % 4) : 1;
    index += 1;
  }
  return ' '.repeat(Math.max(0, width - columns)) + line.slice(index);
}

// Whether a line starts a block of its own, so it cannot continue the paragraph
// above it. A numbered list interrupts text only when it starts at 1.
function startsBlock(line) {
  if (HEADING.test(line) || RULE.test(line) || openFence(line) || MATH_BLOCK_OPEN.test(line) || HTML_BLOCK.test(line) || /^\s*[>|]/.test(line)) return true;
  const item = LIST_ITEM.exec(line);
  return Boolean(item) && item[4] !== '' && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1);
}

// A line without ">" right after a quoted paragraph line continues that
// paragraph inside the quote, as in CommonMark (and Live preview).
function continuesQuote(quoted, line) {
  const previous = quoted[quoted.length - 1];
  if (!line.trim() || startsBlock(line) || !previous?.trim()) return false;
  const text = previous.replace(/^\s*(?:>\s?)+/, '');
  if (HEADING.test(text) || RULE.test(text) || openFence(text) || /^\s*\|/.test(text)) return false;
  let last = -1;
  eachTextLine(quoted, (_line, index) => { last = index; });
  return last === quoted.length - 1;
}

// The list starting at lines[start]: its items, each with its own lines, and
// the index after it. An item holds the lines indented below its marker, two
// columns or more, so lists nest however they were indented.
function readList(lines, start) {
  const first = LIST_ITEM.exec(normalizeLine(lines[start]));
  const base = indentOf(first[1]);
  const numbered = /\d/.test(first[2]);
  const items = [];
  let index = start;
  while (index < lines.length) {
    const match = LIST_ITEM.exec(normalizeLine(lines[index]));
    if (!match || /\d/.test(match[2]) !== numbered || RULE.test(lines[index]) || indentOf(match[1]) >= base + 2 || indentOf(match[1]) < base - 1) break;
    const inside = indentOf(match[1]) + 2;
    const item = { start: index, lines: [match[4]] };
    let columns = null;
    index += 1;
    while (index < lines.length) {
      const line = normalizeLine(lines[index]);
      if (!line.trim()) {
        let next = index + 1;
        while (next < lines.length && !normalizeLine(lines[next]).trim()) next += 1;
        const after = next < lines.length ? normalizeLine(lines[next]) : '';
        const again = LIST_ITEM.exec(after);
        const continues = after && (indentOf(after) >= inside || (again && /\d/.test(again[2]) === numbered && !RULE.test(after) && indentOf(after) >= base - 1));
        if (!continues) break;
        while (index < next) { item.lines.push(''); index += 1; }
        if (indentOf(after) < inside) break;
        continue;
      }
      if (indentOf(line) >= inside) {
        columns ??= Math.min(indentOf(line), indentOf(match[1]) + match[2].length + Math.min(match[3].length || 1, 4));
        item.lines.push(dedent(line, Math.min(columns, indentOf(line))));
      } else if (lines[index - 1].trim() && !startsBlock(line) && !LIST_ITEM.test(line)) item.lines.push(line.trimStart());
      else break;
      index += 1;
    }
    items.push(item);
  }
  return { numbered, number: parseInt(first[2], 10), items, end: Math.max(index, start + 1) };
}

function ListItem({ item, offset, context }) {
  const at = offset + item.start;
  const task = /^\[([ xX])\][ \t]+/.exec(item.lines[0]);
  const lines = task ? [item.lines[0].slice(task[0].length), ...item.lines.slice(1)] : item.lines;
  // The text beside the marker; blocks such as nested lists follow it.
  let end = 0;
  if (!startsBlock(lines[0]) || task) while (end < lines.length && lines[end].trim() && (end === 0 || (!startsBlock(lines[end]) && !LIST_ITEM.test(lines[end])))) end += 1;
  const text = renderInlineMarkdown(lines.slice(0, end).join('\n'), `li_${at}`, context);
  const rest = lines.slice(end);
  const blocks = rest.some((line) => line.trim()) ? renderBlocks(rest, at + end, context) : null;
  if (!task) return <li data-line={at}>{text}{blocks}</li>;
  const checked = task[1] !== ' ';
  return (
    <li data-line={at} className={`md-task-item ${checked ? 'checked' : ''}`}>
      <label>
        <input type="checkbox" checked={checked} onChange={() => context.onToggleTaskLine?.(at, !checked)} />
        <span>{text}</span>
      </label>
      {blocks}
    </li>
  );
}

// <details> holds Markdown up to its closing tag, also across blank lines.
function readDetails(lines, start) {
  let depth = 0;
  let end = start;
  for (; end < lines.length; end += 1) {
    depth += (lines[end].match(/<details[\s>]/gi) || []).length - (lines[end].match(/<\/details\s*>/gi) || []).length;
    if (depth <= 0) break;
  }
  if (depth > 0) return null;
  const blank = (text) => text.replace(/[^\n]/g, '');
  let summary = '';
  const source = lines.slice(start, end + 1).join('\n');
  const open = /^\s*<details\b[^>]*>/i.exec(source);
  if (!open) return null;
  const inner = source.slice(open[0].length).replace(/<\/details\s*>([^<]*)$/i, '$1')
    .replace(/^(\s*)<summary\b[^>]*>([^]*?)<\/summary\s*>/i, (whole, space, text) => { summary = text; return space + blank(whole.slice(space.length)); });
  return { summary, isOpen: /\sopen\b/i.test(open[0]), lines: (blank(open[0]) + inner).split('\n'), end: end + 1 };
}

/**
 * The blocks of a run of lines: headings, code (fenced or indented), math and
 * diagrams, GFM, ASCII and TSV tables, blockquotes and callouts and lists
 * (which hold blocks of their own), HTML, horizontal rules, and paragraphs.
 * offset is the index of lines[0] in the whole text, so tasks toggle, headings
 * scroll and views keep their place by the line in it (data-line).
 */
function renderBlocks(lines, offset, context) {
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = normalizeLine(lines[i]);
    const trimmed = line.trim();
    const at = offset + i;

    // Skip empty lines and Obsidian's block ids, which are anchors, not text
    if (!trimmed || isBlockIdLine(line)) {
      i++;
      continue;
    }

    // 1. Fenced code block, ``` or ~~~, and diagrams
    const fence = openFence(line);
    if (fence) {
      const indent = indentOf(line);
      const codeLines = [];
      i++;
      while (i < lines.length && !closesFence(normalizeLine(lines[i]), fence)) {
        codeLines.push(dedent(lines[i], Math.min(indent, indentOf(lines[i]))));
        i++;
      }
      if (i < lines.length) i++; // skip the closing fence
      const code = codeLines.join('\n');
      blocks.push(<div key={`code_${at}`} data-line={at}>
        {isDiagram(fence.info) ? <Diagram source={code} /> : <CodeBlock code={code} info={fence.info} />}
      </div>);
      continue;
    }

    // Math between $$ lines
    if (MATH_BLOCK_OPEN.test(line)) {
      const math = [trimmed.slice(2)];
      i++;
      while (!closesMathBlock(math[math.length - 1]) && i < lines.length) math.push(normalizeLine(lines[i++]));
      blocks.push(<div key={`math_${at}`} data-line={at} className="md-math-wrapper">
        <MathView tex={math.join('\n').replace(/\$\$\s*$/, '').trim()} display />
      </div>);
      continue;
    }

    // 2. Markdown Table (GFM Pipe Table, ASCII Grid Table, Pipe-Only Table, or TSV Table)
    const tableInfo = detectTableKind(lines, i);
    if (tableInfo) {
      const key = offset + i;
      let headers = [];
      let alignments = [];
      const rows = [];
      const delimiter = tableInfo.kind === 'tsv' ? '\t' : '|';

      if (tableInfo.kind === 'gfm') {
        headers = parseTableCells(lines[i], '|');
        alignments = parseColumnAlignments(lines[tableInfo.sepIdx]);
        i = tableInfo.sepIdx + 1;
      } else if (tableInfo.kind === 'ascii') {
        i = tableInfo.headerIdx;
        headers = parseTableCells(lines[i], '|');
        i++;
      } else if (tableInfo.kind === 'pipe_rows') {
        headers = parseTableCells(lines[i], '|');
        i = tableInfo.secondIdx;
      } else if (tableInfo.kind === 'tsv') {
        headers = parseTableCells(lines[i], '\t');
        i++;
      }

      while (i < lines.length) {
        const rawLine = lines[i];
        const rowTrim = normalizeLine(rawLine).trim();

        // If blank line, peek ahead to see if the table continues on the next line
        if (!rowTrim) {
          const peekIdx = findNextNonEmptyLineIndex(lines, i + 1);
          if (
            peekIdx !== -1 &&
            peekIdx - i <= 2 &&
            (isPipeTableRow(lines[peekIdx]) || isAsciiGridBorderRow(lines[peekIdx]))
          ) {
            i = peekIdx;
            continue;
          }
          break;
        }

        if (isAsciiGridBorderRow(rowTrim) || isGfmSeparatorRow(rowTrim)) {
          i++;
          continue;
        }

        if (delimiter === '\t') {
          if (!isTabTableRow(rawLine)) break;
          rows.push(parseTableCells(rawLine, '\t'));
          i++;
        } else {
          if (!rowTrim.includes('|') || openFence(rowTrim)) break;
          rows.push(parseTableCells(rowTrim, '|'));
          i++;
        }
      }

      const colCount = Math.max(
        headers.length,
        ...rows.map((r) => r.length)
      );

      blocks.push(
        <div key={`tbl_${key}`} className="md-table-wrapper" data-line={key}>
          <table className="md-table">
            <thead>
              <tr>
                {Array.from({ length: colCount }).map((_, cIdx) => (
                  <th
                    key={`th_${cIdx}`}
                    style={{ textAlign: alignments[cIdx] || 'left' }}
                  >
                    {renderInlineMarkdown(
                      headers[cIdx] ?? '',
                      `th_${key}_${cIdx}`,
                      context
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={`tr_${rIdx}`}>
                  {Array.from({ length: colCount }).map((_, cIdx) => (
                    <td
                      key={`td_${rIdx}_${cIdx}`}
                      style={{ textAlign: alignments[cIdx] || 'left' }}
                    >
                      {renderInlineMarkdown(
                        row[cIdx] ?? '',
                        `td_${key}_${rIdx}_${cIdx}`,
                        context
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // 3. Indented code
    if (indentOf(line) >= 4) {
      const codeLines = [];
      while (i < lines.length && (!lines[i].trim() || indentOf(lines[i]) >= 4)) codeLines.push(dedent(lines[i++], 4));
      while (!codeLines[codeLines.length - 1].trim()) { codeLines.pop(); i--; }
      blocks.push(<div key={`code_${at}`} data-line={at}><CodeBlock code={codeLines.join('\n')} info="" /></div>);
      continue;
    }

    // 4. Horizontal Rule
    if (RULE.test(line)) {
      blocks.push(<hr key={`hr_${at}`} className="md-hr" data-line={at} />);
      i++;
      continue;
    }

    // 5. Headings (# to ######)
    const headingMatch = HEADING.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const Tag = `h${level}`;
      if (headingMatch[2]) blocks.push(
        <Tag key={`h_${at}`} className={`md-heading md-h${level}`} data-line={at}>
          {renderInlineMarkdown(headingMatch[2], `h_${at}`, context)}
        </Tag>
      );
      i++;
      continue;
    }

    // 6. Blockquote (> ...) or callout (> [!type] Title), each holding blocks of its own
    if (trimmed.startsWith('>')) {
      const quoted = [];
      while (i < lines.length) {
        const next = normalizeLine(lines[i]);
        if (next.trim().startsWith('>')) quoted.push(next.replace(/^\s*>\s?/, ''));
        else if (continuesQuote(quoted, next)) quoted.push(next);
        else break;
        i++;
      }
      const callout = parseCallout(quoted[0].trimStart());
      blocks.push(<div key={`q_${at}`} data-line={at}>{callout ? (
        <Callout callout={callout} lines={quoted.slice(1)} offset={at + 1} context={context} />
      ) : (
        <blockquote className="md-blockquote">{renderBlocks(quoted, at, context)}</blockquote>
      )}</div>);
      continue;
    }

    // 7. Bullet, numbered and task lists
    if (LIST_ITEM.test(line)) {
      const list = readList(lines, i);
      const items = list.items.map((item) => <ListItem key={`li_${offset + item.start}`} item={item} offset={offset} context={context} />);
      blocks.push(list.numbered
        ? <ol key={`ol_${at}`} className="md-list md-ol" start={list.number === 1 ? undefined : list.number}>{items}</ol>
        : <ul key={`ul_${at}`} className="md-list md-ul">{items}</ul>);
      i = list.end;
      continue;
    }

    // 8. HTML: foldable <details> holding Markdown, comments, and the rest up to a blank line
    if (HTML_BLOCK.test(line)) {
      const details = /^\s*<details\b/i.test(line) && readDetails(lines, i);
      if (details) {
        blocks.push(<details key={`html_${at}`} className="md-details" open={details.isOpen || undefined} data-line={at}>
          <summary>{details.summary ? renderInlineMarkdown(details.summary.trim(), `summary_${at}`, context) : 'Details'}</summary>
          <div className="md-details-content">{renderBlocks(details.lines, at, context)}</div>
        </details>);
        i = details.end;
        continue;
      }
      const html = [];
      const isComment = trimmed.startsWith('<!--');
      while (i < lines.length && (isComment || lines[i].trim())) {
        html.push(lines[i++]);
        if (isComment && html[html.length - 1].includes('-->')) break;
      }
      blocks.push(<div key={`html_${at}`} data-line={at}><HtmlBlock html={html.join('\n')} renderImage={imageOf(context)} /></div>);
      continue;
    }

    // 9. Paragraph, or the heading an underline of = or - makes of it
    const paragraph = [line.trim()];
    i++;
    let level = 0;
    while (i < lines.length) {
      const next = normalizeLine(lines[i]);
      const underline = UNDERLINE.exec(next);
      if (underline) { level = underline[1][0] === '=' ? 1 : 2; i++; break; }
      if (!next.trim() || isBlockIdLine(next) || startsBlock(next) || detectTableKind(lines, i)) break;
      paragraph.push(next);
      i++;
    }
    const content = renderInlineMarkdown(paragraph.join('\n'), `p_${at}`, context);
    const Tag = level ? `h${level}` : 'p';
    blocks.push(<Tag key={`p_${at}`} className={level ? `md-heading md-h${level}` : 'md-paragraph'} data-line={at}>{content}</Tag>);
  }

  return blocks;
}

/**
 * Full block-level Markdown Renderer component, with Obsidian's additions:
 * front matter shown as properties, callouts, [[wikilinks]], ![[embeds]],
 * #tags and ==highlights==; %% comments %% and ^block-ids are not shown. Code is
 * coloured, and $math$, Mermaid diagrams, [^footnotes] and safe HTML are drawn.
 * links (optional) resolves and opens wikilinks and finds tags, see
 * renderInlineMarkdown. A long note takes long to render, so pass callbacks and
 * links that keep their identity: then it renders only when it changed.
 */
export const MarkdownRenderer = memo(function MarkdownRenderer({ content, onToggleTaskLine, links, mapId = null, enlargeImages = false }) {
  if (!content || !String(content).trim()) {
    return (
      <div className="md-empty-placeholder">
        Nothing written yet. Double-click here, or switch to <strong>Live preview</strong> or <strong>Source</strong>, to write.
      </div>
    );
  }

  const written = stripComments(String(content).replace(/\r\n?/g, '\n').split('\n'));
  const end = frontMatterEnd(written);
  const { lines, references, footnotes } = readDefinitions(written);
  const context = { onToggleTaskLine, links, mapId, references, footnotes, enlargeImages };
  const blocks = end > 0 ? [<Properties key="properties" lines={written.slice(1, end)} context={context} />] : [];
  blocks.push(...renderBlocks(lines.slice(end + 1), end + 1, context));

  return <div className="md-rendered-content">{blocks}<Footnotes context={context} /></div>;
});
