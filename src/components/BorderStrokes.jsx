// The strokes of borderStrokes() in an SVG, in the border's color.
export default function BorderStrokes({ strokes, color }) {
  return strokes.map(({ d, width, dashes, opacity, cap = 'round', color: own }, index) => <path key={index} className="border-stroke" d={d}
    style={{ fill: 'none', stroke: own || color, strokeWidth: width, strokeOpacity: opacity, strokeDasharray: dashes, strokeLinecap: cap, strokeLinejoin: 'round' }} />);
}
