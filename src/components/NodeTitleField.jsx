import { useLayoutEffect, useRef, useState } from 'react';
import { isComposing } from '../utils/composition.mjs';

// The idea's title, edited in place. It wraps and shows at most three lines
// unless expanded. Enter finishes editing; Escape restores the title it had
// when editing began.
export default function NodeTitleField({ node, onUpdateNode, onFlushNode, isMobile, isMaximized }) {
  const titleRef = useRef(null);
  const titleOriginal = useRef(null);
  const previousNodeRef = useRef(node.id);
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [titleCanExpand, setTitleCanExpand] = useState(false);

  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) return;
    let disposed = false;
    const fit = () => {
      if (disposed) return;
      const style = getComputedStyle(title);
      const line = parseFloat(style.lineHeight);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const compactHeight = Math.ceil(line * 3 + padding);
      const expandedHeight = Math.max(compactHeight, Math.min(line * 10 + padding,
        (window.visualViewport?.height || innerHeight) * .35));
      title.style.height = 'auto';
      const fullHeight = title.scrollHeight;
      title.style.height = `${Math.min(fullHeight, titleExpanded ? expandedHeight : compactHeight)}px`;
      setTitleCanExpand(fullHeight > compactHeight + 1);
    };
    fit();
    let lastWidth = title.clientWidth;
    const observer = new ResizeObserver(() => {
      if (title.clientWidth === lastWidth) return;
      lastWidth = title.clientWidth;
      fit();
    });
    observer.observe(title);
    document.fonts?.ready.then(fit);
    document.fonts?.addEventListener('loadingdone', fit);
    window.visualViewport?.addEventListener('resize', fit);
    return () => {
      disposed = true; observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', fit);
      window.visualViewport?.removeEventListener('resize', fit);
    };
  }, [node.label, titleExpanded, isMobile, isMaximized]);

  // Another idea's title starts compact, with nothing to restore.
  useLayoutEffect(() => {
    if (previousNodeRef.current === node.id) return;
    previousNodeRef.current = node.id;
    titleOriginal.current = null;
    setTitleExpanded(false);
  }, [node.id]);

  return <div className="detail-title-row">
    <label className="sr-only" htmlFor="detail-node-label">Node label</label>
    <textarea ref={titleRef} id="detail-node-label" data-escape-scope rows={1} className="detail-title-input" maxLength={512}
      value={node.label} onChange={(event) => onUpdateNode(node.id, { label: event.target.value.replace(/[\r\n]+/g, ' ') })}
      onFocus={() => { titleOriginal.current = node.label; }}
      onBlur={() => { titleOriginal.current = null; onFlushNode(node.id); }}
      onKeyDown={(event) => {
        if (isComposing(event) || !['Enter', 'Escape'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'Escape' && titleOriginal.current !== null) onUpdateNode(node.id, { label: titleOriginal.current });
        event.currentTarget.blur();
      }}
      placeholder="Untitled idea" aria-describedby="detail-title-help" />
    <span id="detail-title-help" className="sr-only">Enter to finish editing. Escape restores the original title.</span>
    {titleCanExpand && <button type="button" className="detail-title-expand" aria-expanded={titleExpanded}
      onClick={() => setTitleExpanded((value) => !value)}>{titleExpanded ? 'Show less title' : 'Show full title'}</button>}
  </div>;
}
