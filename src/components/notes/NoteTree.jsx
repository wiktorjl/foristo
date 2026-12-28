import { memo, useEffect, useRef, useState } from 'react';
import { ChevronRight, Ellipsis, FilePlus, FileText, Folder, FolderInput, FolderOpen, Hash, Network, PenLine, Trash2 } from 'lucide-react';
import useKeyboardScope from '../../utils/useKeyboardScope';
import { MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import { canMoveNote, noteOutline } from '../../utils/noteTree.mjs';
import { isComposing } from '../../utils/composition.mjs';

// Folded headings are remembered by note, level and text.
const headingKey = (noteId, heading) => `${noteId}\u0000${heading.level}\u0000${heading.text}`;

// The project's ideas as folders and notes: an idea with ideas under it is a
// folder, and is a note itself. Clicking a row opens its note; the chevron
// shows what is inside a folder, or a note's headings. Every row has a menu,
// and rows drag into one another, as branches do on the mind map. headingText
// holds the text of the notes showing their headings. While search results show
// in its place the tree renders nothing but keeps its state, so folded headings
// stay folded. Memoized: its props change only when something it shows does.
export default memo(function NoteTree({ tree, expanded, headingText, activeId, unsavedIds, hidden, renaming, onOpen, onRevealHeading,
  onToggle, onToggleHeadings, onCreateNote, onRename, onRenamed, onMove, onMoveInto, onShowOnMap, onDelete }) {
  const [menuId, setMenuId] = useState(null);
  const menuRef = useRef(null);
  const navRef = useRef(null);
  const [dropTarget, setDropTarget] = useState(null);
  const dragIdRef = useRef(null);
  const [collapsedHeadings, setCollapsedHeadings] = useState(() => new Set());
  const outlineCacheRef = useRef(new Map());
  useKeyboardScope(Boolean(menuId), menuRef);

  useEffect(() => {
    if (!menuId) return undefined;
    const close = (event) => { if (!menuRef.current?.contains(event.target)) setMenuId(null); };
    const keyboard = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        const trigger = document.querySelector(`[data-menu-trigger="${CSS.escape(menuId)}"]`);
        setMenuId(null);
        trigger?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]') || [])];
      const position = items.indexOf(document.activeElement);
      event.preventDefault();
      items[(position + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', keyboard, true);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', keyboard, true); };
  }, [menuId]);

  // Scroll the open note's row into view once, when it was opened elsewhere.
  const scrolledToRef = useRef(null);
  useEffect(() => {
    if (hidden || scrolledToRef.current === activeId) return;
    const row = navRef.current?.querySelector('.notes-tree-row.active');
    if (!row) return;
    scrolledToRef.current = activeId;
    row.scrollIntoView({ block: 'nearest' });
  });

  if (hidden) return null;

  // Opening a note, or one of its headings, closes the menu.
  const open = (id) => { setMenuId(null); onOpen(id); };
  const choose = (action) => () => { setMenuId(null); action(); };

  const outlineFor = (id) => {
    const content = headingText.get(id);
    if (content === undefined) return null;
    const cached = outlineCacheRef.current.get(id);
    if (cached?.content === content) return cached.outline;
    const outline = noteOutline(content);
    outlineCacheRef.current.set(id, { content, outline });
    return outline;
  };
  const toggleHeading = (key) => setCollapsedHeadings((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const renderHeadings = (noteId, headings, depth) => headings.map((heading) => {
    const key = headingKey(noteId, heading);
    const isOpen = !collapsedHeadings.has(key);
    const nested = heading.children.length > 0;
    return <li key={heading.line}>
      <div className="notes-tree-row heading" style={{ '--depth': depth }}>
        {nested && <button type="button" className="notes-outline-toggle" aria-expanded={isOpen}
          aria-label={`${isOpen ? 'Collapse' : 'Expand'} heading ${heading.text}`} onClick={() => toggleHeading(key)}>
          <ChevronRight size={13} className={`notes-tree-chevron${isOpen ? ' open' : ''}`} aria-hidden="true" />
        </button>}
        <button type="button" className="notes-tree-item" title={heading.text} onClick={() => { setMenuId(null); onRevealHeading(noteId, heading.line); }}>
          <span className="notes-tree-chevron-space" aria-hidden="true" />
          <Hash size={13} aria-hidden="true" />
          <span className="notes-tree-label">{heading.text}</span>
        </button>
      </div>
      {nested && isOpen && <ul className="notes-tree-group">{renderHeadings(noteId, heading.children, depth + 1)}</ul>}
    </li>;
  });

  const renderOutline = (note, label, depth) => {
    const outline = outlineFor(note.id);
    if (!outline?.length) return <ul className="notes-tree-group"><li className="notes-tree-empty" style={{ '--depth': depth }}>No headings</li></ul>;
    return <ul className="notes-tree-group notes-outline" aria-label={`Headings in ${label}`}>{renderHeadings(note.id, outline, depth)}</ul>;
  };

  // Drag a note onto another to move it inside, or onto empty space to move it
  // directly under the project's root.
  const dropProps = (parentId) => ({
    onDragOver: (event) => {
      if (!canMoveNote(tree, dragIdRef.current, parentId)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      setDropTarget(parentId);
    },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); },
    onDrop: (event) => {
      const id = dragIdRef.current;
      setDropTarget(null);
      if (!canMoveNote(tree, id, parentId)) return;
      event.preventDefault();
      event.stopPropagation();
      dragIdRef.current = null;
      onMoveInto(id, parentId);
    }
  });
  const dragProps = (id, label) => ({
    draggable: renaming !== id && id !== tree.rootId,
    onDragStart: (event) => {
      dragIdRef.current = id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', label);
    },
    onDragEnd: () => { dragIdRef.current = null; setDropTarget(null); }
  });

  const renderMenu = (id, label, { isFolder, headings }) => menuId === id && <div ref={menuRef} className="notes-menu" role="menu"
    aria-label={`Actions for ${label}`} data-shortcut-scope="popover">
    <button type="button" role="menuitem" onClick={choose(() => onCreateNote(id))}><FilePlus size={14} aria-hidden="true" />New note inside</button>
    <button type="button" role="menuitem" onClick={choose(() => onRename(id))}><PenLine size={14} aria-hidden="true" />Rename</button>
    {isFolder && <button type="button" role="menuitem" onClick={choose(() => onToggleHeadings(id))}><Hash size={14} aria-hidden="true" />{headings ? 'Hide headings' : 'Show headings'}</button>}
    <button type="button" role="menuitem" onClick={choose(() => onShowOnMap(id))}><Network size={14} aria-hidden="true" />Show on mind map</button>
    {id !== tree.rootId && <>
      <button type="button" role="menuitem" onClick={choose(() => onMove(id))}><FolderInput size={14} aria-hidden="true" />Move to…</button>
      <button type="button" role="menuitem" className="danger" onClick={choose(() => onDelete(id))}><Trash2 size={14} aria-hidden="true" />Delete</button>
    </>}
  </div>;

  const renderNote = (note, depth) => {
    const { id } = note;
    const label = note.title || 'Untitled';
    const inside = tree.childrenById.get(id);
    const isFolder = Boolean(inside);
    const isOpen = expanded.has(id);
    const headings = headingText.has(id);
    const toggleLabel = isFolder ? `${isOpen ? 'Collapse' : 'Expand'} ${label}` : `${isOpen ? 'Hide' : 'Show'} headings in ${label}`;
    const Icon = !isFolder ? FileText : isOpen ? FolderOpen : Folder;
    return <li key={id}>
      <div className={`notes-tree-row note${isFolder ? ' folder' : ''}${id === activeId ? ' active' : ''}${dropTarget === id ? ' drop-target' : ''}`}
        style={{ '--depth': depth }} {...dragProps(id, label)} {...dropProps(id)}>
        {renaming === id ? <RenameInput key={id} initial={label} onDone={(value) => onRenamed(id, value)} /> : <>
          <button type="button" className="notes-outline-toggle" aria-expanded={isOpen} aria-label={toggleLabel}
            title={isFolder ? undefined : isOpen ? 'Hide headings' : 'Show headings'} onClick={() => onToggle(id)}>
            <ChevronRight size={13} className={`notes-tree-chevron${isOpen ? ' open' : ''}`} aria-hidden="true" />
          </button>
          <button type="button" className="notes-tree-item" title={label} aria-current={id === activeId ? 'page' : undefined} onClick={() => open(id)}>
            <span className="notes-tree-chevron-space" aria-hidden="true" />
            <Icon size={15} aria-hidden="true" />
            <span className="notes-tree-label">{label}</span>
            {unsavedIds.has(id) && <span className="notes-unsaved-dot" title="Unsaved changes" aria-label="Unsaved changes" />}
          </button>
        </>}
        <button type="button" className="notes-tree-more" aria-label={`Actions for note ${label}`} aria-haspopup="menu"
          aria-expanded={menuId === id} data-menu-trigger={id}
          onClick={() => setMenuId(menuId === id ? null : id)}><Ellipsis size={15} aria-hidden="true" /></button>
        {renderMenu(id, label, { isFolder, headings })}
      </div>
      {headings && renderOutline(note, label, depth + 1)}
      {isFolder && isOpen && <ul className="notes-tree-group" aria-label={`Notes in ${label}`}>{inside.map((child) => renderNote(child, depth + 1))}</ul>}
    </li>;
  };

  return <nav ref={navRef} className="notes-tree" aria-label="Folders and notes" {...dropProps(tree.rootId)}>
    <ul>{tree.roots.map((note) => renderNote(note, 0))}</ul>
  </nav>;
});

// Renames in place. onDone gets the new title, or null when cancelled or empty.
function RenameInput({ initial, onDone }) {
  const [value, setValue] = useState(initial);
  const doneRef = useRef(false);
  const finish = (result) => { if (doneRef.current) return; doneRef.current = true; onDone(result); };
  return <input className="notes-rename-input" aria-label="Note title" value={value} maxLength={MAX_IDEA_LABEL_LENGTH} autoFocus
    onFocus={(event) => event.target.select()}
    onChange={(event) => setValue(event.target.value)}
    onBlur={() => finish(value.trim() || null)}
    onKeyDown={(event) => {
      if (isComposing(event)) return;
      if (event.key === 'Enter') { event.preventDefault(); finish(value.trim() || null); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(null); }
    }} />;
}
