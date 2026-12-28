import { useMemo } from 'react';
import { descendants, isHierarchy } from '../../shared/hierarchy.mjs';
import { getNodeDimensions } from '../utils/edgeRouter';
import './TourStopMap.css';

// The idea or branch a stop of a tour shows, as large as fits.
export default function TourStopMap({ stop, nodes, edges }) {
  const scene = useMemo(() => {
    const ids = new Set(stop.kind === 'branch' ? descendants(edges, stop.node_id) : [stop.node_id]);
    const items = nodes.filter((node) => ids.has(node.id)).map((node) => ({ ...node, ...getNodeDimensions(node, false) }));
    if (!nodes.some((node) => node.id === stop.node_id)) return null;
    const left = Math.min(...items.map((node) => node.x - node.width / 2)) - 45;
    const top = Math.min(...items.map((node) => node.y - node.height / 2)) - 45;
    const right = Math.max(...items.map((node) => node.x + node.width / 2)) + 45;
    const bottom = Math.max(...items.map((node) => node.y + node.height / 2)) + 45;
    return { items, byId: new Map(items.map((node) => [node.id, node])), viewBox: `${left} ${top} ${right - left} ${bottom - top}` };
  }, [stop, nodes, edges]);
  if (!scene) return <div className="tour-missing-preview" role="alert">
    <strong>Target deleted</strong><p>Return to the tour to choose another idea or remove this stop. Restoring the original idea reconnects it.</p>
  </div>;
  return <svg className="tour-preview-map" viewBox={scene.viewBox} role="img" aria-label={`${stop.kind === 'branch' ? 'Branch' : 'Idea'} preview: ${scene.byId.get(stop.node_id).label}`}>
    {edges.filter((edge) => scene.byId.has(edge.source_node_id) && scene.byId.has(edge.target_node_id)).map((edge) => {
      const source = scene.byId.get(edge.source_node_id);
      const target = scene.byId.get(edge.target_node_id);
      return <line key={edge.id} x1={source.x} y1={source.y} x2={target.x} y2={target.y}
        stroke="var(--edge-default)" strokeWidth="2" strokeDasharray={isHierarchy(edge) ? undefined : '6 5'} />;
    })}
    {scene.items.map((node) => <g key={node.id} data-preview-node-id={node.id}>
      <rect x={node.x - node.width / 2} y={node.y - node.height / 2} width={node.width} height={node.height} rx="10"
        fill="var(--bg-node)" stroke={node.id === stop.node_id ? 'var(--accent-primary)' : 'var(--border-strong)'} strokeWidth="2" />
      <foreignObject x={node.x - node.width / 2} y={node.y - node.height / 2} width={node.width} height={node.height}>
        <div className="tour-preview-label">{node.label}</div>
      </foreignObject>
    </g>)}
  </svg>;
}
