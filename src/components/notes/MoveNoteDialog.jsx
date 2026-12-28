import { useMemo, useRef, useState } from 'react';
import { FileText, Folder, Search } from 'lucide-react';
import useDialogFocus from '../../utils/useDialogFocus';
import { canMoveNote } from '../../utils/noteTree.mjs';

const MAX_SHOWN = 200;

// Chooses the note to put a note inside, with everything in it. That moves its
// branch on the mind map too, so it cannot go inside itself.
export default function MoveNoteDialog({ noteId, tree, onMove, onClose }) {
  const dialogRef = useRef(null);
  const filterRef = useRef(null);
  const [filter, setFilter] = useState('');
  useDialogFocus(true, dialogRef, onClose, filterRef);
  const parentId = tree.parentById.get(noteId);
  const options = useMemo(() => {
    const found = [];
    const walk = (note, depth) => {
      if (note.id === noteId) return;
      if (note.id === parentId || canMoveNote(tree, noteId, note.id)) found.push({ note, depth });
      for (const child of tree.childrenById.get(note.id) || []) walk(child, depth + 1);
    };
    for (const root of tree.roots) walk(root, 0);
    return found;
  }, [tree, noteId, parentId]);
  const text = filter.trim().toLowerCase();
  const matching = text ? options.filter(({ note }) => note.title.toLowerCase().includes(text)) : options;
  return <div className="confirm-modal-backdrop" onClick={onClose}>
    <div ref={dialogRef} className="confirm-modal notes-move-dialog" role="dialog" aria-modal="true" aria-labelledby="notes-move-title" tabIndex={-1}
      onClick={(event) => event.stopPropagation()}>
      <h2 id="notes-move-title" className="confirm-modal-title">Move “{tree.noteById.get(noteId)?.title || 'Untitled'}” into</h2>
      <div className="notes-search">
        <Search size={14} aria-hidden="true" />
        <input ref={filterRef} type="search" placeholder="Filter notes" aria-label="Filter notes" value={filter} onChange={(event) => setFilter(event.target.value)} />
      </div>
      <div className="notes-move-options" role="list">
        {matching.slice(0, MAX_SHOWN).map(({ note, depth }) => <button key={note.id} type="button" role="listitem" style={{ '--depth': text ? 0 : depth }}
          disabled={note.id === parentId} onClick={() => { onClose(); onMove(noteId, note.id); }}>
          {tree.childrenById.has(note.id) ? <Folder size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
          {note.title || 'Untitled'}{note.id === parentId ? ' (current)' : ''}</button>)}
        {!matching.length && <p className="notes-muted" role="status">No notes match.</p>}
        {matching.length > MAX_SHOWN && <p className="notes-muted">{matching.length - MAX_SHOWN} more. Filter to find them.</p>}
      </div>
      <div className="confirm-modal-actions">
        <button type="button" className="confirm-btn cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  </div>;
}
