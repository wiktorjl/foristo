import { Check } from 'lucide-react';
import { NODE_COLORS, NODE_EMPHASIS, NODE_ICONS } from '../../shared/formatting.mjs';
import { BORDER_STYLES, CORNERS, LINE_ARROWS, LINE_STYLES, NODE_SHAPES, resolvedNodeStyle } from '../../shared/nodeStyle.mjs';

const named = (choices) => (value) => choices.find((choice) => choice.id === value)?.label ?? choices[0].label;
const words = (value) => value && value.replace(/_/g, ' ');
const orTheme = (value) => value || 'theme';
const STYLE = { shape: ['shape', named(NODE_SHAPES)], fill: ['fill', orTheme], text_color: ['text', orTheme], border_color: ['border color', orTheme],
  border_style: ['border', named(BORDER_STYLES)], border_width: ['border width', (value) => value || 'default'], corners: ['corners', named(CORNERS)], line_color: ['line color', orTheme],
  line_style: ['line', named(LINE_STYLES)], line_width: ['line width', (value) => value || 'default'], line_arrows: ['arrows', named(LINE_ARROWS)] };
const pixels = (value) => value ? `${value} px` : 'Fits the text';
const FIELDS = {
  label: ['Name', (value) => value],
  is_starred: ['Star', (value) => value ? 'Starred' : 'Not starred'],
  color: ['Color', named(NODE_COLORS)],
  emphasis: ['Emphasis', named(NODE_EMPHASIS)],
  icon: ['Icon', named(NODE_ICONS)],
  task: ['Task', (task) => task ? [words(task.status), task.priority && `${task.priority} priority`, task.due_date && `due ${task.due_date}`, task.assignee].filter(Boolean).join(' · ') : 'None'],
  width: ['Width', pixels],
  height: ['Height', pixels],
};

// A field's name and its two values as text. Of a style, only what differs.
function change({ field, before, after }) {
  if (field !== 'style') return [FIELDS[field][0], FIELDS[field][1](before), FIELDS[field][1](after)];
  const [old, now] = [resolvedNodeStyle(before), resolvedNodeStyle(after)];
  const changed = Object.keys(STYLE).filter((name) => old[name] !== now[name]);
  return ['Style', ...[old, now].map((style) => changed.map((name) => `${STYLE[name][0]} ${STYLE[name][1](style[name])}`).join(', '))];
}
const GROUP = { added: 'Add', changed: 'Change', removed: 'Remove' };
const groupText = ({ kind, label, count }) => `${kind}${label ? ` “${label}”` : ''} (${count} ${count === 1 ? 'branch' : 'branches'})`;
const LINK = { added: 'New link', removed: 'Remove link', renamed: 'Rename link' };

// A proposal as plain text, for copying a message.
export function proposalText({ summary, preview, status, projectTitle }) {
  return [`${projectTitle ? `In the project ${projectTitle}: ` : ''}${summary} (${status || 'awaiting approval'})`,
    ...preview.created.flatMap(({ parent, ideas }) => [`Under ${parent}:`, ...ideas.map(({ depth, label, note }) => `${'  '.repeat(depth)}- ${label}${note ? `: ${note}` : ''}`)]),
    ...preview.edited.flatMap(({ label, passages, fields }) => [`${label}:`, ...fields.map(change).map(([name, before, after]) => `${name}: ${before} → ${after}`),
      ...passages.map(({ before, after, place }) => place ? `${place}: ${after}` : `Before: ${before}\nAfter: ${after}`)]),
    ...preview.moved.map(({ label, from, to }) => from === to ? `Reorder ${label} under ${to}` : `Move ${label} to ${to}`),
    ...preview.links.map(({ change, from, to, label }) => `${LINK[change]}: ${from} → ${to}${label ? ` (${label})` : ''}`),
    ...preview.groups.map((group) => `${GROUP[group.change]} ${groupText(group)}`),
    ...(preview.layout?.steps || [])].join('\n');
}

function Section({ title, count, open = count <= 40, children }) {
  return <details className="lena-changes" open={open}><summary>{title} <small>{count}</small></summary><div>{children}</div></details>;
}

// The map as it would be: moved cards stand out, new ones more so.
function LayoutPicture({ boxes }) {
  const [left, top] = [0, 1].map((side) => Math.min(...boxes.map((box) => box[side])));
  const [right, bottom] = [0, 1].map((side) => Math.max(...boxes.map((box) => box[side] + box[side + 2])));
  const margin = Math.max(right - left, bottom - top) * 0.02;
  return <svg className="lena-picture" role="img" aria-label="The map after these changes"
    viewBox={`${left - margin} ${top - margin} ${right - left + margin * 2} ${bottom - top + margin * 2}`}>
    {boxes.map(([x, y, width, height, state], index) => <rect key={index} x={x} y={y} width={width} height={height} rx={Math.min(12, height / 4)}
      className={['', 'moved', 'new'][state] || undefined}/>)}
  </svg>;
}

// Everything one answer would change in one project, to approve or reject as a
// whole. A project that is not the open one is named.
export default function LenaProposal({ proposal, busy, onApprove, onReject }) {
  const { preview: { created, edited, moved, links, groups, layout }, summary, status, projectTitle } = proposal;
  return <section className="lena-proposal" aria-label={projectTitle ? `Proposed changes in ${projectTitle}` : 'Proposed changes'}>
    {projectTitle && <small className="lena-proposal-project">In another project: <b>{projectTitle}</b></small>}
    <strong className="lena-proposal-heading">{summary}</strong>
    {created.map(({ parent, ideas }, index) => <Section key={index} title={`New under ${parent}`} count={ideas.length}>
      <ul>{ideas.map(({ id, depth, label, note }) => <li key={id} style={{ marginInlineStart: `${Math.min(depth, 6) * 14}px` }}>
        {label}{note && <pre>{note}</pre>}</li>)}</ul>
    </Section>)}
    {edited.length > 0 && <Section title="Edited" count={edited.length}>
      {edited.map(({ id, label, passages, fields }) => <article key={id}>
        <strong>{label}</strong>
        {fields.map(change).map(([name, before, after]) => <p key={name}><small>{name}</small> <del>{before}</del> → <ins>{after}</ins></p>)}
        {passages.map(({ before, after, place }, index) => <div key={index}>
          {place ? <small>{place}</small> : <div className="lena-passage before"><small>Before</small><pre>{before || '(empty)'}</pre></div>}
          <div className="lena-passage after"><small>{place ? 'Add' : 'After'}</small><pre>{after || '(empty)'}</pre></div>
        </div>)}
      </article>)}
    </Section>}
    {moved.length > 0 && <Section title="Moved" count={moved.length}>
      <ul>{moved.map(({ id, label, from, to }) => <li key={id}>{label} <small>{from === to ? `new place under ${to}` : `${from === null ? '' : `from ${from} `}to ${to}`}</small></li>)}</ul>
    </Section>}
    {links.length > 0 && <Section title="Links" count={links.length}>
      <ul>{links.map(({ id, change, from, to, label }) => <li key={id}><small>{LINK[change]}</small> {from} → {to}{label && ` (${label})`}</li>)}</ul>
    </Section>}
    {groups.length > 0 && <Section title="Boundaries and summaries" count={groups.length}>
      <ul>{groups.map((group) => <li key={group.id}><small>{GROUP[group.change]}</small> {groupText(group)}</li>)}</ul>
    </Section>}
    {layout && <Section title="Arranged" count={layout.moved} open>
      <ul>{layout.steps.map((step, index) => <li key={index}>{step}</li>)}</ul>
      {layout.boxes.length > 0 && <LayoutPicture boxes={layout.boxes} />}
    </Section>}
    {status ? <small className="lena-result">{status}</small> : <div className="lena-decisions">
      <button className="lena-primary" disabled={busy} onClick={onApprove}><Check size={14} aria-hidden="true"/>Approve</button>
      <button disabled={busy} onClick={onReject}>Reject</button></div>}
  </section>;
}
