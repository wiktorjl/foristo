import { useEffect, useRef, useState } from 'react';
import { BoxSelect, Plus, Trash2, X } from 'lucide-react';
import { NODE_COLORS } from '../../shared/formatting.mjs';
import { GROUP_KINDS, MAX_GROUP_LABEL_LENGTH } from '../../shared/ideaGroups.mjs';
import { isComposing } from '../utils/composition.mjs';
import { groupName } from '../utils/groupEdits.mjs';
import useBelowNotices from '../utils/useBelowNotices';

// The settings of one boundary or summary, at the top of the canvas. `current`
// comes from useIdeaGroups; memberIds are its ideas shown on the map.
export default function GroupPopover({ current, memberIds, containerRef, saveStatus, workspaceError, onClose, onKey }) {
  const { group, members, addable } = current;
  const ref = useRef(null);
  const top = useBelowNotices(containerRef, group.id, saveStatus, workspaceError);
  useEffect(() => { if (current.focus) ref.current.focus({ preventScroll: true }); }, [group.id, current.focus]);

  // The draft follows undo and other edits to the saved label.
  const [draft, setDraft] = useState({ saved: group.label, text: group.label });
  if (draft.saved !== group.label) setDraft({ saved: group.label, text: group.label });
  const commit = () => { if (draft.text.trim() !== group.label) current.change({ label: draft.text.trim() }); };

  return <div ref={ref} className="idea-group-popover" style={{ top }} role="dialog" aria-label={groupName(group)} tabIndex={-1}
    data-group-part data-edge-action="true" data-shortcut-scope="popover"
    onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (isComposing(event)) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); commit(); onClose(); }
      else if (event.target.tagName !== 'INPUT') onKey(event);
    }}>
    <div className="idea-group-popover-row">
      <input type="text" aria-label="Label" placeholder="Label" maxLength={MAX_GROUP_LABEL_LENGTH} value={draft.text}
        onChange={(event) => setDraft({ ...draft, text: event.target.value })} onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter' && !isComposing(event)) { event.preventDefault(); commit(); } }} />
      <button type="button" className="idea-group-icon-button" aria-label="Close" title="Close" onClick={onClose}><X size={16} /></button>
    </div>
    <div className="idea-group-popover-row">
      <div className="idea-group-kinds" role="group" aria-label="Kind">
        {GROUP_KINDS.map((kind) => <button key={kind.id} type="button" aria-pressed={group.kind === kind.id}
          onClick={() => current.change({ kind: kind.id })}>{kind.label}</button>)}
      </div>
      <div className="idea-group-colors" role="group" aria-label="Color">
        {NODE_COLORS.map((color) => <button key={color.id} type="button" className={`color-swatch${group.color === color.id ? ' selected' : ''}`}
          style={{ '--swatch-color': color.hex }} title={color.label} aria-label={color.label} aria-pressed={group.color === color.id}
          onClick={() => current.change({ color: color.id })} />)}
      </div>
    </div>
    <details className="idea-group-members">
      <summary>{members.length} {members.length === 1 ? 'idea and everything below it' : 'ideas and everything below them'}</summary>
      <ul>{members.map((node) => <li key={node.id}><span>{node.label || 'Untitled idea'}</span>
        <button type="button" className="idea-group-icon-button" disabled={members.length === 1} aria-label={`Remove ${node.label || 'Untitled idea'}`} title="Remove from this group"
          onClick={() => current.removeMember(node.id)}><X size={14} /></button></li>)}</ul>
    </details>
    <div className="idea-group-popover-row actions">
      {addable > 0 && <button type="button" onClick={current.addSelected}><Plus size={14} aria-hidden="true" />Add {addable === 1 ? 'selected idea' : `${addable} selected ideas`}</button>}
      <button type="button" onClick={() => current.selectInside(memberIds)}><BoxSelect size={14} aria-hidden="true" />Select ideas inside</button>
      <button type="button" className="danger" onClick={current.remove}><Trash2 size={14} aria-hidden="true" />Delete</button>
    </div>
  </div>;
}
