import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import TourStopMap from './TourStopMap';
import useDialogFocus from '../utils/useDialogFocus';
import { isComposing } from '../utils/composition.mjs';
import './TourPresentation.css';

// Also what a presentation remote sends.
const NEXT = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
const PREVIOUS = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];

// A tour as an audience sees it: one stop at a time over the whole screen. It
// is never given the speaker notes' text to show, and ending it returns to the
// map and not to the tour's editor, where the notes are.
export default function TourPresentation({ stops: allStops, nodes, edges, onClose }) {
  const screenRef = useRef(null);
  const [position, setPosition] = useState(0);
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  // An audience has no use for a stop whose idea was deleted.
  const stops = useMemo(() => allStops.filter((stop) => byId.has(stop.node_id)), [allStops, byId]);
  const index = Math.min(position, stops.length - 1);
  const stop = stops[index];
  const go = (next) => setPosition(Math.max(0, Math.min(stops.length - 1, next)));
  useDialogFocus(true, screenRef, onClose, screenRef);

  // Leaving full screen, which Escape does without telling the page, ends it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    let wasFull = Boolean(document.fullscreenElement);
    const changed = () => {
      if (wasFull && !document.fullscreenElement) closeRef.current();
      wasFull = Boolean(document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  const label = stop && byId.get(stop.node_id).label;
  return <section ref={screenRef} className="tour-presentation" role="dialog" aria-modal="true" aria-label="Presentation" tabIndex={-1}
    onKeyDown={(event) => {
      if (isComposing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      // Space and Enter press the button that has the focus.
      if ([' ', 'Enter'].includes(event.key) && event.target.closest('button')) return;
      if (NEXT.includes(event.key)) go(index + 1);
      else if (PREVIOUS.includes(event.key)) go(index - 1);
      else if (event.key === 'Home') go(0);
      else if (event.key === 'End') go(stops.length - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {stop ? <>
      <h2 aria-live="polite">{stop.title || label}</h2>
      <TourStopMap key={stop.id} stop={stop} nodes={nodes} edges={edges} />
    </> : <p className="tour-presentation-empty">This tour has nothing to show yet.</p>}
    <nav aria-label="Presentation">
      <button type="button" aria-label="End presentation" title="End presentation (Esc)" onClick={onClose}><X size={18} aria-hidden="true" /></button>
      <span className="tour-presentation-count">{stops.length ? `${index + 1} / ${stops.length}` : ''}</span>
      <button type="button" aria-label="Previous stop" title="Previous stop (←)" disabled={index <= 0} onClick={() => go(index - 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
      <button type="button" aria-label="Next stop" title="Next stop (→)" disabled={index >= stops.length - 1} onClick={() => go(index + 1)}><ChevronRight size={20} aria-hidden="true" /></button>
    </nav>
  </section>;
}
