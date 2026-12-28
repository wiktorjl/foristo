import { useCallback, useRef, useState } from 'react';
import { nodeViewMode, rememberNodeViewMode } from './nodeViewMode.mjs';

// The view the open note is shown in (see NotePane). Each note opens as the
// settings say (see nodeViewMode.mjs) and then stays in the view chosen for it,
// whatever is written, until another note opens. setMode moves the focus into
// the note unless told not to; at is where to: 'start', or { line }. editMode is
// the view that writing returns to: the one last used, else the one new notes
// open in. edit() while writing only moves the focus.
export default function useNoteViewMode(node, settings) {
  const id = node?.id ?? null;
  const paneRef = useRef(null);
  const [view, setView] = useState(() => ({ id, mode: nodeViewMode(node, settings), chosen: null, focus: null }));
  let current = view;
  if (view.id !== id) {
    current = { ...view, id, mode: nodeViewMode(node, settings), focus: null };
    setView(current);
  }
  const setMode = useCallback((mode, { focus = true, at = null } = {}) => {
    paneRef.current?.keepPlace();
    setView((value) => ({ ...value, mode, chosen: mode === 'reading' ? value.chosen : mode, focus: focus ? { at } : null }));
    if (id) rememberNodeViewMode(id, mode);
  }, [id]);
  const editMode = current.mode !== 'reading' ? current.mode : current.chosen || settings.newNoteView;
  const edit = useCallback((at = null) => setMode(editMode, { at }), [setMode, editMode]);
  const toggleReading = useCallback(() => (current.mode === 'reading' ? edit() : setMode('reading')), [current.mode, edit, setMode]);
  return { mode: current.mode, focus: current.focus, setMode, edit, toggleReading, paneRef };
}
