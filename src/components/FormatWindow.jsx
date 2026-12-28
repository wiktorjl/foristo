import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { isMobileLayout } from '../utils/responsiveLayout.mjs';
import FormatPanel from './FormatPanel';

// The formatting panel beside the map, or below it on a phone. The map stays in
// use while it is open, and other ideas can be selected.
export default function FormatWindow({ nodes, allNodes, edges, formatting, containerRef, setCamera, onUndo, onRedo, onClose }) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    ref.current.focus({ preventScroll: true });
    // Opening must not hide the idea being formatted.
    const card = containerRef.current?.querySelector('.mindmap-node.selected')?.getBoundingClientRect();
    if (!card) return;
    const map = containerRef.current.getBoundingClientRect();
    const panel = ref.current.getBoundingClientRect();
    if (card.left >= panel.right || card.right <= panel.left || card.top >= panel.bottom || card.bottom <= panel.top) return;
    const dx = isMobileLayout() ? 0 : panel.right + 32 - card.left;
    const dy = isMobileLayout() ? (map.top + panel.top) / 2 - (card.top + card.bottom) / 2 : 0;
    setCamera((camera) => ({ ...camera, x: camera.x + dx, y: camera.y + dy }));
  }, [containerRef, setCamera]);

  return <section ref={ref} className="format-window" role="dialog" aria-label="Format" tabIndex={-1} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    // Fields undo their own typing; elsewhere these undo the last change.
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.target.closest('input, select')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (event.shiftKey || key === 'y') onRedo(); else onUndo();
  }}>
    <header>
      <h2>Format</h2>
      <button type="button" className="format-close" aria-label="Close formatting" title="Close (Esc)" onClick={onClose}><X size={16} aria-hidden="true" /></button>
    </header>
    <div className="format-window-body">
      {nodes.length ? <FormatPanel nodes={nodes} allNodes={allNodes} edges={edges} formatting={formatting} />
        : <p className="format-note">Select an idea on the map to format it.</p>}
    </div>
  </section>;
}
