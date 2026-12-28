import { useEffect, useRef } from 'react';
import { getNodeDimensions } from '../utils/edgeRouter';
import { nodeGeometry, resizeNode } from '../utils/nodeResize.mjs';

export default function NodeResizeHandle({ node, showThumbnails, onResizeNodeLive, onCommitNodeResize, onSelectNode }) {
  const gestureRef = useRef(null);

  const finish = (commit, element) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    const before = nodeGeometry(gesture.node);
    if (commit && gesture.patch && Object.keys(before).some((key) => before[key] !== gesture.patch[key])) {
      onCommitNodeResize(gesture.node, gesture.patch);
    } else {
      onResizeNodeLive(gesture.node, before, false);
    }
    if (gesture.pointerId !== undefined && element?.hasPointerCapture(gesture.pointerId)) {
      element.releasePointerCapture(gesture.pointerId);
    }
  };

  useEffect(() => () => {
    const gesture = gestureRef.current;
    if (gesture) onResizeNodeLive(gesture.node, nodeGeometry(gesture.node), false);
  }, [onResizeNodeLive]);

  const preview = (dx, dy) => {
    const gesture = gestureRef.current;
    gesture.patch = resizeNode(gesture.node, dx, dy, gesture.showThumbnails);
    onResizeNodeLive(gesture.node, gesture.patch);
  };

  return <button
    type="button"
    className="node-resize-handle"
    aria-label={`Resize node: ${node.label}`}
    title="Drag to reveal notes. Arrow keys resize; Shift resizes faster; Escape cancels."
    onMouseDown={(event) => event.stopPropagation()}
    onTouchStart={(event) => event.stopPropagation()}
    onTouchMove={(event) => event.stopPropagation()}
    onTouchEnd={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onPointerDown={(event) => {
      event.stopPropagation();
      if (!event.isPrimary || event.button !== 0 || gestureRef.current) return;
      event.preventDefault();
      const card = event.currentTarget.closest('[data-node-id]');
      const zoom = card.getBoundingClientRect().width / getNodeDimensions(node, showThumbnails).width;
      gestureRef.current = { node, showThumbnails, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, zoom };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.focus({ preventScroll: true });
      onSelectNode(node.id);
    }}
    onPointerMove={(event) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      event.stopPropagation();
      preview((event.clientX - gesture.startX) / gesture.zoom, (event.clientY - gesture.startY) / gesture.zoom);
    }}
    onPointerUp={(event) => {
      if (gestureRef.current?.pointerId !== event.pointerId) return;
      event.stopPropagation();
      finish(true, event.currentTarget);
    }}
    onPointerCancel={(event) => finish(false, event.currentTarget)}
    onLostPointerCapture={(event) => finish(false, event.currentTarget)}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); finish(false, event.currentTarget); return; }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      if (gestureRef.current?.pointerId !== undefined) return;
      if (!gestureRef.current) {
        gestureRef.current = { node, showThumbnails, dx: 0, dy: 0 };
        onSelectNode(node.id);
      }
      const gesture = gestureRef.current;
      const step = event.shiftKey ? 40 : 10;
      gesture.dx += event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
      gesture.dy += event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
      preview(gesture.dx, gesture.dy);
    }}
    onKeyUp={(event) => {
      if (!event.key.startsWith('Arrow')) return;
      event.stopPropagation();
      if (gestureRef.current?.pointerId === undefined) finish(true, event.currentTarget);
    }}
    onBlur={(event) => finish(gestureRef.current?.pointerId === undefined, event.currentTarget)}
  >
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 10 10 3M7 10l3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  </button>;
}
