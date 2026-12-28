import { memo, useState, useRef, useLayoutEffect } from 'react';
import {
  Star,
  Plus,
  FileText,
  Paperclip,
  Maximize2,
  Link2,
  GitBranch,
  ChevronRight,
  ChevronDown,
  Sparkles
} from 'lucide-react';
import { getCompactNodeHeight, getNodeDimensions } from '../utils/edgeRouter';
import { AssetImage } from './NodeImages';
import NodeIcon from './NodeIcon';
import NodeResizeHandle from './NodeResizeHandle';
import NodeShape from './NodeShape';
import { arrowHead } from '../utils/lineArrows.mjs';
import { taskBadge } from '../utils/taskList.mjs';
import useToday from '../utils/useToday';
import { cardCorners, cardStyling, lineDashes } from '../utils/ideaAppearance.mjs';
import { MarkdownRenderer } from '../utils/markdown';
import { MAX_IDEA_LABEL_LENGTH } from '../../shared/ideaFields.mjs';
import { isComposing } from '../utils/composition.mjs';

// A visual excerpt; the detail view and Notes provide the full, interactive
// text. No card is tall enough to show this much of a long note.
const PREVIEW_LENGTH = 20_000;
const NodeDescriptionPreview = memo(function NodeDescriptionPreview({ content, mapId }) {
  return <div className="node-description-preview" inert aria-hidden="true">
    <MarkdownRenderer content={content.slice(0, PREVIEW_LENGTH)} mapId={mapId} />
  </div>;
});

function EdgeReparentHandle({ edge, active, visible, onMouseDown, onTouchStart, onClick, onKeyDown, onMouseEnter, onMouseLeave }) {
  const point = edge.handlePoint;
  return <g className={`edge-reparent-handle${visible || active ? ' visible' : ''}${active ? ' reparenting' : ''}`}
    data-reparent-edge-id={edge.id} data-reparent-node-id={edge.target_node_id} data-edge-action="true"
    role="button" tabIndex={-1} aria-label="Change branch parent"
    transform={`translate(${point.x} ${point.y})`} onClick={onClick} onMouseDown={onMouseDown} onTouchStart={onTouchStart}
    onKeyDown={onKeyDown} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
    <title>Drag onto a new parent. Keyboard: select the idea and press P, then choose a parent with the arrow keys and Enter.</title>
    <circle className="edge-reparent-hit" r="12" />
    <circle className="edge-reparent-grip" r="5" />
  </g>;
}

// A connection someone styled: classes and custom properties for NodeShape.css.
const lineProps = (line) => line ? {
  className: `${line.color ? ' line-colored' : ''}${line.width ? ' line-sized' : ''}`,
  style: { '--line-color': line.color || undefined, '--line-width': line.width ? `${line.width}px` : undefined }
} : { className: '' };

// Engines rasterize dashes even far outside the viewport. Drawing long
// connections solid avoids multi-second stalls on large or older radial maps.
const shortEnoughToDash = ({ minX, maxX, minY, maxY }) => Math.max(maxX - minX, maxY - minY) < 3000;

// The arrowheads of a route, in the look of its line. The button that collapses
// a branch covers the first pixels to the right of its card; behindButton says
// that the end of the route is there.
const COLLAPSE_BUTTON = window.matchMedia('(pointer: coarse)').matches ? 50 : 34;
const Arrows = ({ route: { path, arrows, line }, className, behindButton = false }) => ['start', 'end'].filter((end) => arrows?.[end]).map((end) =>
  <path key={end} className={`${className} edge-arrow`} d={arrowHead(path, end, { width: line?.width || 2, gap: (end === 'start' ? arrows.beside : behindButton) ? COLLAPSE_BUTTON : 0 })} />);

// Route objects keep their identity while a connection is unchanged (see the
// cache in edgeRouter), so a drag renders only the connections that moved.
const RoutedEdge = memo(function RoutedEdge({ ep, behindButton, selected, reparenting, onSelectEdge, startEdgeReparent, onEdgeHoverEnter, onEdgeHoverLeave }) {
  const pattern = ep.kind === 'cross_link' ? '7 5' : ep.line && lineDashes(ep.line.style, ep.line.width);
  const dashed = pattern && shortEnoughToDash(ep.bounds);
  const look = lineProps(ep.line);
  const lineClass = `edge-branch-path ${ep.kind === 'cross_link' ? 'cross-link' : ''} color-${ep.color} ${ep.isHighlighted ? 'highlighted' : ''} ${selected ? 'selected-edge' : ''}`;
  return (
    <g className={`edge-group${reparenting ? ' reparenting' : ''}${look.className}`} style={look.style}
      data-edge-id={ep.id} data-edge-kind={ep.kind}
      onMouseEnter={ep.kind === 'hierarchy' ? () => onEdgeHoverEnter(ep.id) : undefined}
      onMouseLeave={ep.kind === 'hierarchy' ? () => onEdgeHoverLeave(ep.id) : undefined}
      onMouseDown={ep.kind === 'hierarchy' ? (event) => startEdgeReparent(event, ep) : undefined}>
      <title>{ep.kind === 'hierarchy' ? 'Drag this edge onto a new parent to reparent its branch. Click for connection actions.' : `Cross-link${ep.label ? `: ${ep.label}` : ''}`}</title>
      {/* Drag a hierarchy edge to reparent; a click still opens its actions. */}
      <path
        d={ep.fullHitPath || ep.path}
        className="edge-hit-target"
        data-edge-action="true"
        onClick={(e) => {
          e.stopPropagation();
          onSelectEdge(ep.id);
        }}
      />
      {ep.line && ep.isHighlighted && <path d={ep.path} className="edge-line-glow" />}
      <path
        d={ep.path}
        strokeDasharray={dashed ? pattern : undefined}
        className={lineClass}
      />
      <Arrows route={ep} className={lineClass} behindButton={behindButton} />
      {/* Entry anchor dot at target port */}
      {!ep.arrows?.end && <circle
        cx={ep.pEnd.x}
        cy={ep.pEnd.y}
        r={ep.isHighlighted ? 3.5 : 2.5}
        className={`edge-port-dot ${ep.isHighlighted ? 'highlighted' : ''}`}
      />}
    </g>
  );
});

const RoutedEdgeHandle = memo(function RoutedEdgeHandle({ edge, active, visible, onSelectEdge, startEdgeReparent, onEdgeHoverEnter, onEdgeHoverLeave }) {
  const start = (event) => startEdgeReparent(event, edge);
  return <EdgeReparentHandle edge={edge} active={active} visible={visible}
    onMouseEnter={() => onEdgeHoverEnter(edge.id)} onMouseLeave={() => onEdgeHoverLeave(edge.id)}
    onMouseDown={start} onTouchStart={start} onKeyDown={start}
    onClick={(event) => { event.stopPropagation(); onSelectEdge(edge.id); }} />;
});

const RoutedTrunk = memo(function RoutedTrunk({ trunk }) {
  const look = lineProps(trunk.line);
  const lineClass = `edge-trunk-path ${trunk.isHighlighted ? 'highlighted' : ''}${look.className}`;
  return <g style={look.style}>
    <path d={trunk.path} strokeDasharray={trunk.line && shortEnoughToDash(trunk.bounds) ? lineDashes(trunk.line.style, trunk.line.width) : undefined} className={lineClass} />
    <Arrows route={trunk} className={lineClass} />
  </g>;
});

const RoutedJunction = memo(function RoutedJunction({ junction }) {
  const look = lineProps(junction.line);
  return <g className={`edge-junction-group${look.className}`} style={look.style}>
    <circle cx={junction.x} cy={junction.y} r={junction.isHighlighted ? 4.5 : 3.5}
      className={`edge-junction-dot ${junction.isHighlighted ? 'highlighted' : ''}`} />
  </g>;
});

function CanvasLabelEditor({ node, inputRef, onCommit, onCancel, onAddChild, onFocusCanvas }) {
  // A mounted editor owns one draft. Background graph updates must not reset it.
  const [text, setText] = useState(() => node.label);
  const finishedRef = useRef(false);

  useLayoutEffect(() => {
    const input = inputRef.current;
    input.focus({ preventScroll: true });
    input.select();
  }, [inputRef]);

  return <input
    ref={inputRef}
    type="text"
    className="node-inline-input"
    aria-label="Idea label"
    maxLength={MAX_IDEA_LABEL_LENGTH}
    value={text}
    onChange={(event) => setText(event.target.value)}
    onMouseDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (isComposing(event)) return;
      if (event.key === 'Enter') {
    event.preventDefault();
    finishedRef.current = true;
    onCommit(node.id, event.currentTarget.value);
    onFocusCanvas();
      } else if (event.key === 'Escape') {
    event.preventDefault();
    finishedRef.current = true;
    if (onCancel) onCancel(node.id);
    else onCommit(node.id, node.label);
      } else if (event.key === 'Tab' && !event.shiftKey) {
    event.preventDefault();
    finishedRef.current = true;
    if (onCommit(node.id, event.currentTarget.value) !== false) {
      onAddChild(node.id, 'New Idea', true);
    }
      }
    }}
    onBlur={(event) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onCommit(node.id, event.currentTarget.value);
    }}
  />;
}

// Cards keep their props stable while unrelated ideas change, so a drag frame,
// an edit, or a selection re-renders only the cards it actually touches.
const NodeCard = memo(function NodeCard({
  node, today, isRoot, isSelected, isPrimary, isEditing, isDetailOpen, isLastEdited, isParented, isPulsing, isCut, dimmed,
  reconnectClass, connecting, isConnectSource, descendantCount, isCollapsed, showHalo, haloFadingOut,
  showThumbnails, fontRevision, mapId, inlineInputRef,
  handleNodeHoverEnter, handleNodeHoverLeave, startNodeDrag, onNodeDoubleClick, onOpenDetailView, onToggleBranch, onToggleStar,
  onCommitInlineEdit, focusCanvasViewport, onCancelInlineEdit, onAddChildNode, onSelectNode, onOpenAttachments,
  startConnectDrag, onAddSiblingNode, onStartInlineEdit, onResizeNodeLive, onCommitNodeResize, onOpenMenu
}) {
  const isStarred = Boolean(node.is_starred);
  const hasDescription = Boolean(node.description && node.description.trim());
  const dim = getNodeDimensions(node, showThumbnails, fontRevision);
  const styling = cardStyling(node, dim);
  const badge = taskBadge(node.task, today);
  return (
    <div
      data-node-id={node.id}
      role="group"
      aria-label={`${node.label}${isSelected ? ', selected' : ''}`}
      className={[
        'mindmap-node',
        styling?.className,
        isRoot ? 'root-node' : 'child-node',
        `accent-${node.color || 'default'}`,
        `emphasis-${node.emphasis || 'default'}`,
        isSelected ? 'selected' : '',
        isPrimary ? 'selected-primary' : '',
        isDetailOpen ? 'detail-open' : '',
        isStarred ? 'starred' : '',
        isLastEdited ? 'last-edited' : '',
        isPulsing ? 'pulse-focus' : '',
        dimmed ? 'dimmed-node' : '',
        isCut ? 'cut-node' : '',
        hasDescription ? 'has-description' : '',
        reconnectClass
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        ...styling?.variables,
        width: `${dim.width}px`,
        minHeight: `${dim.height}px`,
        height: hasDescription ? `${dim.height}px` : undefined,
        transform: `translate3d(${node.x}px, ${node.y}px, 0) translate(-50%, -50%)`
      }}
      onMouseEnter={() => handleNodeHoverEnter(node.id)}
      onMouseLeave={() => handleNodeHoverLeave(node.id)}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        if (isEditing) return;
        startNodeDrag(node, e.clientX, e.clientY, e);
      }}
      onTouchStart={(e) => {
        if (e.touches.length === 1 && !isEditing) {
          e.stopPropagation();
          const t = e.touches[0];
          startNodeDrag(node, t.clientX, t.clientY);
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onNodeDoubleClick(e, node.id);
      }}
      onContextMenu={(e) => {
        if (isEditing) return;
        e.preventDefault();
        e.stopPropagation();
        onOpenMenu(node.id, e.clientX, e.clientY);
      }}
    >
      {styling?.drawn && <NodeShape id={node.id} shape={node.style.shape} {...cardCorners(node)} width={dim.width} height={dim.height}
        side={styling.side} border={styling.border} ruling={dim.ruling} noted={hasDescription} />}
      {descendantCount > 0 && (
        <button
          type="button"
          className={`node-branch-toggle ${isCollapsed ? 'collapsed' : ''}`}
          aria-expanded={!isCollapsed}
          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} branch: ${node.label}${isCollapsed ? ` (${descendantCount} hidden)` : ''}`}
          title={`${isCollapsed ? 'Expand' : 'Collapse'} branch (C)`}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onToggleBranch(node.id); }}
        >
          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          {isCollapsed && <span>{descendantCount}</span>}
        </button>
      )}
      {/* Top Mini Badges (task, Root / Last Edited indicator) */}
      {(isRoot || isLastEdited || badge) && (
        <div className="node-micro-badges">
          {badge && <span className={`micro-badge task ${badge.tone}`} title={badge.title}>{badge.text}</span>}
          {isRoot && <span className="micro-badge root" title="Every other idea branches off this one">MAIN IDEA</span>}
          {isLastEdited && (
            <span className="micro-badge last-edited" title="Most recently edited node">
              <Sparkles size={9} />
              LAST EDITED
            </span>
          )}
        </div>
      )}

      {showThumbnails && node.images?.length > 0 && <AssetImage key={node.images[0].asset_id} mapId={mapId} image={node.images[0]} thumbnail />}
      <div className="node-main-row">
        {/* Star Button directly on the Map View (always visible when starred, or on hover/selected so user can star/unstar right on map) */}
        <button
          type="button"
          className={`node-map-star-btn ${isStarred ? 'active' : ''}`}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(node.id);
          }}
          title={
            isStarred
              ? 'Remove star from map view'
              : 'Star this node on map view'
          }
          aria-label={isStarred ? 'Unstar node' : 'Star node'}
        >
          <Star
            size={14}
            fill={isStarred ? 'currentColor' : 'none'}
          />
        </button>

        <NodeIcon icon={node.icon} />
        {/* Node label and optional emphasis/icon share measured bounds. */}
        {isEditing ? (
          <CanvasLabelEditor
            key={node.id}
            node={node}
            inputRef={inlineInputRef}
            onCommit={onCommitInlineEdit}
            onCancel={onCancelInlineEdit}
            onAddChild={onAddChildNode}
            onFocusCanvas={focusCanvasViewport}
          />
        ) : (
          <span
            className="node-label-text"
            onClick={(e) => {
              e.stopPropagation();
              // A real click has selected the idea already, or added it to others.
              if (e.detail === 0) onSelectNode(node.id);
            }}
          >
            {node.label}
          </span>
        )}

        {node.asset_ids?.length > 0 && <button type="button" className="node-attachment-indicator"
          aria-label={`Open ${node.asset_ids.length} ${node.asset_ids.length === 1 ? 'attachment' : 'attachments'} for ${node.label}`}
          title={`${node.asset_ids.length} attached ${node.asset_ids.length === 1 ? 'file' : 'files'}`}
          onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onOpenAttachments(node.id); }}>
          <Paperclip size={12} aria-hidden="true" /><span>{node.asset_ids.length}</span>
        </button>}

        {/* Subtle indicator if node has a description, or button to open Detail View */}
        <button
          type="button"
          className={`node-detail-trigger ${hasDescription ? 'has-desc' : ''}`}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenDetailView(node.id);
          }}
          title={
            hasDescription
              ? 'Open detail view to read/edit description'
              : 'Open detail view to add description'
          }
          aria-label="Open node detail view"
        >
          {hasDescription ? (
            <FileText size={13} />
          ) : (
            <Maximize2 size={12} />
          )}
        </button>
      </div>

      {hasDescription && dim.height > getCompactNodeHeight(node, showThumbnails, fontRevision) + 8 && <NodeDescriptionPreview content={node.description} mapId={node.map_id} />}
      {hasDescription && !isEditing && !connecting && <NodeResizeHandle
        node={node} showThumbnails={showThumbnails} onSelectNode={onSelectNode}
        onResizeNodeLive={onResizeNodeLive} onCommitNodeResize={onCommitNodeResize}
      />}

      {!isRoot && !isParented && !isEditing && !connecting && <button
        type="button" className="halo-btn node-reconnect-button"
        title="Reconnect this branch: choose its new parent"
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          startConnectDrag(event, node, 'hierarchy');
          focusCanvasViewport();
        }}>
        <GitBranch size={12} aria-hidden="true" /><span>Reconnect branch</span>
      </button>}

      {/* Quick Floating Action Halo (Hidden by default; shown on hover, lingers 2.2s after mouse leaves, then fades out) */}
      {showHalo && !isEditing && (
        <div
          className={`node-quick-halo ${
            haloFadingOut ? 'fading-out' : 'visible'
          }`}
          onMouseEnter={() => handleNodeHoverEnter(node.id)}
          onMouseLeave={() => handleNodeHoverLeave(node.id)}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="halo-btn primary"
            onClick={(e) => {
              e.stopPropagation();
              onAddChildNode(node.id, 'New Idea', true);
            }}
            title="Quick Add Child Node (Tab)"
          >
            <Plus size={12} />
            <span>Child</span>
          </button>

          {!isRoot && (
            <button
              type="button"
              className="halo-btn"
              onClick={(e) => {
                e.stopPropagation();
                onAddSiblingNode(node.id);
              }}
              title="Quick Add Sibling Node (Enter)"
            >
              <Plus size={12} />
              <span>Sibling</span>
            </button>
          )}

          <button
            type="button"
            className="halo-btn"
            onClick={(e) => {
              e.stopPropagation();
              onStartInlineEdit(node.id);
            }}
            title="Rename Label Inline (E)"
          >
            <span>Rename</span>
          </button>

          <button
            type="button"
            className="halo-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetailView(node.id);
            }}
            title="Open Node Detail & Description View (D or Space)"
          >
            <FileText size={12} />
            <span>Details (D)</span>
          </button>

          <button
            type="button"
            className={`halo-btn connect-handle ${
              isConnectSource ? 'primary' : ''
            }`}
            onMouseDown={(e) => startConnectDrag(e, node)}
            title="Drag or click onto another node to add a cross-link"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              e.stopPropagation();
              startConnectDrag(e, node);
              focusCanvasViewport();
            }}
            onClick={(e) => {
              if (e.detail === 0) {
                startConnectDrag(e, node);
                focusCanvasViewport();
              }
            }}
          >
            <Link2 size={12} />
            <span>Cross-link</span>
          </button>
        </div>
      )}
    </div>
  );
});

// Camera-only renders retain the entire scene until its buffered bounds change.
export default memo(function MindMapScene({
  edgePaths, trunks, junctions, connectingFrom,
  selectedEdgeId, hoveredEdgeId, renderedNodes, rootNodeId, selectedNodeId, selectedNodeIds, cutNodeIds,
  editingNodeId, detailNodeId, lastEditedNodeId, pulsingNodeId,
  starredOnlyFilter, showThumbnails, mapId, parentedNodeIds,
  collapsedBranches, descendantCounts, unavailableTargets, quickActionNodeId,
  haloFadingOut, inlineInputRef, fontRevision,
  onSelectEdge, startEdgeReparent, handleNodeHoverEnter, handleNodeHoverLeave,
  handleEdgeHoverEnter, handleEdgeHoverLeave,
  startNodeDrag, onNodeDoubleClick, onOpenDetailView, onToggleBranch, onToggleStar,
  onCommitInlineEdit, focusCanvasViewport, onCancelInlineEdit, onAddChildNode,
  onSelectNode, onOpenAttachments, startConnectDrag, onAddSiblingNode,
  onStartInlineEdit, onResizeNodeLive, onCommitNodeResize, onOpenMenu
}) {
  const selection = new Set(selectedNodeIds);
  const today = useToday();
  return <>
    {/* SVG Smart Edge Routing & Trunk Bundling Layer */}
    <svg className="mindmap-edges-svg" overflow="visible">
      <defs>
        <linearGradient id="trunkGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--edge-active)" stopOpacity="0.8" />
        </linearGradient>
      </defs>

      {/* 1. Shared Trunk Stems (Bundled Highway Segments) */}
      {trunks.map((trunk) => <RoutedTrunk key={trunk.id} trunk={trunk} />)}

      {/* 2. Individual Routed Branches */}
      {edgePaths.map((ep) => <RoutedEdge key={ep.id} ep={ep} behindButton={Boolean(ep.arrows?.end) && ep.pEnd.nx === 1 && descendantCounts.get(ep.target_node_id) > 0} selected={selectedEdgeId === ep.id}
        reparenting={connectingFrom?.edgeId === ep.id} onSelectEdge={onSelectEdge} startEdgeReparent={startEdgeReparent}
        onEdgeHoverEnter={handleEdgeHoverEnter} onEdgeHoverLeave={handleEdgeHoverLeave} />)}

      {/* 3. Bundle Split Junction Dots */}
      {junctions.map((j) => <RoutedJunction key={j.id} junction={j} />)}

      {/* Keep grips above every hit path, including cross-links sharing the same endpoints. */}
      {edgePaths.filter((edge) => edge.kind === 'hierarchy').map((edge) => <RoutedEdgeHandle key={edge.id}
        edge={edge} active={connectingFrom?.edgeId === edge.id}
        visible={hoveredEdgeId === edge.id || selectedEdgeId === edge.id || selectedNodeId === edge.target_node_id}
        onSelectEdge={onSelectEdge} startEdgeReparent={startEdgeReparent}
        onEdgeHoverEnter={handleEdgeHoverEnter} onEdgeHoverLeave={handleEdgeHoverLeave} />)}

      {/* 4. Live Interactive Connection Wire when dragging a link handle */}
      {connectingFrom && (
        <path
          d={`M ${connectingFrom.startX} ${connectingFrom.startY} C ${
            (connectingFrom.startX + connectingFrom.curX) * 0.5
          } ${connectingFrom.startY}, ${
            (connectingFrom.startX + connectingFrom.curX) * 0.5
          } ${connectingFrom.curY}, ${connectingFrom.curX} ${connectingFrom.curY}`}
          className={`edge-connecting-preview ${connectingFrom.kind === 'hierarchy' ? 'hierarchy' : ''}`}
        />
      )}
    </svg>



    {/* HTML Node Cards Layer */}
    {renderedNodes.map((node) => {
      const isRoot = Boolean(node.is_root) || node.id === rootNodeId;
      const hierarchyConnection = connectingFrom?.kind === 'hierarchy';
      const unavailable = hierarchyConnection && unavailableTargets.has(node.id);
      const reconnectClass = hierarchyConnection ? [
        unavailable ? 'reconnect-unavailable' : '',
        connectingFrom.nodeId === node.id ? 'reconnect-source' : '',
        connectingFrom.targetId === node.id && !unavailable ? 'reconnect-target' : ''
      ].filter(Boolean).join(' ') : '';
      const showHalo = quickActionNodeId === node.id;
      return <NodeCard key={node.id} node={node} today={today} isRoot={isRoot}
        isSelected={selection.has(node.id)} isPrimary={selection.size > 1 && node.id === selectedNodeId && selection.has(node.id)} isEditing={node.id === editingNodeId}
        isDetailOpen={node.id === detailNodeId} isLastEdited={node.id === lastEditedNodeId}
        isParented={parentedNodeIds.has(node.id)} isPulsing={node.id === pulsingNodeId} isCut={Boolean(cutNodeIds?.has(node.id))}
        dimmed={Boolean(starredOnlyFilter && !node.is_starred && !isRoot)}
        reconnectClass={reconnectClass} connecting={Boolean(connectingFrom)} isConnectSource={connectingFrom?.nodeId === node.id}
        descendantCount={descendantCounts.get(node.id) || 0} isCollapsed={collapsedBranches.has(node.id)}
        showHalo={showHalo} haloFadingOut={showHalo && haloFadingOut}
        showThumbnails={showThumbnails} fontRevision={fontRevision} mapId={mapId} inlineInputRef={inlineInputRef}
        handleNodeHoverEnter={handleNodeHoverEnter} handleNodeHoverLeave={handleNodeHoverLeave} startNodeDrag={startNodeDrag} onNodeDoubleClick={onNodeDoubleClick}
        onOpenDetailView={onOpenDetailView} onToggleBranch={onToggleBranch} onToggleStar={onToggleStar}
        onCommitInlineEdit={onCommitInlineEdit} focusCanvasViewport={focusCanvasViewport} onCancelInlineEdit={onCancelInlineEdit}
        onAddChildNode={onAddChildNode} onSelectNode={onSelectNode} onOpenAttachments={onOpenAttachments}
        startConnectDrag={startConnectDrag} onAddSiblingNode={onAddSiblingNode} onStartInlineEdit={onStartInlineEdit}
        onResizeNodeLive={onResizeNodeLive} onCommitNodeResize={onCommitNodeResize} onOpenMenu={onOpenMenu} />;
    })}
  </>;
});
