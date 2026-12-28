import { useCallback, useEffect, useRef, useState } from 'react';
import { cameraWithin, createCameraStore, MIN_ZOOM, READABLE_ZOOM } from './cameraStore.mjs';
import { DRAWER_DEFAULT_WIDTH, drawerWidth } from './detailPanelSize.mjs';
import { getNodeDimensions } from './edgeRouter';
import { groupGeometry } from './groupGeometry.mjs';
import { writeCameraPreference } from './mapViewPreference.mjs';
import { browserStorage } from './preferences.mjs';
import { isMobileLayout } from './responsiveLayout.mjs';

// Room around a fitted map on a phone, including the branch buttons beside cards.
const PHONE_MARGIN = 28;
// A project opens no further out than this, where cards can still be told apart.
// Fitting the map on request goes as far out as the zoom range allows.
const OPENING_ZOOM = 0.32;
const OPENING_MARGIN = 60;

const INITIAL_CAMERA = { x: 560, y: 360, zoom: 0.92 };

// The mind map's camera (pan and zoom): one store the canvas renders from,
// remembered per account and project, and the moves other features ask for.
// visibleNodesRef holds the ideas fitMapOverview fits when it is given none,
// edgesRef the connections that say which of them boundaries and summaries hold.
export default function useMapCamera({ workspace, ui, visibleNodesRef, edgesRef }) {
  const { workspaceRef } = workspace;
  const { thumbnailsRef, detailNodeId, detailPanelSize, editingNodeId } = ui;

  const [cameraStore] = useState(() => createCameraStore(INITIAL_CAMERA));
  const setCamera = cameraStore.set;
  const cameraOwnerRef = useRef({ accountId: null, mapId: null });
  const cameraSaveTimerRef = useRef(null);

  const saveCameraView = useCallback(() => {
    const owner = cameraOwnerRef.current;
    if (!owner.accountId || !owner.mapId) return;
    writeCameraPreference(browserStorage(), owner.accountId, owner.mapId, cameraStore.getSnapshot());
  }, [cameraStore]);

  // Save the outgoing project before the next camera can replace it.
  const switchCameraView = useCallback((accountId, mapId) => {
    if (cameraSaveTimerRef.current) {
      clearTimeout(cameraSaveTimerRef.current);
      cameraSaveTimerRef.current = null;
    }
    saveCameraView();
    cameraOwnerRef.current = { accountId: accountId || null, mapId: mapId || null };
  }, [saveCameraView]);

  useEffect(() => {
    const flush = () => {
      if (cameraSaveTimerRef.current) {
        clearTimeout(cameraSaveTimerRef.current);
        cameraSaveTimerRef.current = null;
      }
      saveCameraView();
    };
    const schedule = () => {
      if (cameraSaveTimerRef.current) clearTimeout(cameraSaveTimerRef.current);
      cameraSaveTimerRef.current = setTimeout(flush, 300);
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    const unsubscribe = cameraStore.subscribe(schedule);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [cameraStore, saveCameraView]);

  // The canvas, and how much of its height a phone's map controls leave visible.
  const canvasArea = useCallback(() => {
    const rect = workspaceRef.current?.getBoundingClientRect() || new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const controls = isMobileLayout() ? document.getElementById('map-toolbar')?.getBoundingClientRect() : null;
    return { rect, visibleHeight: controls?.height ? Math.max(0, controls.top - rect.top) : rect.height };
  }, [workspaceRef]);

  const centerOnWorldPoint = useCallback((worldX, worldY, targetZoom = null, detailOpen = Boolean(detailNodeId)) => {
    const { rect, visibleHeight } = canvasArea();
    // Center in the canvas beside the drawer, which may be wider or narrower than usual.
    const rightOffset =
      detailOpen && typeof window !== 'undefined' && !isMobileLayout()
        ? -190 - (drawerWidth(detailPanelSize, { viewportWidth: window.innerWidth }) - DRAWER_DEFAULT_WIDTH) / 2
        : 0;
    setCamera((prev) => {
      const z = targetZoom !== null ? targetZoom : prev.zoom;
      return {
        zoom: z,
        x: rect.width * 0.5 + rightOffset - worldX * z,
        y: visibleHeight * 0.5 - worldY * z
      };
    });
  }, [canvasArea, detailNodeId, detailPanelSize, setCamera]);

  // A label is written at a readable size, clear of the edges and the controls.
  useEffect(() => {
    const node = editingNodeId && isMobileLayout() && visibleNodesRef.current?.find((item) => item.id === editingNodeId);
    if (node) centerOnWorldPoint(node.x, node.y, Math.max(cameraStore.getSnapshot().zoom, READABLE_ZOOM), false);
    // Only starting to edit moves the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingNodeId]);

  // Shows the whole map. With focusId, a map too large to make out whole opens
  // at a readable size around that idea instead.
  const fitMapOverview = useCallback((targetNodes, { focusId } = {}) => {
    const list = targetNodes || visibleNodesRef.current;
    if (!list || list.length === 0) return;

    const { rect, visibleHeight } = canvasArea();
    // Panels overlay the canvas; measure their actual widths when fitting.
    const viewportLeft = rect.left || 0;
    const viewportRight = rect.right || viewportLeft + rect.width;
    const visiblePanel = (selector) => {
      const panel = document.querySelector(selector);
      if (!panel || !panel.getClientRects().length) return null;
      const bounds = panel.getBoundingClientRect();
      return bounds.width > 0 ? bounds : null;
    };
    const details = !isMobileLayout() ? visiblePanel('.detail-drawer:not(.maximized)') : null;
    const leftInset = 0;
    const rightInset = Math.max(0, viewportRight - (details?.left || viewportRight));

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of list) {
      const { width, height } = getNodeDimensions(n, thumbnailsRef.current);
      minX = Math.min(minX, n.x - width / 2);
      maxX = Math.max(maxX, n.x + width / 2);
      minY = Math.min(minY, n.y - height / 2);
      maxY = Math.max(maxY, n.y + height / 2);
    }
    for (const { bounds } of groupGeometry(list, edgesRef.current, (node) => getNodeDimensions(node, thumbnailsRef.current))) {
      minX = Math.min(minX, bounds.minX);
      maxX = Math.max(maxX, bounds.maxX);
      minY = Math.min(minY, bounds.minY);
      maxY = Math.max(maxY, bounds.maxY);
    }

    if (isMobileLayout()) {
      // Lena's button sits over the right edge; an idea under it can't be tapped.
      const launcher = visiblePanel('.lena-launcher');
      const area = { width: rect.width - (launcher ? Math.max(0, viewportRight - launcher.left) : 0), height: visibleHeight };
      const whole = Math.min(1.12, (area.width - PHONE_MARGIN * 2) / (maxX - minX), (area.height - PHONE_MARGIN * 2) / (maxY - minY));
      const focus = focusId && whole < READABLE_ZOOM && (list.find((node) => node.id === focusId) || list[0]);
      const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      setCamera(cameraWithin({ minX, maxX, minY, maxY }, focus || center, area,
        focus ? READABLE_ZOOM : Math.max(MIN_ZOOM, whole), PHONE_MARGIN));
      return;
    }

    const spanX = Math.max(360, maxX - minX + 180);
    const spanY = Math.max(260, maxY - minY + 180);
    const availW = Math.max(160, rect.width - leftInset - rightInset - 70);
    const availH = Math.max(260, rect.height - 140);

    const whole = Math.min(1.12, availW / spanX, availH / spanY);
    const center = { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
    const zoom = Math.max(focusId ? OPENING_ZOOM : MIN_ZOOM, whole);
    if (zoom > whole) {
      // Too large even so. The middle of a large map can be empty: stay with an
      // idea, the one asked for or else the one nearest the middle.
      const distance = (node) => Math.hypot(node.x - center.x, node.y - center.y);
      const focus = list.find((node) => node.id === focusId) || list.reduce((best, node) => distance(node) < distance(best) ? node : best);
      const view = cameraWithin({ minX, maxX, minY, maxY }, focus, { width: availW, height: rect.height }, zoom, OPENING_MARGIN);
      setCamera({ ...view, x: view.x + leftInset + 35 });
      return;
    }

    setCamera({
      zoom,
      x: leftInset + availW * 0.5 + 35 - center.x * zoom,
      y: rect.height * 0.5 - center.y * zoom
    });
  }, [canvasArea, setCamera, thumbnailsRef, visibleNodesRef, edgesRef]);

  return { cameraStore, setCamera, switchCameraView, centerOnWorldPoint, fitMapOverview };
}
