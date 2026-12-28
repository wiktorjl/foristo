import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  DEFAULT_LAYOUT_SIZE,
  RESIZE_STEP,
  RESIZE_STEP_LARGE,
  applyDetailPanelStyle,
  detailPanelBounds,
  drawerWidth,
  pointerResizeChange,
  resizedDetailPanel
} from '../utils/detailPanelSize.mjs';

// The grip covers the modal's lower right corner.
const MODAL_EDGES = ['n', 'ne', 'e', 's', 'sw', 'w', 'nw'];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const HINT = 'Drag to resize, or use the arrow keys (Shift for larger steps). Double-click to reset.';
const subscribeToResize = (onChange) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};

export default function DetailPanelResizer({ layout, panelRef, panelId, size, onResize }) {
  const gestureRef = useRef(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  // Keeps the separator's announced range current as the window changes.
  const viewportWidth = useSyncExternalStore(subscribeToResize, () => window.innerWidth);
  const viewport = () => ({ viewportWidth: window.innerWidth, viewportHeight: window.innerHeight });

  // Previews write CSS variables directly, so the workspace does not rerender
  // on every pointer move. Only a completed gesture reaches the saved size.
  const end = useCallback((commit) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    window.removeEventListener('keydown', gesture.cancelOnEscape, true);
    delete gesture.workspace.dataset.detailResizing;
    delete gesture.handle.dataset.active;
    if (gesture.handle.hasPointerCapture(gesture.pointerId)) gesture.handle.releasePointerCapture(gesture.pointerId);
    if (commit && gesture.next) onResizeRef.current(gesture.next);
    else applyDetailPanelStyle(gesture.shell, sizeRef.current);
  }, []);

  // Switching layouts or closing details abandons an unfinished drag.
  useEffect(() => () => end(false), [layout, end]);

  const dragHandlers = (edge) => ({
    onPointerDown: (event) => {
      if (!event.isPrimary || event.button !== 0 || gestureRef.current) return;
      const panel = panelRef.current;
      const workspace = panel?.closest('.turbo-workspace');
      const shell = panel?.closest('.turbo-app-shell');
      if (!workspace || !shell) return;
      // Keep focus and the caret in the notes while the panel resizes.
      event.preventDefault();
      const handle = event.currentTarget;
      const { width, height } = panel.getBoundingClientRect();
      const gesture = {
        edge, handle, workspace, shell, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
        start: { width, height }, bounds: detailPanelBounds(layout, viewport()),
        // Escape discards the preview but keeps the pointer captured until it
        // is released, so letting go over the backdrop is not a click on it.
        cancelOnEscape: (keyEvent) => {
          if (keyEvent.key !== 'Escape') return;
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          gesture.canceled = true;
          gesture.next = undefined;
          applyDetailPanelStyle(gesture.shell, sizeRef.current);
        }
      };
      gestureRef.current = gesture;
      handle.setPointerCapture(event.pointerId);
      handle.dataset.active = '';
      workspace.dataset.detailResizing = '';
      // Run before the dialog's Escape handling, which would restore the modal.
      window.addEventListener('keydown', gesture.cancelOnEscape, true);
    },
    onPointerMove: (event) => {
      const gesture = gestureRef.current;
      if (gesture?.pointerId !== event.pointerId || gesture.canceled) return;
      const change = pointerResizeChange(layout, gesture.edge, event.clientX - gesture.x, event.clientY - gesture.y);
      gesture.next = resizedDetailPanel(layout, gesture.start, change, gesture.bounds);
      applyDetailPanelStyle(gesture.shell, { ...sizeRef.current, ...gesture.next });
    },
    onPointerUp: (event) => {
      if (gestureRef.current?.pointerId === event.pointerId) end(true);
    },
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => end(false),
    onDoubleClick: () => onResize(DEFAULT_LAYOUT_SIZE[layout])
  });

  const resizeWithKeys = (event) => {
    const arrow = ARROWS[event.key];
    if (!arrow || event.altKey || event.metaKey || event.ctrlKey) return;
    const [x, y] = arrow;
    if (layout === 'drawer' && !x) return;
    event.preventDefault();
    event.stopPropagation();
    if (gestureRef.current) return;
    const step = event.shiftKey ? RESIZE_STEP_LARGE : RESIZE_STEP;
    // The drawer's handle is its left edge, so moving it left widens the drawer.
    const change = layout === 'drawer' ? { width: -x * step } : x ? { width: x * step } : { height: y * step };
    const { width, height } = panelRef.current.getBoundingClientRect();
    onResize(resizedDetailPanel(layout, { width, height }, change, detailPanelBounds(layout, viewport())));
  };

  if (layout === 'drawer') {
    const bounds = detailPanelBounds(layout, { viewportWidth }).width;
    return <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize detail view"
      aria-controls={panelId}
      aria-valuenow={drawerWidth(size, { viewportWidth })}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      tabIndex={0}
      title={HINT}
      className="detail-resize-edge edge-w"
      onKeyDown={resizeWithKeys}
      {...dragHandlers('w')}
    />;
  }

  return <>
    {MODAL_EDGES.map((edge) => <div key={edge} aria-hidden="true"
      className={`detail-resize-edge edge-${edge}`} {...dragHandlers(edge)} />)}
    <button type="button" className="detail-resize-grip" aria-label="Resize detail view" title={HINT}
      onKeyDown={resizeWithKeys} {...dragHandlers('se')}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 10 10 3M7 10l3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </button>
  </>;
}
