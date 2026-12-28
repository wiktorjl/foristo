import { Suspense, forwardRef, lazy, useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { MarkdownRenderer } from '../../utils/markdown.jsx';
import './NotePane.css';

const MarkdownEditor = lazy(() => import('./MarkdownEditor'));

// Live preview is where people start who have never met Markdown.
const PLACEHOLDERS = {
  live: 'Start writing…',
  source: 'Start writing… Markdown works: # heading, **bold**, - list, [[link]], or paste an image. Write @ai and a request on a line to have AI edit.'
};

// The text of a note, written or read: the one place notes are edited, used by
// Notes and by idea details. view comes from useNoteViewMode. Changing between
// the editor and Reading keeps the place in the text, and the editor stays
// loaded while reading, so its cursor and undo are there on return. Whatever
// scrolls the pane carries data-note-scroller. The other props are the
// editor's (see MarkdownEditor).
const NotePane = forwardRef(function NotePane({
  noteId, value, view, editorRef, readerRef, links, mapId, onToggleTaskLine, hostClassName = '', readerClassName = '', readerTestId, ...editorProps
}, ref) {
  const { mode, focus, edit } = view;
  const reading = mode === 'reading';
  const editor = useRef(null);
  const reader = useRef(null);
  const pendingFocus = useRef(null);
  // The place kept while the view changes, and where Reading was entered.
  const place = useRef(null);
  const enteredAt = useRef(null);
  const latest = useRef(null);
  latest.current = { reading, noteId };

  const setEditor = useCallback((instance) => {
    editor.current = instance;
    if (typeof editorRef === 'function') editorRef(instance);
    else if (editorRef) editorRef.current = instance;
    if (!instance || !pendingFocus.current) return;
    focusEditor(instance, pendingFocus.current.at);
    pendingFocus.current = null;
  }, [editorRef]);
  const setReader = useCallback((element) => {
    reader.current = element;
    if (readerRef) readerRef.current = element;
  }, [readerRef]);

  // The line at the top of the pane, or null while the text's start is in view.
  const topLine = () => {
    const scroller = reader.current?.closest('[data-note-scroller]');
    if (!scroller) return null;
    const top = scroller.getBoundingClientRect().top;
    if (latest.current.reading) {
      if (reader.current.getBoundingClientRect().top >= top) return null;
      const passed = [...reader.current.querySelectorAll('[data-line]')].filter((element) => element.getBoundingClientRect().top <= top + 1);
      return passed.length ? Number(passed[passed.length - 1].dataset.line) : null;
    }
    const content = editor.current?.view()?.contentDOM;
    return !content || content.getBoundingClientRect().top >= top ? null : editor.current.lineAtHeight(top + 1);
  };
  const scrollReaderTo = (line, margin = 0) => {
    const scroller = reader.current?.closest('[data-note-scroller]');
    const elements = [...(reader.current?.querySelectorAll('[data-line]') || [])];
    const target = elements.filter((element) => Number(element.dataset.line) <= line).pop() || elements[0];
    if (scroller && target) scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - margin;
    return target;
  };

  useImperativeHandle(ref, () => ({
    // Called before the view changes, while the old one is still on screen.
    keepPlace: () => {
      place.current = { line: topLine(), scrollTop: reader.current?.closest('[data-note-scroller]')?.scrollTop ?? 0, wasReading: latest.current.reading };
    },
    // Shows a 0-based line with the focus on it, such as a heading. False while
    // the editor is still loading.
    revealLine: (line) => {
      if (!latest.current.reading) {
        editor.current?.revealLine(line);
        return Boolean(editor.current);
      }
      const headings = [...(reader.current?.querySelectorAll('.md-heading[data-line]') || [])];
      const heading = headings.find((element) => Number(element.dataset.line) === line);
      const target = heading || scrollReaderTo(line, 24);
      if (heading) heading.scrollIntoView({ block: 'start' });
      target?.setAttribute('tabindex', '-1');
      target?.focus({ preventScroll: true });
      return true;
    }
  }));

  useLayoutEffect(() => { place.current = null; enteredAt.current = null; pendingFocus.current = null; }, [noteId]);

  useLayoutEffect(() => {
    const kept = place.current;
    place.current = null;
    const scroller = reader.current?.closest('[data-note-scroller]');
    if (!kept || !scroller) return;
    if (kept.line === null) scroller.scrollTop = kept.scrollTop;
    else if (reading) scrollReaderTo(kept.line);
    // Reading on moves the cursor along, so typing goes on at the text in view;
    // otherwise it stays where it was.
    const moved = kept.wasReading && !reading && kept.line !== enteredAt.current;
    if (reading) enteredAt.current = topLine();
    else if (kept.line !== null) editor.current?.scrollToLine(kept.line, moved);
    else if (moved) editor.current?.setSelection(0);
  }, [mode, reading]);

  useLayoutEffect(() => {
    if (!focus) return;
    if (reading) reader.current?.focus({ preventScroll: true });
    else if (editor.current) focusEditor(editor.current, focus.at);
    else pendingFocus.current = focus;
  }, [focus, reading]);

  const editAt = (event) => {
    if (event.target.closest('a, button, input, label, summary')) return;
    const line = event.target.closest('[data-line]')?.dataset.line;
    edit(line === undefined ? null : { line: Number(line) });
  };

  return <>
    <div className={`note-pane-editor ${hostClassName}`} hidden={reading}>
      <Suspense fallback={<div className="note-pane-loading" role="status">Opening editor…</div>}>
        <MarkdownEditor placeholder={mode === 'source' ? PLACEHOLDERS.source : PLACEHOLDERS.live} {...editorProps} ref={setEditor} key={noteId} value={value} links={links} mapId={mapId}
          mode={mode === 'source' ? 'source' : 'live'} />
      </Suspense>
    </div>
    <div ref={setReader} className={`note-pane-reader ${readerClassName}`} data-testid={readerTestId} role="group" aria-label="Notes preview"
      tabIndex={0} hidden={!reading} title="Double-click or press Enter to edit" onDoubleClick={editAt}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        edit();
      }}>
      {reading && <MarkdownRenderer content={value} onToggleTaskLine={onToggleTaskLine} links={links} mapId={mapId} enlargeImages />}
    </div>
  </>;
});

function focusEditor(editor, at) {
  if (at?.line === undefined) editor.focus(at === 'start' ? 'start' : undefined);
  else editor.focusLine(at.line);
}

export default NotePane;
