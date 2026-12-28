import { useMemo } from 'react';
import { getNodeDimensions } from '../utils/edgeRouter';
import { pathSamples } from '../utils/edgeHandlePoint.mjs';
import { wrapRelationshipLabel, placeRelationshipLabel } from '../utils/relationshipLabels.mjs';

const EMPTY_LABELS = [];
let measureContext = null;
// One measuring context serves every placement pass.
function labelMeasure() {
  if (!measureContext) {
    measureContext = document.createElement('canvas').getContext('2d');
    measureContext.font = '500 12px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  }
  return measureContext;
}

const SAMPLES = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
const measuredLabels = new WeakMap();
// A label's lines, their width, and its possible anchors along the line. None
// of it depends on the camera, so zooming only has to choose among the anchors.
function measureLabel(edge, fontRevision) {
  let known = measuredLabels.get(edge);
  if (known?.fontRevision !== fontRevision) {
    const measure = labelMeasure();
    const lines = wrapRelationshipLabel(edge.label, (text) => measure.measureText(text).width);
    known = { fontRevision, lines, samples: pathSamples(edge.path, SAMPLES),
      width: Math.ceil(Math.max(...lines.map((text) => measure.measureText(text).width)) + 20) };
    measuredLabels.set(edge, known);
  }
  return known;
}

// `nodes` are the cards mounted near the viewport; labels outside it are culled
// with their paths, so distant cards cannot be obstacles.
export default function CrossLinkLabels({ paths, nodes, zoom, showThumbnails, fontRevision, quickActionNodeId, onEdit }) {
  const labels = useMemo(() => {
    if (zoom < 0.55 || !paths.some((edge) => edge.kind === 'cross_link' && edge.label)) return EMPTY_LABELS;
    const obstacles = nodes.flatMap((node) => {
      const dim = getNodeDimensions(node, showThumbnails, fontRevision);
      const boxes = [{ left: node.x - dim.width / 2 - 10, right: node.x + dim.width / 2 + 64,
        top: node.y - dim.height / 2 - 22, bottom: node.y + dim.height / 2 + 12 }];
      if (node.id === quickActionNodeId) boxes.push({
        left: node.x - 180, right: node.x + 180,
        top: node.y + dim.height / 2, bottom: node.y + dim.height / 2 + 54
      });
      return boxes;
    });
    const minHeight = window.matchMedia('(pointer: coarse)').matches ? 44 : 28;
    const next = [];
    for (const edge of paths) {
      if (edge.kind !== 'cross_link' || !edge.label) continue;
      const { lines, width, samples } = measureLabel(edge, fontRevision);
      const height = Math.max(lines.length * 16 + 12, minHeight);
      const position = placeRelationshipLabel(samples, width / zoom, height / zoom, obstacles, zoom);
      if (!position) continue;
      obstacles.push(position.box);
      next.push({ edge, lines, width, height, ...position });
    }
    return next;
  }, [paths, nodes, zoom, showThumbnails, fontRevision, quickActionNodeId]);

  return <>
    <svg className="edge-label-leaders" overflow="visible" aria-hidden="true">
      {labels.map((label) => <line key={label.edge.id} x1={label.anchor.x} y1={label.anchor.y} x2={label.x} y2={label.y} />)}
    </svg>
    {labels.map((label) => <button key={label.edge.id} type="button" className="cross-link-label"
      data-edge-label-id={label.edge.id} data-edge-action="true"
      aria-label={`Edit cross-link label: ${label.edge.label}`} title={label.edge.label}
      style={{ left: label.x, top: label.y, width: label.width, height: label.height,
        transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
      onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); onEdit(label.edge.id); }}>
      {label.lines.map((line, index) => <span key={index}>{line}</span>)}
    </button>)}
  </>;
}
