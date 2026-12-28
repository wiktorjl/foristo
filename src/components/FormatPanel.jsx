import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Ban, ChevronDown, ClipboardPaste, Copy, Pipette, RotateCcw } from 'lucide-react';
import { descendants, isHierarchy } from '../../shared/hierarchy.mjs';
import { NODE_COLORS, NODE_EMPHASIS, NODE_ICONS } from '../../shared/formatting.mjs';
import { BORDER_STYLES, CORNERS, LINE_ARROWS, LINE_STYLES, NODE_SHAPES, resolvedNodeStyle } from '../../shared/nodeStyle.mjs';
import { contrastRatio, ideaAppearance, lineDashes, parseHexColor, READABLE_CONTRAST, RESET_FORMAT } from '../utils/ideaAppearance.mjs';
import { arrowEnds, arrowHead } from '../utils/lineArrows.mjs';
import { borderStrokes, hashSeed } from '../utils/nodeBorders.mjs';
import { isFilledShape, nodeShapePath } from '../utils/nodeShapes.mjs';
import BorderStrokes from './BorderStrokes';
import NodeIcon from './NodeIcon';
import './FormatPanel.css';

const MIXED = Symbol('mixed');
const SWATCHES = [
  ['White', '#ffffff'], ['Pale amber', '#fef3c7'], ['Pale rose', '#ffe4e6'], ['Pale green', '#d1fae5'], ['Pale blue', '#dbeafe'], ['Pale violet', '#ede9fe'],
  ['Ink', '#1e293b'], ['Amber', '#f59e0b'], ['Rose', '#f43f5e'], ['Emerald', '#10b981'], ['Sky', '#0ea5e9'], ['Indigo', '#6366f1']
];
const BORDER_WIDTHS = [1, 1.5, 2, 3, 4, 5, 6, 8];
const LINE_WIDTHS = [1, 2, 3, 4, 5, 6, 8, 10, 12];

const shared = (nodes, read) => {
  const [first, ...rest] = nodes.map(read);
  return rest.every((value) => value === first) ? first : MIXED;
};

function WidthChoice({ label, value, widths, onChange }) {
  // A width set elsewhere, such as by an import, need not be on the list.
  const all = value === MIXED || value === 0 || widths.includes(value) ? widths : [...widths, value].sort((a, b) => a - b);
  return <label className="format-width">
    <span>Width</span>
    <select aria-label={label} value={value === MIXED ? 'mixed' : value} onChange={(event) => onChange(Number(event.target.value))}>
      {value === MIXED && <option value="mixed" disabled>Mixed</option>}
      <option value={0}>Default</option>
      {all.map((width) => <option key={width} value={width}>{`${width} px`}</option>)}
    </select>
  </label>;
}

// A setting folded to one line that shows its current look, with its options
// below while it is open. name is what the setting is called out of its place.
function Fold({ title, name = title, value, sample, open, onToggle, children }) {
  const id = useId();
  return <div className="format-fold">
    <button type="button" className="format-fold-toggle" aria-label={`${name}: ${value}`} aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
      <span>{title}</span>
      <span className="format-fold-value">{sample}{value}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div id={id} className="format-fold-options" role="group" aria-label={name}>{children}</div>}
  </div>;
}

// One color. shown is the color the theme gives when none is chosen. title is
// the label where its place says enough. note explains a color without effect.
function ColorChoice({ label, title = 'Color', value, shown, note, open, onToggle, onChange, onPreview, onCommit }) {
  const id = useId();
  const name = label.toLowerCase();
  const pickerRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const chosen = value !== MIXED && value;
  const invalid = draft !== null && draft.trim() !== '' && !parseHexColor(draft);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  // React reports every step of a drag as a change. The browser's own change
  // event comes when the picker closes.
  useEffect(() => {
    const picker = pickerRef.current;
    if (!picker) return;
    const commit = () => commitRef.current();
    picker.addEventListener('change', commit);
    picker.addEventListener('blur', commit);
    return () => {
      picker.removeEventListener('change', commit);
      picker.removeEventListener('blur', commit);
      commit();
    };
  }, [open]);

  const saveDraft = () => {
    if (draft === null || invalid) return;
    setDraft(null);
    const color = parseHexColor(draft) || '';
    if (color !== value) onChange(color);
  };

  const chip = !note && <span className="format-chip" style={{ background: value === MIXED ? undefined : chosen || shown }} data-mixed={value === MIXED || undefined} aria-hidden="true" />;
  return <Fold title={title} name={title === label ? label : `${label} color`} value={note ? 'None' : value === MIXED ? 'Mixed' : chosen || 'Automatic'} sample={chip} open={open} onToggle={onToggle}>
      {note && <p className="format-note">{note}</p>}
      <div className="format-swatches">
        <button type="button" className="format-automatic" aria-label={`Automatic ${name}`} aria-pressed={value === ''} onClick={() => onChange('')}>Automatic</button>
        {SWATCHES.map(([swatch, hex]) => <button key={hex} type="button" className="format-swatch" style={{ '--swatch-color': hex }}
          title={swatch} aria-label={`${swatch} ${name}`} aria-pressed={value === hex} onClick={() => onChange(hex)} />)}
      </div>
      <div className="format-custom">
        <label className="format-picker"><Pipette size={15} aria-hidden="true" /><span>Custom</span>
          <input ref={pickerRef} type="color" aria-label={`Custom ${name}`} value={chosen || shown} onChange={(event) => onPreview(event.target.value)} />
        </label>
        <input type="text" className="format-hex" aria-label={`${label} hex code`} placeholder="#1e293b" maxLength={9} autoComplete="off" spellCheck={false}
          value={draft ?? (chosen || '')} aria-invalid={invalid} aria-describedby={invalid ? `${id}-help` : undefined}
          onChange={(event) => setDraft(event.target.value)} onBlur={saveDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); saveDraft(); }
            if (event.key === 'Escape' && draft !== null) { event.preventDefault(); event.stopPropagation(); setDraft(null); }
          }} />
      </div>
      {invalid && <p id={`${id}-help`} className="format-warning" role="status">Use a hex code such as #1e293b.</p>}
  </Fold>;
}

// A small picture of a border, for a button or the folded row.
function BorderSample({ style = 'solid', shape = 'rounded', corners, side = 1.5, color = 'currentColor' }) {
  const width = 36, height = 24;
  const outline = nodeShapePath(shape, width - 4 - side, height - 5 - side, { x: 2 + side / 2, y: 3 + side / 2, radius: 5, corners });
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <BorderStrokes color={color} strokes={borderStrokes({ outline, shape, corners, style, x: 2, y: 3, width: width - 4, height: height - 5, side,
      ruling: { gap: 5, middle: 9, margin: 8 } })} />
  </svg>;
}

const SAMPLE_WIDTHS = { sketch: 1.6, crayon: 3.5 };
// Square corners are the rectangle; the others belong to the rounded shape.
const CORNER_CHOICES = [...CORNERS.map(({ id, label }) => ({ label, style: { shape: 'rounded', corners: id } })),
  { label: 'Square', style: { shape: 'rectangle', corners: 'default' } }];

const named = (choices, value) => value !== 'default' && choices.find((choice) => choice.id === value)?.label;
const summary = (parts, color) => parts.filter(Boolean).join(' · ') || (color ? 'Custom color' : 'Default');

// note says that the shape has no border, and what choosing one does.
function BorderChoice({ values, look, note, open, onToggle, onChange, children }) {
  const { shape, corners, border_width: width, border_color: color } = values;
  const style = note ? 'none' : values.border_style;
  const boxes = shape === 'rounded' || shape === 'rectangle';
  const mixed = !note && [style, width, color, ...(boxes ? [corners] : [])].includes(MIXED);
  const value = mixed ? 'Mixed' : note ? 'None'
    : summary([named(BORDER_STYLES, style), shape === 'rounded' && named(CORNERS, corners), width > 0 && style !== 'none' && `${width} px`], color);
  const sample = !mixed && look.border && <BorderSample style={look.border.style} shape={look.shape} corners={look.corners} side={Math.min(look.border.width, 4)} color={look.border.color} />;
  return <Fold title="Border" value={value} sample={sample} open={open} onToggle={onToggle}>
    {note && <p className="format-note">{note}</p>}
    <div className="format-tiles format-four" role="group" aria-label="Border style">
      {BORDER_STYLES.map(({ id, label }) => <button key={id} type="button" aria-label={`${label} border`} title={label} aria-pressed={style === id} onClick={() => onChange({ border_style: id })}>
        {id === 'default' ? 'Auto' : id === 'none' ? 'None' : <BorderSample style={id} side={SAMPLE_WIDTHS[id]} />}
      </button>)}
    </div>
    {boxes && <div className="format-tiles format-corners" role="group" aria-label="Corners">
      {CORNER_CHOICES.map(({ label, style: choice }) => <button key={label} type="button" aria-label={`${label} corners`} title={`${label} corners`}
        aria-pressed={shape === choice.shape && (shape === 'rectangle' || corners === choice.corners)} onClick={() => onChange(choice)}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          {/* One corner of a larger card. */}
          <path d={nodeShapePath(choice.shape, 60, 60, { x: 3, y: 3, radius: 9, corners: choice.corners })} data-open />
        </svg>
      </button>)}
    </div>}
    {style !== 'none' && children}
  </Fold>;
}

// A straight line with its arrows, from the parent on the left to the idea.
function lineStrokes(from, to, y, { style, width, arrows }) {
  const d = `M ${from} ${y} L ${to} ${y}`, ends = arrowEnds({ line_arrows: arrows });
  const head = (end) => ({ d: arrowHead(d, end, { width: width || 2 }), width: width || 2 });
  return [{ d, width: width || 2, dashes: lineDashes(style, width) }, ...(ends?.parent ? [head('start')] : []), ...(ends?.idea ? [head('end')] : [])];
}

function LineSample({ style = 'solid', width = 2, color = 'currentColor', arrows }) {
  return <svg width="36" height="24" viewBox="0 0 36 24" aria-hidden="true">
    <BorderStrokes color={color} strokes={lineStrokes(4, 32, 12, { style, width, arrows })} />
  </svg>;
}

function LineChoice({ values, look, open, onToggle, onChange, children }) {
  const { line_style: style, line_width: width, line_color: color, line_arrows: arrows } = values;
  const mixed = [style, width, color, arrows].includes(MIXED);
  return <Fold title="Line from parent" name="Line" value={mixed ? 'Mixed' : summary([named(LINE_STYLES, style), { idea: 'Arrow', parent: 'Arrow', both: 'Arrows' }[arrows], width > 0 && `${width} px`], color)}
    sample={!mixed && <LineSample style={look.style} width={Math.min(look.width || 2, 6)} color={look.color} arrows={look.arrows} />} open={open} onToggle={onToggle}>
    <div className="format-tiles format-four" role="group" aria-label="Line style">
      {LINE_STYLES.map(({ id, label }) => <button key={id} type="button" aria-label={`${label} line`} title={label} aria-pressed={style === id} onClick={() => onChange({ line_style: id })}>
        {id === 'default' ? 'Auto' : <LineSample style={id} />}
      </button>)}
    </div>
    <div className="format-tiles format-four" role="group" aria-label="Arrows">
      {LINE_ARROWS.map(({ id, label }) => <button key={id} type="button" aria-label={label} title={label} aria-pressed={arrows === id} onClick={() => onChange({ line_arrows: id })}>
        {id === 'none' ? 'None' : <LineSample arrows={id} />}
      </button>)}
    </div>
    {children}
  </Fold>;
}

// How one idea and its line look on the map, for places that cover the map.
function Example({ node, tokens, joined }) {
  const { shape, corners, radius, fill, background, text, border, line } = ideaAppearance(node, tokens);
  const width = 220, height = shape === 'diamond' ? 96 : shape === 'ellipse' ? 72 : 52;
  const left = 50, top = 8;
  const side = border?.width || 0;
  const outline = nodeShapePath(shape, width - side, height - side, { x: left + side / 2, y: top + side / 2, radius, corners });
  const lineY = top + (shape === 'underline' ? height - side / 2 : height / 2);
  return <div className="format-example" role="img" aria-label="How the idea looks on the map" style={{ background: tokens['--bg-canvas'] }}>
    <svg viewBox={`0 0 ${width + left * 2} ${height + top * 2}`} width={width + left * 2} height={height + top * 2} aria-hidden="true">
      {joined && <BorderStrokes color={line.color} strokes={lineStrokes(2, left, lineY, line)} />}
      <path d={outline} fill={fill || 'none'} />
      {border && <BorderStrokes color={border.color} strokes={borderStrokes({ outline, shape, corners, style: border.style, x: left, y: top, width, height, side, seed: hashSeed(node.id),
        ruling: { gap: 18, middle: height / 2 - 9 } })} />}
    </svg>
    <span className={`format-example-label emphasis-${node.emphasis || 'default'}`} style={{ color: text, '--text-primary': text, background: fill ? undefined : background, maxWidth: shape === 'diamond' ? 130 : 185 }}>
      <NodeIcon icon={node.icon} /><span>{node.label || 'Untitled idea'}</span>
    </span>
  </div>;
}

// Formats any number of ideas: `nodes`, or their whole branches. Differing
// values show as Mixed. formatting comes from useFormatting. example adds a
// picture of the idea, where the map itself is out of sight.
//
// Settings are grouped by what they change: the card, the text or the line.
export default function FormatPanel({ nodes, allNodes, edges, formatting, example = false }) {
  const { tokens, canPaste, format, previewFormat, commitPreview, withPreview, copyStyle, pasteStyle } = formatting;
  const [scope, setScope] = useState('ideas');
  // One setting is open at a time; border_color and line_color are inside others.
  const [open, setOpen] = useState(null);
  const branch = useMemo(() => new Set(nodes.flatMap((node) => descendants(edges, node.id))), [nodes, edges]);
  const parented = useMemo(() => new Set(edges.filter(isHierarchy).map((edge) => edge.target_node_id)), [edges]);
  const wholeBranches = scope === 'branches' && branch.size > nodes.length;
  const targets = withPreview(wholeBranches ? allNodes.filter((node) => branch.has(node.id)) : nodes);
  const ids = targets.map((node) => node.id);

  // A color still in the picker belongs to the ideas it was chosen for.
  const targetKey = ids.join();
  useEffect(() => commitPreview, [targetKey, commitPreview]);

  if (!targets.length) return null;
  const change = (fields) => format(ids, fields);
  const changeStyle = (style) => format(ids, { style });
  const style = (name) => shared(targets, (node) => resolvedNodeStyle(node.style)[name]);
  const styles = (...names) => Object.fromEntries(names.map((name) => [name, style(name)]));
  const looks = targets.map((node) => ideaAppearance(node, tokens));
  const emphasis = shared(targets, (node) => node.emphasis || 'default');
  const icon = shared(targets, (node) => node.icon || 'none');
  const color = shared(targets, (node) => node.color || 'default');
  const shape = style('shape');
  const unreadable = targets.flatMap((node, index) => node.style?.text_color ? [contrastRatio(looks[index].text, looks[index].background)] : [])
    .filter((ratio) => ratio < READABLE_CONTRAST);
  const fold = (name, parent = null) => ({ open: open === name || Boolean(open?.startsWith(`${name}_`)),
    onToggle: () => setOpen((current) => current === name || current?.startsWith(`${name}_`) ? parent : name) });
  const colorChoice = (name, label, shown, options) => <ColorChoice label={label} value={style(name)} shown={shown} {...fold(name)} {...options}
    onChange={(hex) => changeStyle({ [name]: hex })} onPreview={(hex) => previewFormat(ids, { style: { [name]: hex } })} onCommit={commitPreview} />;
  const mixed = (value) => value === MIXED && <span className="format-mixed">Mixed</span>;
  const several = nodes.length > 1;
  const withoutFill = targets.every((node) => !isFilledShape(node.style?.shape));

  return <section className="node-formatting format-panel" aria-label="Node formatting">
    {example && <Example node={targets[0]} tokens={tokens} joined={parented.has(targets[0].id)} />}
    <div className="format-scope" role="group" aria-label="Apply to">
      <button type="button" aria-pressed={!wholeBranches} onClick={() => setScope('ideas')}>{several ? `${nodes.length} selected ideas` : 'This idea'}</button>
      <button type="button" aria-pressed={wholeBranches} disabled={branch.size === nodes.length} onClick={() => setScope('branches')}>
        {several ? 'Their whole branches' : 'Whole branch'}{branch.size > nodes.length && ` (${branch.size})`}</button>
    </div>
    <div className="format-accent" title="Colors the card’s edge and tint, and its line">
      <span>Accent{mixed(color)}</span>
      <div className="color-swatches" role="group" aria-label="Accent color">
        {NODE_COLORS.map((choice) => <button key={choice.id} type="button" className={`color-swatch ${color === choice.id ? 'selected' : ''}`}
          style={{ '--swatch-color': choice.hex }} title={choice.label} aria-label={`${choice.label} accent`} aria-pressed={color === choice.id}
          onClick={() => change({ color: choice.id })} />)}
      </div>
    </div>

    <div className="format-group" role="group" aria-label="Card">
      <span className="format-group-title" aria-hidden="true">Card</span>
      <Fold title="Shape" value={shape === MIXED ? 'Mixed' : NODE_SHAPES.find(({ id }) => id === shape).label} {...fold('shape')}
        sample={shape !== MIXED && shape !== 'none' && <BorderSample shape={shape} corners={looks[0].corners} />}>
        <div className="format-tiles" role="group" aria-label="Shapes">
          {NODE_SHAPES.map(({ id, label }) => <button key={id} type="button" aria-label={label} title={label} aria-pressed={shape === id} onClick={() => changeStyle({ shape: id, corners: 'default' })}>
            {id === 'none' ? <b>Aa</b> : <svg width="36" height="22" viewBox="0 0 36 22" aria-hidden="true">
              <path d={nodeShapePath(id, 34, 20, { x: 1, y: 1, radius: 5 })} data-open={!isFilledShape(id) || undefined} />
            </svg>}
          </button>)}
        </div>
      </Fold>
      {colorChoice('fill', 'Fill', looks[0].background, { title: 'Fill', note: withoutFill && 'Choosing a fill turns this into a card.' })}
      <BorderChoice look={looks[0]} note={shape === 'none' && 'Choosing a border turns this into a card.'} onChange={changeStyle} {...fold('border')}
        values={styles('shape', 'corners', 'border_style', 'border_width', 'border_color')}>
        <WidthChoice label="Border width" value={style('border_width')} widths={BORDER_WIDTHS} onChange={(value) => changeStyle({ border_width: value })} />
        {colorChoice('border_color', 'Border', looks[0].border?.color || tokens['--border-strong'], fold('border_color', 'border'))}
      </BorderChoice>
    </div>

    <div className="format-group" role="group" aria-label="Text">
      <span className="format-group-title" aria-hidden="true">Text</span>
      {colorChoice('text_color', 'Text', looks[0].text)}
      {unreadable.length > 0 && <div className="format-warning" role="status">
        <p>{targets.length === 1 ? 'The text is hard to read here' : `The text of ${unreadable.length} of these ideas is hard to read`}: its contrast is {Math.min(...unreadable).toFixed(1)} to 1, and {READABLE_CONTRAST} is readable.</p>
        <button type="button" onClick={() => changeStyle({ text_color: '' })}>Use automatic text color</button>
      </div>}
      <div className="format-line">
        <div className="format-emphasis" role="group" aria-label="Node emphasis">
          {NODE_EMPHASIS.map((choice) => <button key={choice.id} type="button" className={`emphasis-${choice.id}`}
            aria-pressed={emphasis === choice.id} onClick={() => change({ emphasis: choice.id })}>{choice.label}</button>)}
        </div>
        {mixed(emphasis)}
      </div>
      <div className="format-line">
        <div className="format-icons" role="group" aria-label="Icon">
          {NODE_ICONS.map((choice) => <button key={choice.id} type="button" aria-label={choice.id === 'none' ? 'No icon' : `${choice.label} icon`} title={choice.id === 'none' ? 'No icon' : choice.label}
            aria-pressed={icon === choice.id} onClick={() => change({ icon: choice.id })}>{choice.id === 'none' ? <Ban size={15} aria-hidden="true" /> : <NodeIcon icon={choice.id} />}</button>)}
        </div>
        {mixed(icon)}
      </div>
    </div>

    {targets.some((node) => parented.has(node.id)) && <div className="format-group">
      <LineChoice look={looks[0].line} values={styles('line_color', 'line_style', 'line_width', 'line_arrows')} onChange={changeStyle} {...fold('line')}>
        <WidthChoice label="Line width" value={style('line_width')} widths={LINE_WIDTHS} onChange={(value) => changeStyle({ line_width: value })} />
        {colorChoice('line_color', 'Line', looks[0].line.color, fold('line_color', 'line'))}
      </LineChoice>
    </div>}

    <div className="format-actions" role="group" aria-label="Whole style">
      <button type="button" aria-label="Copy style" onClick={() => copyStyle(nodes[0].id)} title={several ? `Copies the style of “${nodes[0].label}”` : 'Copy style'}><Copy size={14} aria-hidden="true" />Copy</button>
      <button type="button" aria-label="Paste style" title="Paste style" disabled={!canPaste} onClick={() => pasteStyle(ids)}><ClipboardPaste size={14} aria-hidden="true" />Paste</button>
      <button type="button" aria-label="Reset style" title="Reset style" onClick={() => change(RESET_FORMAT)}><RotateCcw size={14} aria-hidden="true" />Reset</button>
    </div>
  </section>;
}
