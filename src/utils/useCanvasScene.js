import { useEffect, useMemo, useRef, useState } from 'react';
import { computeSmartRoutedEdges, getNodeDimensions } from './edgeRouter';
import { CULLING_THRESHOLD, bufferedViewport, intersectsViewport, nodeBounds } from './viewport.mjs';
import { createRoutingSelector } from './routingInputs';
import { drawnGroups, placeGroups } from './groupGeometry.mjs';

// Overlays drag or resize previews. Untouched ideas keep their identity, so
// memoized cards and cached routes skip them.
function withLiveGeometry(list, geometry) {
  if (!geometry?.size) return list;
  let changed = false;
  const next = list.map((node) => {
    const patch = geometry.get(node.id);
    if (!patch) return node;
    changed = true;
    return { ...node, ...patch };
  });
  return changed ? next : list;
}

// A routed connection keeps its identity while it is unchanged; its highlighted
// copy must too, or memoised views would re-render on every frame.
function withHighlight(cache, item, isHighlighted) {
  const known = cache.get(item);
  if (known && known.isHighlighted === isHighlighted) return known;
  const next = { ...item, isHighlighted };
  cache.set(item, next);
  return next;
}

// What the canvas draws: the visible ideas with any drag or resize preview
// (liveGeometry) applied, and their routed connections, highlighted where they
// touch the selected idea. On large maps only what is near the viewport is
// drawn, plus the ideas in the pinnedIds Set, whose cards hold focus, an editor
// or a gesture. routed keeps every connection's geometry, drawn or not. groups
// are the boundaries and summaries around visible ideas (see groupGeometry.mjs),
// which hidden ideas, among all `nodes`, can own; openGroupId is always drawn.
export default function useCanvasScene({ containerRef, camera, nodes, edges, visibleNodes, visibleEdges, liveGeometry, routingStyle,
  showThumbnails, fontRevision, pinnedIds, selectedNodeId, selectedEdgeId, openGroupId }) {
  const [viewportSize, setViewportSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewportSize((previous) => previous.width === width && previous.height === height ? previous : { width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  const liveVisibleNodes = useMemo(() => withLiveGeometry(visibleNodes, liveGeometry), [visibleNodes, liveGeometry]);
  const [selectRoutingInputs] = useState(createRoutingSelector);
  const routingInputs = useMemo(() => selectRoutingInputs(liveVisibleNodes, visibleEdges, fontRevision, showThumbnails),
    [selectRoutingInputs, liveVisibleNodes, visibleEdges, fontRevision, showThumbnails]);
  // Kept between frames so a drag routes only the connections it touches.
  const routeCache = useRef({});
  const routed = useMemo(() => {
    return computeSmartRoutedEdges(routingInputs.nodes, routingInputs.edges, {
      routingStyle,
      showThumbnails,
      cache: routeCache.current
    });
  }, [routingInputs, routingStyle, showThumbnails]);

  const bufferedViewportRef = useRef(null);
  bufferedViewportRef.current = bufferedViewport(bufferedViewportRef.current, camera, viewportSize);
  const viewport = bufferedViewportRef.current;
  const culling = visibleNodes.length > CULLING_THRESHOLD;
  const renderedNodes = useMemo(() => {
    if (!culling) return liveVisibleNodes;
    return liveVisibleNodes.filter((node) => pinnedIds.has(node.id) ||
      intersectsViewport(nodeBounds(node, getNodeDimensions(node, showThumbnails, fontRevision)), viewport));
  }, [culling, liveVisibleNodes, viewport, pinnedIds, showThumbnails, fontRevision]);

  const groupItems = useMemo(() => drawnGroups(nodes, edges, new Set(visibleNodes.map((node) => node.id))), [nodes, edges, visibleNodes]);
  const placedGroups = useMemo(() => groupItems.length ? placeGroups(groupItems,
    new Map([...nodes, ...liveVisibleNodes].map((node) => [node.id, node])), (node) => getNodeDimensions(node, showThumbnails, fontRevision)) : groupItems,
  [groupItems, nodes, liveVisibleNodes, showThumbnails, fontRevision]);
  const groups = useMemo(() => culling ? placedGroups.filter((item) => item.group.id === openGroupId || intersectsViewport(item.bounds, viewport)) : placedGroups,
    [culling, placedGroups, viewport, openGroupId]);

  const highlighted = useRef(new WeakMap());
  const { edgePaths, trunks, junctions } = useMemo(() => ({
    edgePaths: (culling ? routed.edgePaths.filter((edge) => edge.id === selectedEdgeId || intersectsViewport(edge.bounds, viewport)) : routed.edgePaths)
      .map((edge) => withHighlight(highlighted.current, edge, edge.source_node_id === selectedNodeId || edge.target_node_id === selectedNodeId)),
    trunks: (culling ? routed.trunks.filter((trunk) => intersectsViewport(trunk.bounds, viewport)) : routed.trunks)
      .map((trunk) => withHighlight(highlighted.current, trunk, trunk.nodeIds.includes(selectedNodeId))),
    junctions: (culling ? routed.junctions.filter((junction) => intersectsViewport({
      minX: junction.x - 5, maxX: junction.x + 5, minY: junction.y - 5, maxY: junction.y + 5
    }, viewport)) : routed.junctions).map((junction) => withHighlight(highlighted.current, junction, junction.nodeIds.includes(selectedNodeId)))
  }), [culling, routed, viewport, selectedEdgeId, selectedNodeId]);

  return { routed, renderedNodes, edgePaths, trunks, junctions, placedGroups, groups };
}
