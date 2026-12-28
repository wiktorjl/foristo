import React, { useEffect, useRef, useState } from 'react';
import whenVisible from './whenVisible';
import { isSafeHref } from './safeUrl.mjs';

// The parts of a rendered note that need more than text: coloured code, math,
// diagrams and HTML. Their libraries load when a note first needs them; until
// then, and when something cannot be drawn, the source is shown.

export function CodeBlock({ code, info }) {
  const [colored, setColored] = useState(null);
  useEffect(() => {
    if (!info) return undefined;
    let cancelled = false;
    import('./codeHighlight').then(({ highlightPieces }) => highlightPieces(code, info))
      .then((pieces) => { if (!cancelled) setColored(pieces && { code, pieces }); })
      .catch(() => { /* The code stays readable without colours. */ });
    return () => { cancelled = true; };
  }, [code, info]);
  const language = /^[^\s{]*/.exec(info)[0];
  return (
    <div className="md-code-block">
      {language && <div className="md-code-lang">{language}</div>}
      <pre>
        <code>{colored?.code === code
          ? colored.pieces.map(([text, className], index) => (className ? <span key={index} className={className}>{text}</span> : text))
          : code}</code>
      </pre>
    </div>
  );
}

let mathRenderer = null;
export function MathView({ tex, display = false }) {
  const [, setLoaded] = useState(Boolean(mathRenderer));
  useEffect(() => {
    if (mathRenderer) return undefined;
    let cancelled = false;
    import('./mathRenderer').then(({ renderMath }) => {
      mathRenderer = renderMath;
      if (!cancelled) setLoaded(true);
    }).catch(() => { /* The source stays readable. */ });
    return () => { cancelled = true; };
  }, []);
  const className = display ? 'md-math md-math-block' : 'md-math';
  if (!mathRenderer) return <span className={`${className} md-math-source`}>{tex}</span>;
  return <span className={className} dangerouslySetInnerHTML={{ __html: mathRenderer(tex, display) }} />;
}

export const isDiagram = (info) => /^mermaid\b/i.test(info);

export function Diagram({ source }) {
  const ref = useRef(null);
  const [drawing, setDrawing] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const draw = () => import('./diagramRenderer').then(({ renderDiagram }) => renderDiagram(source))
      .then((svg) => { if (!cancelled) setDrawing({ source, svg }); })
      .catch((error) => { if (!cancelled) setDrawing({ source, error: String(error?.message || 'Unknown error').split('\n')[0] }); });
    // Cards show notes too: draw only what comes into view, again in the
    // colours of another theme.
    const stopWaiting = whenVisible(ref.current, draw);
    let theme = document.documentElement.dataset.theme;
    const observer = new MutationObserver(() => {
      if (document.documentElement.dataset.theme === theme) return;
      theme = document.documentElement.dataset.theme;
      draw();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { cancelled = true; stopWaiting(); observer.disconnect(); };
  }, [source]);
  const current = drawing?.source === source ? drawing : null;
  return (
    <div ref={ref} className="md-diagram">
      {current?.svg
        ? <div className="md-diagram-drawing" role="img" aria-label="Diagram" dangerouslySetInnerHTML={{ __html: current.svg }} />
        : <pre className="md-diagram-source"><code>{source}</code></pre>}
      {current?.error && <p className="md-diagram-error">This diagram could not be drawn: {current.error}</p>}
    </div>
  );
}

// HTML in notes is rebuilt from these elements and attributes only. Others
// keep their text, and what runs code or loads pages is left out whole.
export const INLINE_HTML = new Set(['a', 'abbr', 'b', 'cite', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'small', 'span',
  'strong', 'sub', 'sup', 'u']);
const BLOCK_HTML = new Set([...INLINE_HTML, 'blockquote', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'li', 'ol', 'p', 'pre', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const VOID_HTML = new Set(['br', 'hr', 'wbr']);
const DROPPED_HTML = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form', 'input',
  'button', 'select', 'textarea', 'audio', 'video', 'link', 'meta', 'title', 'head', 'base']);

// Handlers never run, as only listed attributes are kept; renaming them first
// keeps the browser from reporting them against the page's security policy.
const withoutHandlers = (html) => html.replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/([\s"'/])on(?=[a-z]+\s*=)/gi, '$1data-on'));
const parseHtml = (html) => new DOMParser().parseFromString(withoutHandlers(html), 'text/html').body;
const pixels = (value) => (/^\d{1,4}(?:px)?$/.test(value || '') ? parseInt(value, 10) : undefined);

function htmlProps(element, tag) {
  const props = {};
  if (element.title) props.title = element.title;
  const align = tag === 'center' ? 'center' : element.getAttribute('align');
  if (['left', 'center', 'right'].includes(align)) props.style = { textAlign: align };
  if (tag === 'td' || tag === 'th') {
    if (element.colSpan > 1) props.colSpan = element.colSpan;
    if (element.rowSpan > 1) props.rowSpan = element.rowSpan;
  }
  if (tag === 'details' && element.open) props.open = true;
  if (tag === 'ol' && element.hasAttribute('start')) props.start = element.start;
  const href = tag === 'a' ? element.getAttribute('href') : null;
  if (href && isSafeHref(href)) Object.assign(props, { href, target: '_blank', rel: 'noopener noreferrer', className: 'md-link' });
  return props;
}

function htmlNodes(parent, key, renderImage) {
  return [...parent.childNodes].map((child, index) => {
    const childKey = `${key}_${index}`;
    if (child.nodeType === Node.TEXT_NODE) return child.data;
    if (child.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = child.localName;
    if (DROPPED_HTML.has(tag)) return null;
    if (tag === 'img') return renderImage({ key: childKey, src: child.getAttribute('src') || '', alt: child.getAttribute('alt') || '',
      width: pixels(child.getAttribute('width')), height: pixels(child.getAttribute('height')) });
    if (VOID_HTML.has(tag)) return React.createElement(tag, { key: childKey, className: tag === 'hr' ? 'md-hr' : undefined });
    const children = htmlNodes(child, childKey, renderImage);
    if (!BLOCK_HTML.has(tag)) return <React.Fragment key={childKey}>{children}</React.Fragment>;
    // React warns about the line breaks between a table's rows and cells.
    const content = ['table', 'thead', 'tbody', 'tfoot', 'tr'].includes(tag) ? children.filter((item) => typeof item !== 'string' || item.trim()) : children;
    return React.createElement(tag === 'center' ? 'div' : tag, { key: childKey, ...htmlProps(child, tag) }, ...content);
  });
}

export const HtmlBlock = ({ html, renderImage }) => <div className="md-html">{htmlNodes(parseHtml(html), 'html', renderImage)}</div>;

// A single tag within a line: { name, closing, element props }, or null when
// notes do not render it.
export function readHtmlTag(source) {
  const match = /^<(\/?)([a-z][a-z0-9]*)\b/i.exec(source);
  const name = match?.[2].toLowerCase();
  if (!name) return null;
  if (match[1]) return INLINE_HTML.has(name) ? { name, closing: true } : null;
  if (name === 'img') return { name, image: true };
  if (VOID_HTML.has(name)) return { name, void: true };
  return INLINE_HTML.has(name) ? { name } : null;
}
export function htmlTagProps(source, name) {
  const element = parseHtml(source).querySelector(name);
  return element ? htmlProps(element, name) : {};
}
export const htmlImage = (source, renderImage) => htmlNodes(parseHtml(source), 'img', renderImage);

export function decodeEntity(source) {
  return parseHtml(source).textContent;
}
