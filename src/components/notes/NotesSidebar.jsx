import { useDeferredValue, useMemo, useRef } from 'react';
import { FilePlus, FileText, PanelLeftClose, Search, X } from 'lucide-react';
import { newNoteParent, notePath, searchNotes } from '../../utils/noteTree.mjs';
import NoteTree from './NoteTree';

// The project's notes as folders, or those matching a search, and where new
// notes go. nodes holds the ideas searched; treeProps go to the tree as given.
export default function NotesSidebar({ projectTitle, hidden, nodes, query, onQuery, onHide, ...treeProps }) {
  const { tree, activeId, onOpen, onCreateNote } = treeProps;
  const searchRef = useRef(null);
  const text = useDeferredValue(query.trim());
  const results = useMemo(() => text && !hidden ? searchNotes(nodes, text) : null, [nodes, text, hidden]);
  const searching = Boolean(query.trim() && results);
  return <aside className="notes-sidebar" aria-label={`Notes and folders in ${projectTitle}`} hidden={hidden}>
    <div className="notes-sidebar-header">
      <h2>Notes</h2>
      <div className="notes-sidebar-actions">
        <button type="button" className="notes-icon-button" onClick={() => onCreateNote()} aria-label="New note" title="New note"><FilePlus size={16} aria-hidden="true" /></button>
        <button type="button" className="notes-icon-button" onClick={onHide} aria-label="Hide notes list" title="Hide notes list"><PanelLeftClose size={16} aria-hidden="true" /></button>
      </div>
    </div>
    <div className="notes-search">
      <Search size={14} aria-hidden="true" />
      <input ref={searchRef} type="search" placeholder="Search notes" aria-label="Search notes" value={query} maxLength={512}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); onQuery(''); } }} />
      {query && <button type="button" className="notes-search-clear" aria-label="Clear search" onClick={() => { onQuery(''); searchRef.current?.focus(); }}><X size={13} aria-hidden="true" /></button>}
    </div>
    {searching && <div className="notes-results" aria-label="Search results">
      {results.length === 0 ? <p className="notes-muted" role="status">No notes match “{text}”.</p>
        : <ul>{results.map((result) => <li key={result.id}>
          <button type="button" className={`notes-result${result.id === activeId ? ' active' : ''}`} onClick={() => onOpen(result.id)}>
            <span className="notes-result-title"><FileText size={14} aria-hidden="true" />{result.title || 'Untitled'}</span>
            {tree.parentById.has(result.id) && <span className="notes-result-path">{notePath(tree, result.id).map((note) => note.title).join(' / ')}</span>}
            {result.excerpt && <span className="notes-result-excerpt">{result.excerpt}</span>}
          </button>
        </li>)}</ul>}
    </div>}
    <NoteTree {...treeProps} hidden={hidden || searching} />
    {!searching && <p className="notes-sidebar-footer">
      New notes go in <strong>{tree.noteById.get(newNoteParent(tree, activeId))?.title || 'Untitled'}</strong> and appear on the mind map.
    </p>}
  </aside>;
}
