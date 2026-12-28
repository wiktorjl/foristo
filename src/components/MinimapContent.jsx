import { memo, useMemo } from 'react';
import { getNodeDimensions } from '../utils/edgeRouter';

const MinimapEdge = memo(function MinimapEdge({ source, target }) {
  return <line x1={source.x} y1={source.y} x2={target.x} y2={target.y} className="minimap-edge" />;
});

// Rows keep their identity until that idea changes, so an edit or a drop
// re-renders only the affected shapes instead of the whole overview. Any DOM
// change inside this SVG repaints all of it, so selection, which the overview
// does not show, must not touch it.
const MinimapNode = memo(function MinimapNode({ node, hiddenCount, isRoot, isLastEdited, showThumbnails, fontRevision }) {
  void fontRevision;
  const dimensions = getNodeDimensions(node, showThumbnails);
  return <g data-minimap-node-id={node.id} aria-label={`${node.label}${hiddenCount ? `, ${hiddenCount} hidden ideas` : ''}`}>
    <title>{node.label}{hiddenCount ? ` (${hiddenCount} hidden ideas)` : ''}</title>
    <rect x={node.x - dimensions.width / 2} y={node.y - dimensions.height / 2}
      width={dimensions.width} height={dimensions.height} rx={8}
      className={['minimap-node', isRoot ? 'root' : '', node.is_starred ? 'starred' : '',
        isLastEdited ? 'last-edited' : '', hiddenCount ? 'collapsed' : ''].filter(Boolean).join(' ')}
      // The project's own marks keep their colors.
      style={node.style?.fill && !isRoot && !node.is_starred && !isLastEdited ? { fill: node.style.fill, opacity: 1 } : undefined} />
    {hiddenCount > 0 && <text className="minimap-hidden-count" x={node.x} y={node.y + 5} textAnchor="middle" fontSize="18">+{hiddenCount}</text>}
  </g>;
});

// Camera changes only move the viewport rectangle. Keep the overview's graph
// mounted without rebuilding thousands of SVG elements on every pan frame.
export default memo(function MinimapContent({ nodes, edges, showThumbnails, rootNodeId, lastEditedNodeId,
  collapsedBranches, descendantCounts, fontRevision }) {
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  return <g>
    {edges.map((edge) => {
      const source = byId.get(edge.source_node_id);
      const target = byId.get(edge.target_node_id);
      return source && target ? <MinimapEdge key={edge.id} source={source} target={target} /> : null;
    })}
    {nodes.map((node) => <MinimapNode key={node.id} node={node}
      hiddenCount={collapsedBranches.has(node.id) ? descendantCounts.get(node.id) || 0 : 0}
      isRoot={Boolean(node.is_root) || node.id === rootNodeId} isLastEdited={node.id === lastEditedNodeId}
      showThumbnails={showThumbnails} fontRevision={fontRevision} />)}
  </g>;
});
