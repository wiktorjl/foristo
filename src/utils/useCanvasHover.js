import { useCallback, useEffect, useRef, useState } from 'react';

// Which idea shows its quick-action toolbar, and which connection shows its
// grip. The toolbar appears on the idea under the pointer, stays 2.2 s after
// the pointer leaves, then fades out over 0.45 s; keyboard use shows it on the
// selected idea instead. A connection's grip hides 140 ms after the pointer
// leaves, so it stays reachable across the seam between path and grip. All of
// it resets when another project opens.
export default function useCanvasHover(mapId, selectedNodeId) {
  const [haloNodeId, setHaloNodeId] = useState(null);
  const [haloFadingOut, setHaloFadingOut] = useState(false);
  const [keyboardActionsVisible, setKeyboardActionsVisible] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState(null);
  const haloNodeIdRef = useRef(null);
  const haloLingerTimerRef = useRef(null);
  const haloUnmountTimerRef = useRef(null);
  const edgeHoverTimerRef = useRef(null);

  const clearHaloTimers = useCallback(() => {
    if (haloLingerTimerRef.current) {
      clearTimeout(haloLingerTimerRef.current);
      haloLingerTimerRef.current = null;
    }
    if (haloUnmountTimerRef.current) {
      clearTimeout(haloUnmountTimerRef.current);
      haloUnmountTimerRef.current = null;
    }
  }, []);

  const clearEdgeHoverTimer = useCallback(() => {
    if (!edgeHoverTimerRef.current) return;
    clearTimeout(edgeHoverTimerRef.current);
    edgeHoverTimerRef.current = null;
  }, []);

  const handleEdgeHoverEnter = useCallback((edgeId) => {
    clearEdgeHoverTimer();
    setHoveredEdgeId(edgeId);
  }, [clearEdgeHoverTimer]);

  const handleEdgeHoverLeave = useCallback((edgeId) => {
    clearEdgeHoverTimer();
    edgeHoverTimerRef.current = setTimeout(() => {
      edgeHoverTimerRef.current = null;
      setHoveredEdgeId((current) => current === edgeId ? null : current);
    }, 140);
  }, [clearEdgeHoverTimer]);

  useEffect(() => clearEdgeHoverTimer, [clearEdgeHoverTimer]);

  const handleNodeHoverEnter = useCallback((nodeId) => {
    setKeyboardActionsVisible(false);
    clearHaloTimers();
    haloNodeIdRef.current = nodeId;
    setHaloNodeId(nodeId);
    setHaloFadingOut(false);
  }, [clearHaloTimers]);

  const handleNodeHoverLeave = useCallback((nodeId) => {
    // A replaced toolbar can emit a late leave event as it unmounts.
    if (haloNodeIdRef.current !== nodeId) return;
    clearHaloTimers();
    haloLingerTimerRef.current = setTimeout(() => {
      if (haloNodeIdRef.current !== nodeId) return;
      setHaloFadingOut(true);
      haloUnmountTimerRef.current = setTimeout(() => {
        if (haloNodeIdRef.current !== nodeId) return;
        haloNodeIdRef.current = null;
        setHaloNodeId(null);
        setHaloFadingOut(false);
      }, 450);
    }, 2200);
  }, [clearHaloTimers]);

  useEffect(() => clearHaloTimers, [clearHaloTimers]);

  useEffect(() => {
    clearHaloTimers();
    haloNodeIdRef.current = null;
    setHaloNodeId(null);
    setHaloFadingOut(false);
    setKeyboardActionsVisible(false);
    clearEdgeHoverTimer();
    setHoveredEdgeId(null);
  }, [mapId, clearHaloTimers, clearEdgeHoverTimer]);

  return {
    // Pointer and keyboard actions share one toolbar target.
    quickActionNodeId: keyboardActionsVisible ? selectedNodeId : haloNodeId,
    haloFadingOut: !keyboardActionsVisible && haloFadingOut,
    setKeyboardActionsVisible,
    hoveredEdgeId,
    handleNodeHoverEnter,
    handleNodeHoverLeave,
    handleEdgeHoverEnter,
    handleEdgeHoverLeave
  };
}
