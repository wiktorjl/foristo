import { memo } from 'react';
import { borderStrokes, hashSeed, isHandmadeBorder } from '../utils/nodeBorders.mjs';
import { nodeShapePath } from '../utils/nodeShapes.mjs';
import BorderStrokes from './BorderStrokes';
import './NodeShape.css';

// The outline of a card that CSS boxes cannot draw, behind its contents, with
// the ring that shows its selection. The border lies inside the card's box.
export default memo(function NodeShape({ id, shape = 'rounded', corners, radius, width, height, side, border, ruling, noted }) {
  const path = (kind) => nodeShapePath(kind, width - side, height - side, { x: side / 2, y: side / 2, corners, radius: Math.max(0, radius - side / 2) });
  const open = shape === 'underline' || shape === 'none';
  const outline = path(shape);
  const strokes = borderStrokes({ outline, shape, corners, style: border, width, height, side, seed: hashSeed(id), ruling, noted });
  const handmade = isHandmadeBorder(border);
  return <svg className="node-shape" width={width} height={height} style={{ left: -side, top: -side }} aria-hidden="true" focusable="false">
    <path className="node-shape-ring" d={path(open ? 'rounded' : shape)} strokeWidth={side + 7} />
    {outline && <path className={`node-shape-outline${handmade ? ' fill-only' : ''}`} d={outline} strokeWidth={side} strokeDasharray={handmade ? undefined : strokes[0]?.dashes} />}
    {handmade && <BorderStrokes strokes={strokes} color="var(--shape-line)" />}
  </svg>;
});
