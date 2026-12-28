import { useState, useRef, useMemo, useEffect, useCallback, useSyncExternalStore } from 'react';
import { isHierarchy } from '../../shared/hierarchy.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { useImageUploads } from './NodeImages';
import MindMapScene from './MindMapScene';
import EdgeActionsPopover from './EdgeActionsPopover';
import { branchButtonScale, cameraShowing, clampZoom, zoomCameraAt } from '../utils/cameraStore.mjs';
import CrossLinkLabels from './CrossLinkLabels';
import IdeaGroups from './IdeaGroups';
import GroupPopover from './GroupPopover';
import useFontMetrics from '../utils/useFontMetrics';
import useKeyboardScope from '../utils/useKeyboardScope';
import useCanvasClipboard from '../utils/useCanvasClipboard';
import useCanvasHover from '../utils/useCanvasHover';
import useCanvasScene from '../utils/useCanvasScene';
import useCanvasGroups from '../utils/useCanvasGroups';
import { isComposing } from '../utils/composition.mjs';
import { branchesOf, ideasInRect, toggleIdea } from '../utils/ideaSelection.mjs';
import { getNodeDimensions } from '../utils/edgeRouter';
import { MODIFIER_KEY } from '../utils/useIdeaActions';

// A finger never lands perfectly still: a tap may drift this far, in pixels,
// before it moves an idea. It matches the browsers' own tap tolerance.
const TOUCH_SLOP = 10;
const DOUBLE_TAP_MS = 350;

// Ctrl or ⌘ adds to the selection. On a Mac, Ctrl+click is a right click.
const TOUCH = window.matchMedia('(pointer: coarse)').matches;
const addsToSelection = (event) => (MODIFIER_KEY === '⌘' ? event.metaKey : event.ctrlKey);

// The distance between two touches, and their midpoint relative to origin.
function touchPair(touches, origin) {
  const first = touches[0];
  const second = touches[1];
  return {
    distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
    x: (first.clientX + second.clientX) * 0.5 - origin.left,
    y: (first.clientY + second.clientY) * 0.5 - origin.top
  };
}

export default function MindMapCanvas({
  nodes,
  edges,
  visibleNodes,
  visibleEdges,
  showThumbnails = true,
  mapId,
  collapsedBranches,
  descendantCounts,
  onToggleBranch,
  rootNodeId,
  lastEditedNodeId,
  selectedNodeId,
  selectedNodeIds,
  editingNodeId,
  detailNodeId,
  starredOnlyFilter,
  saveStatus,
  workspaceError,
  routingStyle,
  cameraStore,
  setCamera,
  containerRef,
  onSelectNode,
  onSelectNodes,
  selectMode,
  onStartInlineEdit,
  onCommitInlineEdit,
  onCancelInlineEdit,
  onOpenDetailView,
  onOpenAttachments,
  onToggleStar,
  onAddChildNode,
  onAddSiblingNode,
  onCommitMovedNodes,
  onResizeNodeLive,
  onCommitNodeResize,
  onCreateOrReparentEdge,
  onReconnectBranch,
  onReconnectBranches,
  onFindTarget,
  onDeleteEdge,
  onEditEdgeLabel,
  pulsingNodeId,
  startLinkRef,
  clipboard,
  onOpenMenu,
  ideaGroups,
  onUndo,
  onRedo
}) {
  const camera = useSyncExternalStore(cameraStore.subscribe, cameraStore.getSnapshot);
  // Far out, only every fourth dot of the grid: closer ones would turn it gray.
  const gridScale = camera.zoom < 0.3 ? camera.zoom * 4 : camera.zoom;
  const uploads = useImageUploads();
  useCanvasClipboard(containerRef, { ...clipboard, onFiles: (files) => {
    if (!selectedNodeId) return false;
    uploads.enqueue(mapId, selectedNodeId, files);
    onOpenDetailView(selectedNodeId);
    return true;
  } });
  // A memoized scene reads fresh interaction state through stable event
  // callbacks, so camera changes do not rebuild every card and SVG path.
  const sceneActionRef = useRef(null);
  const sceneActions = useMemo(() => Object.fromEntries(
    ['onSelectEdge', 'startEdgeReparent', 'handleNodeHoverEnter', 'handleNodeHoverLeave', 'handleEdgeHoverEnter', 'handleEdgeHoverLeave', 'startNodeDrag', 'onNodeDoubleClick',
      'onOpenDetailView', 'onToggleBranch', 'onToggleStar', 'onCommitInlineEdit',
      'focusCanvasViewport', 'onAddChildNode', 'onSelectNode', 'onOpenAttachments', 'startConnectDrag',
      'onAddSiblingNode', 'onStartInlineEdit', 'onResizeNodeLive', 'onCommitNodeResize', 'onOpenMenu'].map((name) => [name, (...args) => sceneActionRef.current[name]?.(...args)])
  ), []);
  const fontRevision = useFontMetrics();
  // Drag and resize previews stay inside the canvas until the gesture ends. A
  // frame then re-renders only the moved cards and their connections instead of
  // publishing every intermediate position through the workspace graph.
  const [liveGeometry, setLiveGeometry] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const suppressedEdgeClickRef = useRef(null);
  const lastTapRef = useRef(null);
  const hover = useCanvasHover(mapId, selectedNodeId);
  const { setKeyboardActionsVisible } = hover;
  const [connectingFrom, setConnectingFrom] = useState(null); // { nodeId, kind, startX, startY, curX, curY }
  // The rectangle Shift+drag draws: { x, y } in the map and { clientX, clientY }.
  const [marquee, setMarquee] = useState(null);
  useKeyboardScope(Boolean(connectingFrom || marquee), containerRef, 'interaction');
  const [focusedCardId, setFocusedCardId] = useState(null);
  const nodeMap = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const parentedNodeIds = useMemo(() => new Set(edges.filter(isHierarchy).map((edge) => edge.target_node_id)), [edges]);
  // Ideas the branches being reparented cannot go under: their own, and a parent all of them have.
  const blockedParents = useCallback((nodeIds) => {
    const targets = new Set(branchesOf(edges, nodeIds));
    const moving = new Set(nodeIds);
    const parents = edges.filter((edge) => isHierarchy(edge) && moving.has(edge.target_node_id)).map((edge) => edge.source_node_id);
    if (parents.length === nodeIds.length && new Set(parents).size === 1) targets.add(parents[0]);
    return targets;
  }, [edges]);
  const unavailableTargets = useMemo(() => connectingFrom?.kind === 'hierarchy' ? blockedParents(connectingFrom.nodeIds)
    : new Set([connectingFrom?.nodeId]), [blockedParents, connectingFrom?.nodeId, connectingFrom?.nodeIds, connectingFrom?.kind]);
  // Reparenting one of several selected ideas takes the others along.
  const branchesWith = (nodeId) => {
    const ids = selectedNodeIds.includes(nodeId) ? topmostIdeas(edges, selectedNodeIds.filter((id) => id !== rootNodeId)) : [];
    return ids.length > 1 ? ids : [nodeId];
  };

  useEffect(() => {
    if (!connectingFrom?.keyboard) return;
    const target = nodes.find((node) => node.id === selectedNodeId);
    if (target) setConnectingFrom((current) => current?.keyboard ? { ...current, curX: target.x, curY: target.y, targetId: target.id } : current);
  }, [selectedNodeId, nodes, connectingFrom?.keyboard]);

  const inlineInputRef = useRef(null);

  const focusCanvasViewport = useCallback(() => {
    if (
      typeof document !== 'undefined' &&
      document.activeElement &&
      document.activeElement !== document.body &&
      document.activeElement !== containerRef.current &&
      document.activeElement !== inlineInputRef.current
    ) {
      document.activeElement.blur();
    }
    containerRef.current?.focus({ preventScroll: true });
  }, [containerRef]);
  const interactionRef = useRef({
    type: null, // 'pan' | 'dragNode' | 'pinch' | 'connect' | 'edgeReparent' | 'marquee'
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    dragNodeId: null,
    hasMoved: false,
    pinchStartDist: 1,
    pinchStartZoom: 1,
    pinchWorldX: 0,
    pinchWorldY: 0
  });

  // Another project starts with no gesture in progress.
  useEffect(() => {
    setConnectingFrom(null);
    setMarquee(null);
    setLiveGeometry(null);
    interactionRef.current.type = null;
  }, [mapId]);

  const completeConnection = useCallback((targetId, connection = connectingFrom) => {
    if (!connection || !nodeMap.has(targetId) || targetId === connection.nodeId) return;
    if (connection.kind === 'hierarchy') {
      if (blockedParents(connection.nodeIds).has(targetId)) return;
      if (connection.nodeIds.length > 1) onReconnectBranches(connection.nodeIds, targetId);
      else onReconnectBranch(connection.nodeId, targetId);
    } else onCreateOrReparentEdge(connection.nodeId, targetId);
    setConnectingFrom(null);
    interactionRef.current.type = null;
    focusCanvasViewport();
  }, [connectingFrom, blockedParents, nodeMap, onReconnectBranch, onReconnectBranches, onCreateOrReparentEdge, focusCanvasViewport]);

  const finishEdgeReparent = useCallback((clientX, clientY, cancelled = false) => {
    const state = interactionRef.current;
    if (state.type !== 'edgeReparent') return;
    if (state.hasMoved) {
      // A drag may also generate a click on its original path when released.
      suppressedEdgeClickRef.current = { id: state.connection.edgeId, until: performance.now() + 300 };
      if (!cancelled) {
        const targetId = document.elementFromPoint(clientX, clientY)?.closest('[data-node-id]')?.dataset.nodeId;
        completeConnection(targetId, state.connection);
      }
    }
    setConnectingFrom(null);
    interactionRef.current.type = null;
  }, [completeConnection]);

  const draggedNodeId = interactionRef.current.type === 'dragNode' ? interactionRef.current.dragNodeId : null;
  // Cards that must stay mounted while culling: they hold focus, an editor or a gesture.
  const pinnedIds = useMemo(() => new Set([selectedNodeId, editingNodeId, detailNodeId, focusedCardId, connectingFrom?.nodeId, draggedNodeId]),
    [selectedNodeId, editingNodeId, detailNodeId, focusedCardId, connectingFrom?.nodeId, draggedNodeId]);
  const { routed, renderedNodes, edgePaths, trunks, junctions, placedGroups, groups } = useCanvasScene({
    containerRef, camera, nodes, edges, visibleNodes, visibleEdges, liveGeometry, routingStyle, showThumbnails, fontRevision, pinnedIds, selectedNodeId, selectedEdgeId, openGroupId: ideaGroups.current?.group.id
  });
  const groupView = useCanvasGroups({ ideaGroups, placedGroups, nodes, selectedNodeId, starredOnlyFilter, containerRef, setCamera, onUndo, onRedo });

  useEffect(() => {
    if (selectedEdgeId && !visibleEdges.some((edge) => edge.id === selectedEdgeId)) setSelectedEdgeId(null);
    if (connectingFrom && !visibleNodes.some((node) => node.id === connectingFrom.nodeId)) {
      setConnectingFrom(null);
      interactionRef.current.type = null;
    }
  }, [visibleNodes, visibleEdges, selectedEdgeId, connectingFrom]);

  const cancelConnection = () => {
    // Choosing with the arrow keys has moved the selection to the last candidate.
    if (connectingFrom?.nodeIds?.length > 1) onSelectNodes(connectingFrom.nodeIds, connectingFrom.nodeId);
    setConnectingFrom(null);
    interactionRef.current.type = null;
  };

  // Helper to convert screen clientX/clientY to world coordinates
  const screenToWorld = useCallback(
    (clientX, clientY) => {
      const rect = containerRef.current?.getBoundingClientRect() || {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight
      };
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return {
        x: (sx - camera.x) / camera.zoom,
        y: (sy - camera.y) / camera.zoom
      };
    },
    [camera, containerRef]
  );

  // Every visible idea the marquee touches, including those not drawn. The list
  // keeps its identity until it changes, so the scene redraws only then.
  const marqueeRect = (corner, clientX, clientY) => {
    const point = screenToWorld(clientX, clientY);
    return { minX: Math.min(corner.x, point.x), minY: Math.min(corner.y, point.y), maxX: Math.max(corner.x, point.x), maxY: Math.max(corner.y, point.y) };
  };
  const idsInMarquee = (rect, adding) => [...new Set([...(adding ? selectedNodeIds : []),
    ...ideasInRect(visibleNodes, rect, (node) => getNodeDimensions(node, showThumbnails, fontRevision))])];
  const marqueeArea = marquee && marqueeRect(marquee, marquee.clientX, marquee.clientY);
  const shownIdsRef = useRef(selectedNodeIds);
  const shownIds = marquee ? idsInMarquee(marqueeArea, marquee.adding) : selectedNodeIds;
  if (shownIds.length !== shownIdsRef.current.length || shownIds.some((id, index) => id !== shownIdsRef.current[index])) shownIdsRef.current = shownIds;
  const finishMarquee = (state, clientX, clientY) => {
    setMarquee(null);
    if (!state.hasMoved) return;
    const ids = idsInMarquee(marqueeRect(state.corner, clientX, clientY), state.adding);
    if (ids.length) onSelectNodes(ids, ids.includes(selectedNodeId) ? selectedNodeId : ids[0]);
    else if (selectedNodeId) onSelectNode(selectedNodeId);
  };

  const moveConnectionPointer = useCallback((clientX, clientY) => {
    const point = screenToWorld(clientX, clientY);
    const targetId = document.elementFromPoint(clientX, clientY)?.closest('[data-node-id]')?.dataset.nodeId;
    setConnectingFrom((current) => current && !current.keyboard ? { ...current, curX: point.x, curY: point.y, targetId } : current);
  }, [screenToWorld]);

  // Turning or unfolding a phone, or its keyboard opening, resizes the canvas:
  // keep what was in the middle there.
  useEffect(() => {
    const element = containerRef.current;
    if (!element || !window.matchMedia('(pointer: coarse)').matches) return;
    let size = null;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const previous = size;
      size = { width, height };
      if (previous) setCamera((view) => ({ ...view, x: view.x + (width - previous.width) / 2, y: view.y + (height - previous.height) / 2 }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef, setCamera]);

  // Wheel Zoom (centered at cursor) & Trackpad Pan
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      // Chrome and Firefox report a trackpad pinch as small wheel steps with
      // Ctrl. Scale them so the map follows the fingers, but let Ctrl with a
      // mouse wheel zoom no faster than the wheel alone.
      const delta = e.ctrlKey ? Math.max(-120, Math.min(120, e.deltaY * 6)) : e.deltaY;
      setCamera((prev) => zoomCameraAt(prev, mouseX, mouseY, Math.exp(-delta * 0.0016)));
    };

    // Safari on a Mac reports a trackpad pinch as gesture events, and zooms the
    // whole page unless they are canceled. On iOS the touch handlers do this.
    let scale = 1;
    const handleGesture = (e) => {
      e.preventDefault();
      if (e.type === 'gesturestart') scale = 1;
      if (interactionRef.current.type === 'pinch' || !(e.scale > 0)) return;
      const rect = el.getBoundingClientRect();
      const factor = e.scale / scale;
      scale = e.scale;
      setCamera((prev) => zoomCameraAt(prev, e.clientX - rect.left, e.clientY - rect.top, factor));
    };

    // Browsers scroll even a clipped container to show what gets focus or what
    // Find in page found. Move the camera there instead, or the map stays shifted.
    const handleScroll = () => {
      const { scrollLeft, scrollTop } = el;
      if (!scrollLeft && !scrollTop) return;
      el.scrollTo(0, 0);
      setCamera((prev) => ({ ...prev, x: prev.x - scrollLeft, y: prev.y - scrollTop }));
    };

    el.addEventListener('scroll', handleScroll);
    el.addEventListener('wheel', handleWheel, { passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(type, handleGesture);
    return () => {
      el.removeEventListener('scroll', handleScroll);
      el.removeEventListener('wheel', handleWheel);
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) el.removeEventListener(type, handleGesture);
    };
  }, [containerRef, setCamera]);

  // A press becomes a drag: settle what moves. Shift leaves the ideas below behind.
  const beginDrag = (state) => {
    if (state.toggling && !state.selected) {
      if (state.alone) onSelectNode(state.dragNodeId);
      else onSelectNodes(state.ids, state.dragNodeId);
    }
    state.movingNodeIds = state.alone ? state.ids : branchesOf(edges, state.ids);
    state.initialPositions = new Map(state.movingNodeIds.flatMap((id) => {
      const node = nodeMap.get(id);
      return node ? [[id, { x: node.x, y: node.y }]] : [];
    }));
  };

  // A press that did not become a drag selects the idea, alone or with others.
  const finishPress = (state) => {
    if (state.toggling) {
      const next = toggleIdea(selectedNodeIds, selectedNodeId, state.dragNodeId);
      onSelectNodes(next.ids, next.primaryId);
    } else if (selectedNodeIds.length > 1) onSelectNode(state.dragNodeId);
  };

  // A click on the empty map deselects. Open details stay open, so that nothing
  // being read or written there goes away.
  const finishPan = (state) => {
    if (!state.hasMoved && state.onEmptyMap && !selectMode && selectedNodeIds.length) onSelectNodes([]);
  };

  // Each drag frame computes positions from the gesture's starting point; the
  // canvas previews them and the graph receives one commit when the drag ends.
  const previewDrag = (state, clientX, clientY, threshold) => {
    const dxScreen = clientX - state.startX;
    const dyScreen = clientY - state.startY;
    if (Math.hypot(dxScreen, dyScreen) > threshold) state.hasMoved = true;
    if (!state.hasMoved) return;
    if (!state.movingNodeIds) beginDrag(state);
    const dxWorld = dxScreen / camera.zoom;
    const dyWorld = dyScreen / camera.zoom;
    const updates = new Map();
    for (const id of state.movingNodeIds) {
      const initPos = state.initialPositions.get(id);
      if (initPos) updates.set(id, { x: Math.round(initPos.x + dxWorld), y: Math.round(initPos.y + dyWorld) });
    }
    state.lastPositions = updates;
    setLiveGeometry(updates);
  };

  const commitDrag = (state) => {
    if (state.hasMoved && state.lastPositions) onCommitMovedNodes(state.movingNodeIds, state.initialPositions, state.lastPositions);
    // Both updates land in one render, so the card never flashes back.
    setLiveGeometry(null);
  };

  // Connections, boundaries and summaries can be panned from, but a click there
  // is theirs, and a click while connecting only cancels that.
  const startPan = (target, clientX, clientY) => {
    interactionRef.current = { type: 'pan', startX: clientX, startY: clientY, startPanX: camera.x, startPanY: camera.y, hasMoved: false,
      onEmptyMap: !connectingFrom && !target.closest('[data-edge-action], [data-group-part]') };
  };

  const pan = (state, clientX, clientY, threshold) => {
    const dx = clientX - state.startX;
    const dy = clientY - state.startY;
    if (Math.hypot(dx, dy) > threshold) state.hasMoved = true;
    setCamera((prev) => ({
      ...prev,
      x: state.startPanX + dx,
      y: state.startPanY + dy
    }));
  };

  // Past 5 px a press on a connect handle is a drag rather than a click, and a
  // press on an edge's grip starts reparenting the branch below it.
  const moveConnection = (state, clientX, clientY) => {
    if (!state.hasMoved && Math.hypot(clientX - state.startX, clientY - state.startY) > 5) {
      state.hasMoved = true;
      if (state.type === 'edgeReparent') {
        if (state.connection.nodeIds.length < 2) onSelectNode(state.connection.nodeId);
        setConnectingFrom(state.connection);
        setSelectedEdgeId(null);
      }
    }
    moveConnectionPointer(clientX, clientY);
  };

  const containerOrigin = () => containerRef.current?.getBoundingClientRect() || { left: 0, top: 0 };

  const handlePointerMove = (clientX, clientY) => {
    const state = interactionRef.current;
    if (!state.type) {
      if (connectingFrom) moveConnectionPointer(clientX, clientY);
      return;
    }

    if (state.type === 'pan') {
      pan(state, clientX, clientY, 3);
    } else if (state.type === 'dragNode') {
      previewDrag(state, clientX, clientY, 3);
    } else if (state.type === 'connect' || state.type === 'edgeReparent') {
      moveConnection(state, clientX, clientY);
    } else if (state.type === 'marquee') {
      if (Math.hypot(clientX - state.startX, clientY - state.startY) > 3) state.hasMoved = true;
      if (state.hasMoved) setMarquee({ ...state.corner, adding: state.adding, clientX, clientY });
    }
  };

  const handleMouseUp = (e) => {
    const state = interactionRef.current;
    if (!state.type) return;

    if (state.type === 'edgeReparent') {
      finishEdgeReparent(e.clientX, e.clientY);
      return;
    } else if (state.type === 'dragNode') {
      commitDrag(state);
      if (!state.hasMoved) finishPress(state);
    } else if (state.type === 'pan') {
      finishPan(state);
    } else if (state.type === 'marquee') {
      finishMarquee(state, e.clientX, e.clientY);
    } else if (state.type === 'connect' && connectingFrom) {
      // Check if mouse was released over a target node
      const targetEl = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-node-id]');
      const targetNodeId = targetEl?.getAttribute('data-node-id');
      if (targetNodeId && targetNodeId !== connectingFrom.nodeId) {
        completeConnection(targetNodeId);
      } else if (!state.hasMoved || targetNodeId === connectingFrom.nodeId) {
        // User clicked the connect handle instead of dragging -> stay in click-to-connect mode
        setConnectingFrom((prev) => (prev ? { ...prev, sticky: true } : null));
      } else {
        setConnectingFrom(null);
      }
    }

    interactionRef.current.type = null;
  };

  const cancelMarquee = () => {
    if (interactionRef.current.type !== 'marquee') return;
    interactionRef.current.type = null;
    setMarquee(null);
  };

  // Global listeners are bound once and read the latest render's handlers, so a
  // drag does not detach and reattach them on every frame.
  const windowPointerRef = useRef(null);
  windowPointerRef.current = { move: handlePointerMove, up: handleMouseUp, cancel: () => { finishEdgeReparent(0, 0, true); cancelMarquee(); } };
  useEffect(() => {
    const handleMouseMove = (e) => windowPointerRef.current.move(e.clientX, e.clientY);
    const handleUp = (e) => windowPointerRef.current.up(e);
    const cancelEdgeReparent = () => windowPointerRef.current.cancel();
    window.addEventListener('blur', cancelEdgeReparent);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('blur', cancelEdgeReparent);
    };
  }, []);

  // Mouse Down on Canvas Background -> Start Panning, or with Shift a marquee
  const handleCanvasMouseDown = (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('[data-node-id]') || e.target.closest('[data-edge-action]')) {
      return;
    }

    if (connectingFrom) {
      setConnectingFrom(null);
    }
    focusCanvasViewport();

    setSelectedEdgeId(null);
    if (e.shiftKey) {
      e.preventDefault();
      interactionRef.current = { type: 'marquee', startX: e.clientX, startY: e.clientY, corner: screenToWorld(e.clientX, e.clientY),
        adding: addsToSelection(e), hasMoved: false };
    } else startPan(e.target, e.clientX, e.clientY);
  };

  // Touch handlers on Canvas for Mobile Pan & Two-Finger Pinch Zoom
  const handleCanvasTouchStart = (e) => {
    if (e.touches.length === 2) {
      // A second finger switches the gesture. Settle the active drag first so
      // the visible movement is persisted and undoable instead of discarded.
      const activeDrag = interactionRef.current;
      if (activeDrag.type === 'edgeReparent') finishEdgeReparent(0, 0, true);
      if (activeDrag.type === 'dragNode') {
        commitDrag(activeDrag);
        interactionRef.current.type = null;
      }
      // Zoom about the point between the fingers.
      const fingers = touchPair(e.touches, containerOrigin());
      interactionRef.current = {
        type: 'pinch',
        pinchStartDist: Math.max(20, fingers.distance),
        pinchStartZoom: camera.zoom,
        pinchWorldX: (fingers.x - camera.x) / camera.zoom,
        pinchWorldY: (fingers.y - camera.y) / camera.zoom
      };
      return;
    }

    if (e.touches.length === 1) {
      if (e.target.closest('[data-node-id], [data-reparent-edge-id]')) return;
      startPan(e.target, e.touches[0].clientX, e.touches[0].clientY);
    }
  };

  const handleCanvasTouchMove = (e) => {
    const state = interactionRef.current;
    if (!state.type) return;

    // CSS touch-action keeps the page itself still; React's touch listeners
    // are passive, so they could not.
    if (state.type === 'pinch' && e.touches.length === 2) {
      const fingers = touchPair(e.touches, containerOrigin());
      const nextZoom = clampZoom(state.pinchStartZoom * (fingers.distance / state.pinchStartDist));
      setCamera(cameraShowing(state.pinchWorldX, state.pinchWorldY, fingers.x, fingers.y, nextZoom));
    } else if (state.type === 'edgeReparent' && e.touches.length === 1) {
      moveConnection(state, e.touches[0].clientX, e.touches[0].clientY);
    } else if (state.type === 'pan' && e.touches.length === 1) {
      pan(state, e.touches[0].clientX, e.touches[0].clientY, 4);
    } else if (state.type === 'dragNode' && e.touches.length === 1) {
      previewDrag(state, e.touches[0].clientX, e.touches[0].clientY, TOUCH_SLOP);
    }
  };

  const handleCanvasTouchEnd = (event) => {
    const state = interactionRef.current;
    if (state.type === 'edgeReparent') {
      const touch = event.changedTouches[0];
      finishEdgeReparent(touch?.clientX || 0, touch?.clientY || 0, event.type === 'touchcancel');
      return;
    }
    if (state.type === 'dragNode') {
      commitDrag(state);
      if (!state.hasMoved && event.type === 'touchend') finishPress(state);
      if (state.toggling) {
        // The mouse events that follow a tap would toggle the idea again.
        if (!state.hasMoved && event.cancelable) event.preventDefault();
        lastTapRef.current = null;
        interactionRef.current.type = null;
        return;
      }
      // iOS sends no dblclick, so a double tap opens an idea's details here.
      const tap = !state.hasMoved && event.type === 'touchend' ? { id: state.dragNodeId, at: performance.now() } : null;
      if (tap && lastTapRef.current?.id === tap.id && tap.at - lastTapRef.current.at < DOUBLE_TAP_MS) {
        event.preventDefault(); // The panel now under the finger must not get the click.
        lastTapRef.current = null;
        interactionRef.current.type = null;
        onOpenDetailView(tap.id);
        return;
      }
      lastTapRef.current = tap;
    }
    if (state.type === 'pan' && state.hasMoved) {
      // A touch pan ending over an edge can synthesize a click on that edge.
      suppressedEdgeClickRef.current = { id: null, until: performance.now() + 500 };
    } else if (state.type === 'pan' && event.type === 'touchend') finishPan(state);
    interactionRef.current.type = null;
  };

  // Pressing an idea, by mouse or touch, selects it and starts dragging it with
  // its whole branch, along with the other selected ideas if it is one of them.
  // With Shift, Ctrl or ⌘ held, or while taps select, a press adds or removes the
  // idea once it ends, and Shift drags the ideas without their branches. While
  // connecting, a press completes the connection instead.
  const startNodeDrag = (node, clientX, clientY, event = {}) => {
    if (connectingFrom) {
      completeConnection(node.id);
      interactionRef.current.type = null;
      return;
    }

    focusCanvasViewport();
    setSelectedEdgeId(null);
    const alone = Boolean(event.shiftKey);
    const toggling = alone || selectMode || addsToSelection(event);
    const selected = selectedNodeIds.includes(node.id);
    if (!toggling) {
      if (selected) onSelectNodes(selectedNodeIds, node.id);
      else onSelectNode(node.id);
    }
    interactionRef.current = {
      type: 'dragNode',
      startX: clientX,
      startY: clientY,
      dragNodeId: node.id,
      ids: selected ? selectedNodeIds : toggling && !alone ? [...selectedNodeIds, node.id] : [node.id],
      selected,
      alone,
      toggling,
      hasMoved: false
    };
  };

  const onNodeDoubleClick = (event, nodeId) => {
    if (!selectMode && !event.shiftKey && !addsToSelection(event)) onOpenDetailView(nodeId);
  };

  // A long press or right click that opens the menu is no longer a tap or drag.
  const openMenu = (nodeId, x, y) => {
    const state = interactionRef.current;
    if (state.type === 'dragNode') {
      commitDrag(state);
      state.type = null;
    }
    onOpenMenu(nodeId, x, y);
  };

  // Start dragging an edge connection wire from a node
  const startConnectDrag = (e, node, kind = 'cross_link') => {
    e.stopPropagation();
    const nodeIds = kind === 'hierarchy' ? branchesWith(node.id) : [node.id];
    if (nodeIds.length < 2) onSelectNode(node.id);
    const keyboard = e.type === 'keydown' || e.detail === 0;
    const w = keyboard ? { x: node.x, y: node.y } : screenToWorld(e.clientX, e.clientY);
    const incoming = kind === 'hierarchy' ? routed.edgePaths.find((edge) => edge.kind === 'hierarchy' && edge.target_node_id === node.id) : null;
    setConnectingFrom({
      nodeId: node.id,
      nodeIds,
      kind,
      reparenting: kind === 'hierarchy' && parentedNodeIds.has(node.id),
      keyboard,
      edgeId: incoming?.id,
      startX: incoming?.pEnd.x ?? node.x,
      startY: incoming?.pEnd.y ?? node.y,
      curX: w.x,
      curY: w.y
    });
    interactionRef.current = {
      type: keyboard || e.type === 'click' ? null : 'connect',
      startX: e.clientX,
      startY: e.clientY,
      hasMoved: false
    };
  };

  // The phone toolbar's Link button: the next idea tapped is linked to this one.
  startLinkRef.current = (nodeId) => {
    const node = nodeMap.get(nodeId);
    if (!node) return;
    interactionRef.current.type = null;
    setConnectingFrom({ nodeId, kind: 'cross_link', sticky: true, fromToolbar: true,
      startX: node.x, startY: node.y, curX: node.x, curY: node.y });
  };

  const startEdgeReparent = (event, edge) => {
    if (edge.kind !== 'hierarchy' || edge.target_node_id === rootNodeId || editingNodeId) return;
    if (event.type === 'keydown') {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      const node = nodeMap.get(edge.target_node_id);
      if (node) startConnectDrag(event, node, 'hierarchy');
      focusCanvasViewport();
      return;
    }
    if (event.touches ? event.touches.length !== 1 : event.button !== 0) return;
    if (!event.touches) event.preventDefault();
    event.stopPropagation();
    const pointer = event.touches?.[0] || event;
    const point = screenToWorld(pointer.clientX, pointer.clientY);
    const connection = { nodeId: edge.target_node_id, nodeIds: branchesWith(edge.target_node_id), kind: 'hierarchy', reparenting: true,
      edgeId: edge.id, draggingEdge: true, startX: edge.pEnd.x, startY: edge.pEnd.y, curX: point.x, curY: point.y };
    suppressedEdgeClickRef.current = null;
    focusCanvasViewport();
    interactionRef.current = { type: 'edgeReparent', startX: pointer.clientX, startY: pointer.clientY,
      hasMoved: false, connection };
  };

  const onSelectEdge = (edgeId) => {
    const suppressed = suppressedEdgeClickRef.current;
    if (suppressed && (suppressed.id === null || suppressed.id === edgeId) && performance.now() < suppressed.until) return;
    setSelectedEdgeId((current) => current === edgeId ? null : edgeId);
  };

  // Resize previews use the same canvas overlay as drags; the parent records the
  // gesture and receives the final size once.
  const resizeNodeLive = (node, patch, preview = true) => {
    setLiveGeometry(preview ? new Map([[node.id, patch]]) : null);
    onResizeNodeLive(node, patch, preview);
  };
  const commitNodeResize = (node, patch) => {
    onCommitNodeResize(node, patch);
    setLiveGeometry(null);
  };

  // P picks a new parent for the selected idea; while choosing, Enter connects
  // to the selected idea and Escape cancels. Arrow keys show its quick actions.
  const handleCanvasKeyDown = (event) => {
    if (isComposing(event)) return;
    if (marquee && event.key === 'Escape') {
      event.preventDefault();
      cancelMarquee();
      return;
    }
    if (event.target === containerRef.current && !editingNodeId && !connectingFrom && selectedNodeId
      && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      const card = containerRef.current.querySelector(`[data-node-id="${CSS.escape(selectedNodeId)}"]`)?.getBoundingClientRect();
      if (card) { event.preventDefault(); onOpenMenu(selectedNodeId, card.left + 12, card.bottom + 4); }
      return;
    }
    if (event.target === containerRef.current && !editingNodeId && !connectingFrom
      && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'p') {
      const node = nodeMap.get(selectedNodeId);
      if (node && node.id !== rootNodeId && !node.is_root) {
        event.preventDefault();
        startConnectDrag(event, node, 'hierarchy');
      }
      return;
    }
    if (event.key.startsWith('Arrow')) setKeyboardActionsVisible(true);
    if (!connectingFrom || !['Enter', 'Escape'].includes(event.key)) return;
    if (event.key === 'Enter' && event.target !== containerRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') {
      if (selectedNodeId) completeConnection(selectedNodeId);
      return;
    }
    cancelConnection();
  };

  const { handleNodeHoverEnter, handleNodeHoverLeave, handleEdgeHoverEnter, handleEdgeHoverLeave } = hover;
  sceneActionRef.current = { onSelectEdge, startEdgeReparent, handleNodeHoverEnter, handleNodeHoverLeave,
    handleEdgeHoverEnter, handleEdgeHoverLeave, startNodeDrag, onNodeDoubleClick, onOpenDetailView, onToggleBranch, onToggleStar, onCommitInlineEdit,
    focusCanvasViewport, onAddChildNode, onSelectNode, onOpenAttachments, startConnectDrag, onAddSiblingNode, onStartInlineEdit,
    onResizeNodeLive: resizeNodeLive, onCommitNodeResize: commitNodeResize, onOpenMenu: openMenu };

  const quickActionNodeId = selectMode || marquee || selectedNodeIds.length > 1 ? null : hover.quickActionNodeId;
  // While a parent or link target is being chosen, it can also be found by name.
  // Find selects the idea, and the choice is then confirmed here or with Enter.
  const target = connectingFrom?.keyboard && !unavailableTargets.has(connectingFrom.targetId) && nodeMap.get(connectingFrom.targetId);
  const targetButtons = <>
    {target && <button type="button" className="confirm" onClick={() => completeConnection(target.id)}>{connectingFrom.kind === 'hierarchy' ? 'Move into' : 'Link to'} “{target.label || 'Untitled idea'}”</button>}
    <button type="button" onClick={() => {
      setConnectingFrom((current) => current && { ...current, keyboard: true });
      onFindTarget();
    }}>Find…</button>
  </>;
  const selectedEdge = selectedEdgeId ? edgePaths.find((item) => item.id === selectedEdgeId) : null;
  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="region"
      aria-label="Mind map canvas"
      aria-describedby="canvas-keyboard-help"
      className="mindmap-viewport"
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files') && selectedNodeId) event.preventDefault(); }}
      onDrop={(event) => {
        event.preventDefault();
        const id = event.target.closest('[data-node-id]')?.dataset.nodeId || selectedNodeId;
        if (id && event.dataTransfer.files.length) { uploads.enqueue(mapId, id, event.dataTransfer.files); onOpenDetailView(id); }
      }}
      data-connecting={connectingFrom ? 'true' : undefined}
      onFocus={(event) => {
        if (event.target === containerRef.current && event.target.matches(':focus-visible')) setKeyboardActionsVisible(true);
      }}
      onFocusCapture={(event) => setFocusedCardId(event.target.closest('[data-node-id]')?.dataset.nodeId || null)}
      onBlurCapture={(event) => setFocusedCardId(event.relatedTarget?.closest?.('[data-node-id]')?.dataset.nodeId || null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardActionsVisible(false);
      }}
      onMouseDownCapture={() => setKeyboardActionsVisible(false)}
      onTouchStartCapture={() => setKeyboardActionsVisible(false)}
      onKeyDown={handleCanvasKeyDown}
      onMouseDown={handleCanvasMouseDown}
      onTouchStart={handleCanvasTouchStart}
      onTouchMove={handleCanvasTouchMove}
      onTouchEnd={handleCanvasTouchEnd}
      onTouchCancel={handleCanvasTouchEnd}
    >
      <span id="canvas-keyboard-help" className="sr-only">
        Use arrow keys to select ideas, Tab to add a child, Enter to add a sibling,
        C to collapse or expand a branch, and Space to open details. Shift+Tab leaves the canvas.
        Hold Shift with the arrow keys to select several ideas, and press Escape to return to one.
        Drag a parent edge onto a new parent, or press P on the selected idea to choose a parent with the arrow keys and Enter.
        On touch screens, drag the circular handle to reparent; drag elsewhere on an edge to pan.
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {selectedNodeIds.length > 1 && `${selectedNodeIds.length} ideas selected. `}
        {nodes.find((node) => node.id === selectedNodeId)?.label || 'No idea selected'}
        {connectingFrom && (connectingFrom.kind === 'hierarchy'
          ? `.${connectingFrom.reparenting ? ' Reparent branch: choose a different' : ' Reconnect branch: choose a'} parent outside this branch with arrow keys and press Enter. Escape cancels.`
          : '. Cross-link: select a target with the arrow keys or Find, and press Enter. Escape cancels.')}
        {groupView.announcement}
      </span>
      {connectingFrom?.kind === 'hierarchy' && <div className="canvas-reconnect-help" data-edge-action="true"
        onTouchStart={(event) => event.stopPropagation()}>
        <span>{connectingFrom.draggingEdge ? 'Drop on' : 'Choose'} {connectingFrom.reparenting ? 'a different' : 'a'} parent for {connectingFrom.nodeIds.length > 1 ? `${connectingFrom.nodeIds.length} ideas`
          : `“${nodeMap.get(connectingFrom.nodeId)?.label || 'Untitled idea'}”`}.</span>
        {!connectingFrom.draggingEdge && targetButtons}
        <button type="button" onClick={() => {
          cancelConnection();
          focusCanvasViewport();
        }}>{connectingFrom.reparenting ? 'Cancel reparent' : 'Cancel reconnect'}</button>
      </div>}
      {connectingFrom?.kind === 'cross_link' && (connectingFrom.fromToolbar || connectingFrom.sticky || connectingFrom.keyboard) && <div className="canvas-reconnect-help" data-edge-action="true" role="status"
        onTouchStart={(event) => event.stopPropagation()}>
        <span>{connectingFrom.fromToolbar ? 'Tap' : 'Click'} the idea that “{nodeMap.get(connectingFrom.nodeId)?.label || 'Untitled idea'}” should link to.</span>
        {targetButtons}
        <button type="button" onClick={() => setConnectingFrom(null)}>Cancel link</button>
      </div>}
      {/* Subtle infinite dot matrix grid synchronized with camera pan/zoom */}
      <div
        className="canvas-grid-backdrop"
        style={{
          backgroundSize: `calc(var(--ui-grid-size, 28px) * ${gridScale}) calc(var(--ui-grid-size, 28px) * ${gridScale})`,
          backgroundPosition: `${camera.x}px ${camera.y}px`
        }}
      />

      {/* World Transform Layer */}
      <div
        className="mindmap-world"
        style={{
          transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.zoom})`,
          '--branch-toggle-scale': branchButtonScale(camera.zoom, TOUCH)
        }}
      >
        <IdeaGroups {...groupView.actions} groups={groups} openId={groupView.openId} namingId={groupView.namingId}
          zoom={groupView.namingId ? camera.zoom : undefined} starredIds={groupView.starredIds} />
        <MindMapScene {...sceneActions}
          edgePaths={edgePaths} trunks={trunks} junctions={junctions} connectingFrom={connectingFrom}
          selectedEdgeId={selectedEdgeId} hoveredEdgeId={hover.hoveredEdgeId} renderedNodes={renderedNodes} rootNodeId={rootNodeId} selectedNodeId={selectedNodeId} selectedNodeIds={shownIdsRef.current} cutNodeIds={clipboard.cutNodeIds}
          editingNodeId={editingNodeId} detailNodeId={detailNodeId} lastEditedNodeId={lastEditedNodeId} pulsingNodeId={pulsingNodeId}
          starredOnlyFilter={starredOnlyFilter} showThumbnails={showThumbnails} mapId={mapId} parentedNodeIds={parentedNodeIds}
          collapsedBranches={collapsedBranches} descendantCounts={descendantCounts} unavailableTargets={unavailableTargets}
          quickActionNodeId={quickActionNodeId} haloFadingOut={hover.haloFadingOut}
          inlineInputRef={inlineInputRef} fontRevision={fontRevision}
          onCancelInlineEdit={onCancelInlineEdit}
        />
        <CrossLinkLabels paths={edgePaths} nodes={renderedNodes} zoom={camera.zoom}
          showThumbnails={showThumbnails} fontRevision={fontRevision} quickActionNodeId={quickActionNodeId} onEdit={onEditEdgeLabel} />
      </div>

      {marquee && <div className="canvas-marquee" style={{
        left: marqueeArea.minX * camera.zoom + camera.x, top: marqueeArea.minY * camera.zoom + camera.y,
        width: (marqueeArea.maxX - marqueeArea.minX) * camera.zoom, height: (marqueeArea.maxY - marqueeArea.minY) * camera.zoom }} />}

      {selectedEdge && <EdgeActionsPopover edge={selectedEdge} containerRef={containerRef} saveStatus={saveStatus}
        workspaceError={workspaceError} onEditLabel={onEditEdgeLabel} onClose={() => setSelectedEdgeId(null)}
        onDelete={(edgeId) => { onDeleteEdge(edgeId); setSelectedEdgeId(null); }} />}
      {groupView.openId && <GroupPopover key={groupView.openId} {...groupView.popover} containerRef={containerRef} saveStatus={saveStatus} workspaceError={workspaceError} />}
    </div>
  );
}
