import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';
import { isComposing } from '../utils/composition.mjs';
import { branchesOf, outlineOrder } from '../utils/ideaSelection.mjs';
import { isHierarchy } from '../../shared/hierarchy.mjs';
import './MoveIdeasDialog.css';

const MAX_SHOWN = 200;

// Chooses the idea to move the given ones into, each with its branch. They
// cannot go inside themselves, so those ideas are not offered.
export default function MoveIdeasDialog({ ids, nodes, edges, rootId, onMove, onClose }) {
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const listId = useId();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(null); // null: the first idea that can be chosen
  useDialogFocus(true, dialogRef, onClose, searchRef);

  const options = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
    const moving = new Set(branchesOf(edges, ids));
    const current = new Set(ids.map((id) => parents.get(id)));
    return outlineOrder(nodes, edges, rootId, nodes.filter((node) => !moving.has(node.id)).map((node) => node.id)).map((id) => {
      const path = [];
      for (let parent = parents.get(id); byId.has(parent) && path.length < 100; parent = parents.get(parent)) path.unshift(byId.get(parent).label);
      return { id, label: byId.get(id).label, path, current: current.size === 1 && current.has(id) };
    });
  }, [ids, nodes, edges, rootId]);
  const text = search.trim().toLowerCase();
  const matching = text ? options.filter((option) => option.label.toLowerCase().includes(text)) : options;
  const shown = matching.slice(0, MAX_SHOWN);
  const chosen = active === null ? Math.max(0, shown.findIndex((option) => !option.current)) : Math.min(active, shown.length - 1);

  useEffect(() => {
    dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [chosen, search]);

  const choose = (option) => { if (option && !option.current) onMove(ids, option.id); };
  const onKeyDown = (event) => {
    if (isComposing(event)) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && shown.length) setActive((chosen + step + shown.length) % shown.length);
    else if (event.key === 'Enter') choose(shown[chosen]);
    else return;
    event.preventDefault();
  };
  const title = ids.length === 1 ? `Move “${nodes.find((node) => node.id === ids[0])?.label || 'Untitled'}” to` : `Move ${ids.length} ideas to`;

  return <div className="confirm-modal-backdrop" onClick={onClose}>
    <div ref={dialogRef} className="confirm-modal move-ideas-dialog" role="dialog" aria-modal="true" aria-labelledby={`${listId}-title`} tabIndex={-1}
      onClick={(event) => event.stopPropagation()}>
      <h2 id={`${listId}-title`} className="confirm-modal-title">{title}</h2>
      <div className="move-ideas-search">
        <Search size={15} aria-hidden="true" />
        <input ref={searchRef} type="search" role="combobox" placeholder="Search ideas" aria-label="Search for the idea to move into"
          aria-expanded="true" aria-controls={listId} aria-autocomplete="list" autoComplete="off"
          aria-activedescendant={shown.length ? `${listId}-${chosen}` : undefined}
          value={search} onChange={(event) => { setSearch(event.target.value); setActive(null); }} onKeyDown={onKeyDown} />
      </div>
      <div id={listId} className="move-ideas-options" role="listbox" aria-label="Ideas">
        {shown.map((option, index) => <div key={option.id} id={`${listId}-${index}`} role="option" aria-selected={index === chosen}
          aria-disabled={option.current || undefined} style={{ '--depth': text ? 0 : Math.min(option.path.length, 12) }} onClick={() => choose(option)}>
          <span>{option.label}{option.current ? ' (current)' : ''}</span>
          {text && option.path.length > 0 && <small>{option.path.join(' › ')}</small>}
        </div>)}
      </div>
      <p className="move-ideas-status" role="status">{!matching.length ? 'No ideas match.'
        : matching.length > MAX_SHOWN ? `Showing ${MAX_SHOWN} of ${matching.length}. Search to find the others.` : ''}</p>
      <div className="confirm-modal-actions">
        <button type="button" className="confirm-btn cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  </div>;
}
