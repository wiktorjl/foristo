import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { NODE_COLORS } from '../../shared/formatting.mjs';
import { MAX_GROUP_LABEL_LENGTH } from '../../shared/ideaGroups.mjs';
import { isComposing } from '../utils/composition.mjs';
import { groupName } from '../utils/groupEdits.mjs';
import './IdeaGroups.css';

export const groupColor = (color) => color === 'default' ? 'var(--text-secondary)' : NODE_COLORS.find((choice) => choice.id === color)?.hex;

// A click, unless the press moved: that was a pan which ended where it started.
function usePress(onPress) {
  const start = useRef(null);
  return {
    onPointerDown: (event) => { start.current = { x: event.clientX, y: event.clientY }; },
    onClick: (event) => {
      event.stopPropagation();
      const from = start.current;
      start.current = null;
      if (event.detail && from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 5) return;
      onPress(event);
    }
  };
}

// The outline of a boundary or the bracket of a summary. Only the line takes the
// pointer, so what is inside a boundary behaves like the rest of the map.
function GroupShape({ item: { group, bounds, path }, open, dimmed, onOpen }) {
  const press = usePress(() => onOpen(group.id, 'pointer'));
  const shape = (className) => group.kind === 'summary' ? <path className={className} d={path} />
    : <rect className={className} x={bounds.minX} y={bounds.minY} width={bounds.maxX - bounds.minX} height={bounds.maxY - bounds.minY} rx={16} />;
  return <g className={`idea-group ${group.kind}${open ? ' open' : ''}${dimmed ? ' dimmed' : ''}`} data-group-id={group.id} data-group-part
    style={{ '--group-color': groupColor(group.color) }}>
    <title>{groupName(group)}</title>
    {shape('idea-group-line')}
    <g className="idea-group-hit" {...press}>{shape()}</g>
  </g>;
}

function LabelEditor({ item, place, scale, onCommit, onReveal }) {
  const [text, setText] = useState(item.group.label);
  const ref = useRef(null);
  const finished = useRef(false);
  useLayoutEffect(() => {
    onReveal(ref.current);
    ref.current.focus({ preventScroll: true });
    ref.current.select();
    // Only opening the editor moves the map and the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = (value, keyboard) => {
    if (finished.current) return;
    finished.current = true;
    onCommit(item.group.id, value, keyboard);
  };
  return <input ref={ref} type="text" className="idea-group-editor" data-group-part style={{ ...place, scale: String(scale) }}
    aria-label={`${item.group.kind === 'summary' ? 'Summary' : 'Boundary'} label`} placeholder={item.group.kind === 'summary' ? 'Summarize these ideas' : 'Name this boundary'}
    maxLength={MAX_GROUP_LABEL_LENGTH} value={text} onChange={(event) => setText(event.target.value)}
    onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (isComposing(event) || !['Enter', 'Escape', 'Tab'].includes(event.key)) return;
      event.preventDefault();
      finish(event.key === 'Escape' ? null : text, true);
    }}
    onBlur={() => finish(text, false)} />;
}

function GroupLabel({ item, open, dimmed, onOpen, onRename, onKey }) {
  const { group, count, labelAt, labelWidth, side, bounds } = item;
  const press = usePress((event) => { event.currentTarget.focus({ preventScroll: true }); onOpen(group.id, event.detail ? 'pointer' : 'keyboard'); });
  return <button type="button" className={`idea-group-label ${group.kind}${group.label ? '' : ' unnamed'}${open ? ' open' : ''}${dimmed ? ' dimmed' : ''}`}
    data-group-label={group.id} data-group-part aria-haspopup="dialog" aria-expanded={open}
    aria-label={`${groupName(group)}, ${count} ${count === 1 ? 'idea' : 'ideas'}`} title={group.label || undefined}
    style={{ '--group-color': groupColor(group.color), ...labelPlace(item), maxWidth: group.kind === 'summary' ? labelWidth || undefined : bounds.maxX - labelAt.x - 12,
      textAlign: side === 'W' ? 'right' : undefined }}
    {...press} onDoubleClick={(event) => { event.stopPropagation(); onRename(group.id); }} onKeyDown={(event) => onKey(event, group.id)}>
    {group.label || <Pencil size={12} aria-hidden="true" />}
  </button>;
}

const labelPlace = ({ group, labelAt, side }) => ({ left: labelAt.x, top: labelAt.y,
  translate: group.kind === 'summary' ? `${side === 'W' ? '-100%' : '0'} -50%` : group.label ? undefined : '0 -90%',
  transformOrigin: group.kind === 'summary' ? `${side === 'W' ? '100%' : '0'} 50%` : '0 0' });

// Boundaries and summaries: lines behind the connections and cards, labels
// above the connections. `groups` come from groupGeometry.mjs, outermost first.
// `zoom` is only given while a label is edited, which it keeps at a readable size.
export default memo(function IdeaGroups({ groups, openId, namingId, zoom, starredIds, onOpen, onRename, onKey, onCommitLabel, onReveal }) {
  const dimmed = (item) => Boolean(starredIds) && !item.memberIds.some((id) => starredIds.has(id));
  const key = (item) => `${item.ownerId}:${item.group.id}`;
  return <>
    <svg className="idea-group-lines" overflow="visible">
      {groups.map((item) => <GroupShape key={key(item)} item={item} open={openId === item.group.id} dimmed={dimmed(item)} onOpen={onOpen} />)}
    </svg>
    {groups.map((item) => namingId === item.group.id
      ? <LabelEditor key={key(item)} item={item} place={labelPlace(item)} scale={Math.max(1, 1 / zoom)} onCommit={onCommitLabel} onReveal={onReveal} />
      : <GroupLabel key={key(item)} item={item} open={openId === item.group.id} dimmed={dimmed(item)} onOpen={onOpen} onRename={onRename} onKey={onKey} />)}
  </>;
});
