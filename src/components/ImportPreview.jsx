import { useId, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { outlineTree, visibleRows } from '../utils/importers/previewTree.mjs';
import './ImportPreview.css';

const EXTRA_ROWS = 6;

// Only the rows in view are rendered, so a map of any size scrolls smoothly.
function OutlineTree({ ideas, label }) {
  const id = useId();
  const scrollRef = useRef(null);
  const rowHeight = window.matchMedia('(pointer: coarse)').matches ? 44 : 30;
  const [scrollTop, setScrollTop] = useState(0);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [active, setActive] = useState(0);
  const tree = useMemo(() => outlineTree(ideas), [ideas]);
  const rows = useMemo(() => visibleRows(ideas, tree, collapsed), [ideas, tree, collapsed]);
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - EXTRA_ROWS);
  const shown = rows.slice(first, first + Math.ceil(320 / rowHeight) + 2 * EXTRA_ROWS);

  const toggle = (index, fold = !collapsed.has(index)) => setCollapsed((current) => {
    const next = new Set(current);
    if (fold) next.add(index); else next.delete(index);
    return next;
  });
  const activate = (index) => {
    setActive(index);
    const top = rows.indexOf(index) * rowHeight;
    const list = scrollRef.current;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + rowHeight - list.clientHeight;
  };
  const onKeyDown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const position = rows.indexOf(active);
    const parent = tree.size[active] > 0;
    const page = Math.max(1, Math.floor(scrollRef.current.clientHeight / rowHeight) - 1);
    const move = { ArrowDown: position + 1, ArrowUp: position - 1, PageDown: position + page, PageUp: position - page, Home: 0, End: rows.length - 1 }[event.key];
    if (move !== undefined) activate(rows[Math.min(rows.length - 1, Math.max(0, move))]);
    else if (event.key === 'ArrowRight' && parent) { if (collapsed.has(active)) toggle(active, false); else activate(active + 1); }
    else if (event.key === 'ArrowLeft') { if (parent && !collapsed.has(active)) toggle(active, true); else if (tree.parent[active] >= 0) activate(tree.parent[active]); }
    else if ((event.key === 'Enter' || event.key === ' ') && parent) toggle(active);
    else if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
  };

  return <div ref={scrollRef} className="import-tree" role="tree" aria-label={label} tabIndex={0}
    aria-activedescendant={shown.includes(active) ? `${id}-${active}` : undefined}
    onKeyDown={onKeyDown} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
    <div role="presentation" style={{ height: rows.length * rowHeight }}>
      {shown.map((index, place) => <div key={index} id={`${id}-${index}`} role="treeitem" className="import-tree-row"
        aria-level={ideas[index].depth + 1} aria-setsize={tree.setSize[index]} aria-posinset={tree.position[index]}
        aria-expanded={tree.size[index] ? !collapsed.has(index) : undefined} aria-selected={index === active}
        style={{ top: (first + place) * rowHeight, height: rowHeight, paddingInlineStart: 6 + Math.min(ideas[index].depth, 12) * 16 }}
        onClick={() => { setActive(index); if (tree.size[index]) toggle(index); }}>
        {tree.size[index] ? <ChevronRight size={14} aria-hidden="true" className={collapsed.has(index) ? '' : 'open'} /> : <span className="import-tree-dot" aria-hidden="true" />}
        <span className="import-tree-label" title={ideas[index].label}>{ideas[index].label}</span>
      </div>)}
    </div>
  </div>;
}

function Notices({ title, notices }) {
  const id = useId();
  if (!notices.length) return null;
  return <section aria-labelledby={id} className="import-notices">
    <h3 id={id}>{title}</h3>
    <ul>{notices.map(({ kind, text, items }) => <li key={kind}>{text}{items.length ? <span className="import-notice-examples">{items.join(', ')}</span> : '.'}</li>)}</ul>
  </section>;
}

/** What a chosen file holds and how it will change, shown before it is imported. */
export default function ImportPreview({ title, ideas, notices = [], children }) {
  const omitted = notices.filter((notice) => notice.type === 'omitted');
  const changed = notices.filter((notice) => notice.type === 'changed');
  return <div className="import-preview">
    <div className="import-preview-heading">
      <strong className="import-preview-title">{title}</strong>
      <span>{ideas.length.toLocaleString('en-US')} {ideas.length === 1 ? 'idea' : 'ideas'}</span>
    </div>
    {children}
    <OutlineTree key={`${title}:${ideas.length}`} ideas={ideas} label={`Ideas in ${title}`} />
    <Notices title="Will be left out" notices={omitted} />
    <Notices title="Will be changed" notices={changed} />
  </div>;
}
