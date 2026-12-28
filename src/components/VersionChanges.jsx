import { useMemo } from 'react';
import { versionChanges } from '../utils/versionChanges.mjs';

const MAX_LISTED = 200;
const ideas = (count) => `${count.toLocaleString()} ${count === 1 ? 'idea' : 'ideas'}`;

// What restoring the selected version would do, idea by idea. The ideas it
// brings back or changes can be chosen, to restore only those.
export default function VersionChanges({ graph, then, chosen, onChoose, disabled }) {
  const { returning, changed, removed } = useMemo(() => versionChanges(graph, then), [graph, then]);
  const toggle = (id) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    onChoose(next);
  };
  const row = (id, content) => <li key={id}>{then.partial
    ? <label><input type="checkbox" checked={chosen.has(id)} disabled={disabled} onChange={() => toggle(id)} /><span>{content}</span></label>
    : <span>{content}</span>}</li>;
  const more = (list) => list.length > MAX_LISTED && <li><span>and {(list.length - MAX_LISTED).toLocaleString()} more</span></li>;
  const total = returning.reduce((sum, branch) => sum + branch.ids.length, 0);
  if (!returning.length && !changed.length && !removed.length) {
    return <p className="version-changes-none">No idea would be added, changed or removed. Only places, connections or the tour differ.</p>;
  }
  return <div className="version-changes">
    {returning.length > 0 && <section aria-label="Comes back"><h3>Comes back: {ideas(total)}</h3>
      <ul>{returning.slice(0, MAX_LISTED).map(({ id, label, ids, under }) => row(id, <>
        <strong>{label || 'Untitled'}</strong>{ids.length > 1 && ` and ${ideas(ids.length - 1)} inside`}{under && <small> in {under}</small>}</>))}{more(returning)}</ul></section>}
    {changed.length > 0 && <section aria-label="Changes back"><h3>Changes back: {ideas(changed.length)}</h3>
      <ul>{changed.slice(0, MAX_LISTED).map(({ id, label, was, what }) => row(id, <>
        <strong>{label || 'Untitled'}</strong><small> {what.join(', ')}{was !== label && ` (was “${was}”)`}</small></>))}{more(changed)}</ul></section>}
    {removed.length > 0 && <section className="removed" aria-label="Is removed"><h3>Is removed, because it is newer: {ideas(removed.length)}</h3>
      <ul>{removed.slice(0, MAX_LISTED).map(({ id, label }) => <li key={id}><span>{label || 'Untitled'}</span></li>)}{more(removed)}</ul></section>}
  </div>;
}
