import { useCallback, useDeferredValue, useMemo, useState, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize,
  Crosshair,
  GitBranch,
  LayoutGrid,
  Link2,
  Map as MapIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  SquareMousePointer,
  FileText,
  Undo2,
  Redo2,
  Pin,
  PinOff,
  ChevronUp,
  ChevronsUpDown,
  HelpCircle,
  Image,
  X
} from 'lucide-react';
import { getNodeDimensions } from '../utils/edgeRouter';
import { minimapPointFromClient } from '../utils/minimap.mjs';
import { zoomCameraAt } from '../utils/cameraStore.mjs';
import { noteExcerpt } from '../utils/noteExcerpt.mjs';
import { readPreference, writePreference } from '../utils/preferences.mjs';
import { LAYOUT_MODES } from '../utils/layoutModes.mjs';
import LayoutIcon from './LayoutIcon';
import MinimapContent from './MinimapContent';
import useMobileLayout from '../utils/useMobileLayout';
import useFontMetrics from '../utils/useFontMetrics';
import useKeyboardScope from '../utils/useKeyboardScope';
import './CanvasControls.css';

export default function CanvasControls({
  nodes,
  showThumbnails = true,
  onToggleThumbnails,
  edges,
  branchVisibility,
  collapsedBranches,
  onCollapseAll,
  onExpandAll,
  onShowLevels,
  rootNodeId,
  lastEditedNodeId,
  selectedNodeId,
  cameraStore,
  setCamera,
  containerRef,
  routingStyle,
  setRoutingStyle,
  onFitView,
  onCenterRoot,
  onAutoLayout,
  onAddChildNode,
  onAddSiblingNode,
  onOpenDetailView,
  onRename,
  onStartLink,
  onOpenMenu,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onOpenCommandLegend,
  selectMode,
  onToggleSelectMode,
  children
}) {
  const camera = useSyncExternalStore(cameraStore.subscribe, cameraStore.getSnapshot);
  const isMobile = useMobileLayout();
  const fontRevision = useFontMetrics();
  const [showMinimap, setShowMinimap] = useState(() => readPreference('turbo_minimap_visible') !== 'false');
  const [autoHide, setAutoHide] = useState(() => readPreference('turbo_toolbar_autohide') === 'true');
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutScope, setLayoutScope] = useState('current');
  const layoutRef = useRef(null);
  const layoutTriggerRef = useRef(null);
  const minimapTriggerRef = useRef(null);
  const layoutScopeRef = useRef(null);
  useKeyboardScope(layoutOpen, layoutRef);
  useEffect(() => {
    if (!selectedNodeId) setLayoutScope((scope) => scope === 'branch' ? 'current' : scope);
  }, [selectedNodeId]);
  useEffect(() => {
    if (!layoutOpen) return;
    layoutScopeRef.current?.focus();
    const dismiss = (event) => {
      if (!layoutRef.current?.contains(event.target) && !layoutTriggerRef.current?.contains(event.target)) setLayoutOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [layoutOpen]);
  const openLayout = (event) => {
    layoutTriggerRef.current = event.currentTarget;
    setLayoutOpen((open) => !open);
  };
  const applyLayout = (mode) => {
    onAutoLayout(mode, layoutScope);
    setLayoutOpen(false);
    layoutTriggerRef.current?.focus();
  };
  const branchesRef = useRef(null);
  useKeyboardScope(branchesOpen, branchesRef);
  const branchTriggerRef = useRef(null);
  const levelSelectRef = useRef(null);
  useEffect(() => {
    if (!branchesOpen) return;
    levelSelectRef.current?.focus();
    const dismiss = (event) => {
      if (!branchesRef.current?.contains(event.target)) setBranchesOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [branchesOpen]);
  const shownLevels = useMemo(() => {
    const { scopeBranchIds: branchIds, viewDepths: depths } = branchVisibility;
    const active = [...branchIds].filter((id) => collapsedBranches.has(id));
    if (!active.length) return 'all';
    const depth = depths.get(active[0]);
    return active.every((id) => depths.get(id) === depth) &&
      [...branchIds].filter((id) => depths.get(id) === depth).length === active.length ? String(depth + 1) : '';
  }, [branchVisibility, collapsedBranches]);
  const toolbarZoneRef = useRef(null);
  const hideTimerRef = useRef(null);
  const effectiveAutoHide = autoHide && !isMobile;
  useEffect(() => { writePreference('turbo_minimap_visible', showMinimap); }, [showMinimap]);
  const revealToolbar = () => {
    clearTimeout(hideTimerRef.current);
    setToolbarVisible(true);
  };
  const scheduleHide = useCallback(() => {
    clearTimeout(hideTimerRef.current);
    if (!effectiveAutoHide) return;
    hideTimerRef.current = setTimeout(() => {
      const zone = toolbarZoneRef.current;
      if (!zone?.matches(':hover') && !zone?.contains(document.activeElement)) setToolbarVisible(false);
    }, 1400);
  }, [effectiveAutoHide]);
  useEffect(() => {
    writePreference('turbo_toolbar_autohide', autoHide);
    setToolbarVisible(true);
    scheduleHide();
    return () => clearTimeout(hideTimerRef.current);
  }, [autoHide, scheduleHide]);
  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  // The overview may trail typing by a frame; it must never hold up the edit.
  const overviewNodes = useDeferredValue(nodes);
  const overviewEdges = useDeferredValue(edges);

  // Compute bounding box of all nodes for the interactive overview minimap
  const minimapBounds = useMemo(() => {
    // Font readiness invalidates the measurement cache even with identical nodes.
    void fontRevision;
    if (!overviewNodes || overviewNodes.length === 0) {
      return { minX: -500, maxX: 500, minY: -350, maxY: 350, width: 1000, height: 700 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of overviewNodes) {
      const { width, height } = getNodeDimensions(n, showThumbnails);
      minX = Math.min(minX, n.x - width / 2);
      maxX = Math.max(maxX, n.x + width / 2);
      minY = Math.min(minY, n.y - height / 2);
      maxY = Math.max(maxY, n.y + height / 2);
    }
    const padX = Math.max(180, (maxX - minX) * 0.18);
    const padY = Math.max(140, (maxY - minY) * 0.18);
    minX -= padX;
    maxX += padX;
    minY -= padY;
    maxY += padY;
    return {
      minX,
      maxX,
      minY,
      maxY,
      width: Math.max(400, maxX - minX),
      height: Math.max(280, maxY - minY)
    };
  }, [overviewNodes, showThumbnails, fontRevision]);

  const zoomBy = (factor) => {
    const rect = containerRef.current?.getBoundingClientRect() || {
      width: window.innerWidth,
      height: window.innerHeight
    };
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    setCamera((prev) => zoomCameraAt(prev, cx, cy, factor));
  };

  // Click or drag on Minimap to pan immediately to that world coordinate
  const handleMinimapJump = (e) => {
    const svgRect = e.currentTarget.getBoundingClientRect();
    const viewBox = e.currentTarget.getAttribute('viewBox')
      || `${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.width} ${minimapBounds.height}`;
    const { x: worldX, y: worldY } = minimapPointFromClient({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: svgRect,
      viewBox
    });

    const viewRect = containerRef.current?.getBoundingClientRect() || {
      width: window.innerWidth,
      height: window.innerHeight
    };

    setCamera((prev) => ({
      ...prev,
      x: viewRect.width * 0.5 - worldX * prev.zoom,
      y: viewRect.height * 0.5 - worldY * prev.zoom
    }));
  };

  // Current viewport rectangle in world coordinates for minimap indicator
  const viewRect = containerRef.current?.getBoundingClientRect() || {
    width: typeof window !== 'undefined' ? window.innerWidth : 1200,
    height: typeof window !== 'undefined' ? window.innerHeight : 800
  };
  const vpWorldX = -camera.x / camera.zoom;
  const vpWorldY = -camera.y / camera.zoom;
  const vpWorldW = viewRect.width / camera.zoom;
  const vpWorldH = viewRect.height / camera.zoom;

  return (
    <>
      <div ref={toolbarZoneRef} className={`canvas-toolbar-zone ${effectiveAutoHide && !toolbarVisible ? 'toolbar-hidden' : ''}`}
        onPointerEnter={revealToolbar} onPointerLeave={scheduleHide}
        onFocusCapture={revealToolbar} onBlurCapture={scheduleHide}>
        {effectiveAutoHide && <button type="button" className="toolbar-reveal" onClick={revealToolbar}
          onFocus={() => toolbarZoneRef.current?.querySelector('.canvas-bottom-hud button:not([disabled])')?.focus()}
          aria-label="Show map toolbar" aria-controls="map-toolbar" title="Show map toolbar"><ChevronUp size={16} /></button>}
        {children}
        <div id="map-toolbar" className="canvas-bottom-hud" role="group" aria-label="Map controls">
          <div className="canvas-toolbar-main">
            <div className="toolbar-view-controls">
              <button type="button" className="hud-btn" onClick={() => zoomBy(1 / 1.22)} title="Zoom out" aria-label="Zoom out"><ZoomOut size={15} /></button>
              <button type="button" className="hud-zoom-readout" onClick={onFitView} title="Fit current view (F)" aria-label="Fit map to overview">{Math.round(camera.zoom * 100)}%</button>
              <button type="button" className="hud-btn" onClick={() => zoomBy(1.22)} title="Zoom in" aria-label="Zoom in"><ZoomIn size={15} /></button>
              <div className="hud-sep" />
              <button type="button" className="hud-btn hide-mobile" onClick={onFitView} title="Fit current view (F)" aria-label="Fit current view"><Maximize size={15} /></button>
              <button type="button" className="hud-btn" onClick={onCenterRoot} title="Go to the main idea (R)" aria-label="Center root"><Crosshair size={15} /></button>
              <div className="hud-sep" />
              <button type="button" data-testid="hud-undo-btn" className="hud-btn" onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z / Ctrl+Z)" aria-label="Undo action"><Undo2 size={15} /></button>
              <button type="button" data-testid="hud-redo-btn" className="hud-btn" onClick={onRedo} disabled={!canRedo} title="Redo (⌘⇧Z / Ctrl+Y)" aria-label="Redo action"><Redo2 size={15} /></button>
            </div>
            <div className="toolbar-map-controls">
              <button type="button" className={`hud-btn ${showThumbnails ? 'active' : ''}`} onClick={onToggleThumbnails}
                aria-label="Show image thumbnails" aria-pressed={showThumbnails} title={showThumbnails ? 'Hide image thumbnails' : 'Show image thumbnails'}><Image size={15} /></button>
              <button type="button" className={`hud-btn hide-mobile toolbar-select ${selectMode ? 'active' : ''}`} onClick={onToggleSelectMode}
                aria-label="Select several ideas" aria-pressed={selectMode} title="Select several ideas"><SquareMousePointer size={15} /></button>
              {/* The popovers take focus themselves when a click lands on plain text,
                  or on a button in Safari, which does not focus those. A click that
                  moves focus nowhere is for the pointer handlers above to judge. */}
              <div ref={branchesRef} className="toolbar-branches" onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setBranchesOpen(false);
              }}>
                <button ref={branchTriggerRef} type="button" className={`hud-btn ${branchesOpen ? 'active' : ''}`}
                  aria-label="Branch visibility" aria-haspopup="dialog" aria-expanded={branchesOpen} aria-controls={branchesOpen ? 'branch-visibility-controls' : undefined}
                  title="Branch visibility" onClick={() => setBranchesOpen((open) => !open)}>
                  <ChevronsUpDown size={15} />
                </button>
                {branchesOpen && (
                  <div id="branch-visibility-controls" className="branch-visibility-popover" role="dialog" aria-label="Branch visibility controls" tabIndex={-1}
                    data-shortcut-scope="popover" onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        setBranchesOpen(false);
                        branchTriggerRef.current?.focus();
                      }
                    }}>
                    <strong>Branch visibility</strong>
                    <label htmlFor="branch-levels">Show hierarchy levels</label>
                    <select ref={levelSelectRef} id="branch-levels" value={shownLevels} onChange={(event) => {
                      if (event.target.value === 'all') onExpandAll();
                      else onShowLevels(Number(event.target.value));
                    }}>
                      <option value="" disabled>Custom branches</option>
                      <option value="all">All levels</option>
                      {Array.from({ length: branchVisibility.levelCount - 1 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>{i + 1} {i === 0 ? 'level (roots only)' : 'levels'}</option>
                      ))}
                    </select>
                    <div className="branch-visibility-actions">
                      <button type="button" onClick={onCollapseAll}>Collapse all</button>
                      <button type="button" onClick={onExpandAll}>Expand all</button>
                    </div>
                    <small>Roots count as level 1.<span className="shortcut-hint"> Select a branch and press C to toggle it.</span></small>
                  </div>
                )}
              </div>
              <div className="hud-sep hide-mobile" />
              <label className="toolbar-routing hide-mobile">
                <GitBranch size={14} aria-hidden="true" />
                <select aria-label="Edge routing mode" title="How the lines between ideas are drawn" value={routingStyle} onChange={(event) => setRoutingStyle(event.target.value)}>
                  <option value="bundled">Lines: joined</option>
                  <option value="metro">Lines: square</option>
                  <option value="organic">Lines: curved</option>
                </select>
              </label>
              <div ref={layoutRef} className="toolbar-layout" onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !layoutTriggerRef.current?.contains(event.relatedTarget)) setLayoutOpen(false);
              }}>
                <button type="button" className={`hud-btn hide-mobile ${layoutOpen ? 'active' : ''}`} onClick={openLayout}
                  aria-label="Arrange map" aria-haspopup="dialog" aria-expanded={layoutOpen} aria-controls={layoutOpen ? 'map-layout-controls' : undefined} title="Arrange map">
                  <LayoutGrid size={15} /><span className="toolbar-action-label">Layout</span>
                </button>
                {layoutOpen && <div id="map-layout-controls" className="map-layout-popover" role="dialog" aria-label="Map layout" tabIndex={-1} data-shortcut-scope="popover"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault(); event.stopPropagation(); setLayoutOpen(false); layoutTriggerRef.current?.focus();
                    }
                  }}>
                  <strong>Arrange map</strong>
                  <label htmlFor="layout-scope">Layout scope</label>
                  <select ref={layoutScopeRef} id="layout-scope" value={layoutScope} onChange={(event) => setLayoutScope(event.target.value)}>
                    <option value="current">Current view</option>
                    <option value="branch" disabled={!selectedNodeId}>Selected branch</option>
                    <option value="whole">Whole map</option>
                  </select>
                  <div className="map-layout-actions" role="group" aria-label="Layouts">
                    {LAYOUT_MODES.map(({ id, label, icon }) => (
                      <button key={id} type="button" onClick={() => applyLayout(id)}><LayoutIcon path={icon} />{label}</button>
                    ))}
                  </div>
                  <small>{layoutScope === 'whole' ? 'Arrange every idea, including hidden branches.' : layoutScope === 'branch'
                    ? 'Tidy the selected idea and its descendants. Other branches stay in place. You can undo this change.'
                    : 'Arrange visible ideas. Hidden descendants move with their branch.'}</small>
                </div>}
              </div>
              <button ref={minimapTriggerRef} type="button" className={`hud-btn hide-mobile ${showMinimap ? 'active' : ''}`} onClick={() => setShowMinimap((value) => !value)} title="Toggle minimap" aria-label="Toggle minimap" aria-pressed={showMinimap}><MapIcon size={15} /></button>
              <button type="button" className={`hud-btn hide-mobile toolbar-pin ${autoHide ? 'active' : ''}`} onClick={() => setAutoHide((value) => !value)}
                aria-label="Auto-hide toolbar" aria-pressed={autoHide} title={autoHide ? 'Keep toolbar visible' : 'Auto-hide toolbar'}>
                {autoHide ? <PinOff size={15} /> : <Pin size={15} />}
              </button>
              <button type="button" className="hud-btn hide-mobile toolbar-commands" onClick={onOpenCommandLegend}
                aria-label="Open command legend" aria-haspopup="dialog" title="Commands & shortcuts (?)">
                <HelpCircle size={15} /><span className="toolbar-action-label hide-mobile">Commands</span>
              </button>
            </div>
          </div>
          {isMobile && selectedNode?.description?.trim() && !selectMode && <button type="button" className="mobile-note-peek"
            aria-label={`Read the note of ${selectedNode.label}`} onClick={() => onOpenDetailView(selectedNode.id)}>
            <FileText size={15} aria-hidden="true" /><span>{noteExcerpt(selectedNode.description)}</span><strong>Read</strong>
          </button>}
          <div className="mobile-bottom-dock">
            <button type="button" className="mobile-dock-btn primary" onClick={() => onAddChildNode(selectedNode?.id || lastEditedNodeId || rootNodeId, 'New Idea', true)}>
              <Plus size={15} /><span>Add child</span>
            </button>
            {selectedNode && !selectedNode.is_root && <button type="button" className="mobile-dock-btn" onClick={() => onAddSiblingNode(selectedNode.id)}>
              <Plus size={15} /><span>Sibling</span>
            </button>}
            {selectedNode && <>
              <button type="button" className="mobile-dock-btn" onClick={() => onRename(selectedNode.id)}><Pencil size={15} /><span>Rename</span></button>
              <button type="button" className="mobile-dock-btn" onClick={() => onStartLink(selectedNode.id)}><Link2 size={15} /><span>Link</span></button>
              <button type="button" className="mobile-dock-btn" onClick={() => onOpenDetailView(selectedNode.id)}><FileText size={15} /><span>Details</span></button>
              <button type="button" className="mobile-dock-btn" aria-haspopup="menu" aria-label="More actions" onClick={(event) => {
                const { left, top } = event.currentTarget.getBoundingClientRect();
                onOpenMenu(selectedNode.id, left, top);
              }}><MoreHorizontal size={15} /><span>More</span></button>
            </>}
            <button type="button" className={`mobile-dock-btn ${selectMode ? 'primary' : ''}`} onClick={onToggleSelectMode}
              aria-label="Select several ideas" aria-pressed={selectMode}><SquareMousePointer size={15} /><span>Select</span></button>
            <button type="button" className="mobile-dock-btn" onClick={openLayout} aria-label="Arrange map" aria-haspopup="dialog" aria-expanded={layoutOpen}><LayoutGrid size={15} /><span>Layout</span></button>
          </div>
        </div>
      </div>

      {/* Interactive Bird's-Eye Minimap (Bottom Right) */}
      {showMinimap && !isMobile && (
        <div className="minimap-card hide-mobile">
          <div className="minimap-header">
            <span>MAP OVERVIEW</span>
            <button
              type="button"
              className="minimap-fit-link"
              onClick={onFitView}
            >
              Fit view
            </button>
            <button type="button" className="minimap-close" title="Hide map overview" aria-label="Hide map overview"
              onClick={() => { setShowMinimap(false); minimapTriggerRef.current?.focus({ preventScroll: true }); }}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="minimap-surface">
            <svg
              className="minimap-svg" role="img" aria-label="Visible map overview"
              viewBox={`${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.width} ${minimapBounds.height}`}
              onMouseDown={(e) => {
                e.stopPropagation();
                handleMinimapJump(e);
              }}
            >
              <MinimapContent nodes={overviewNodes} edges={overviewEdges} showThumbnails={showThumbnails}
                rootNodeId={rootNodeId} lastEditedNodeId={lastEditedNodeId}
                collapsedBranches={collapsedBranches} descendantCounts={branchVisibility.descendantCounts} fontRevision={fontRevision} />
            </svg>
            {/* A separate composited overlay avoids repainting the whole graph
                when only the camera rectangle changes. Both SVGs letterbox alike. */}
            <svg className="minimap-camera-layer" aria-hidden="true" focusable="false"
              viewBox={`${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.width} ${minimapBounds.height}`}>
              <rect
                x={vpWorldX}
                y={vpWorldY}
                width={vpWorldW}
                height={vpWorldH}
                rx={12}
                className="minimap-viewport-rect"
              />
            </svg>
          </div>
        </div>
      )}

    </>
  );
}
