import { forwardRef, memo, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import NotePane from './NotePane';
import { toggleTaskLine } from '../../utils/markdownSyntax.mjs';
import useStableCallbacks from '../../utils/useStableCallbacks';
import { MAX_IDEA_DESCRIPTION_LENGTH, MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import { isComposing } from '../../utils/composition.mjs';

// The open note: its title and edit time, its text in the editor or rendered
// for reading, backlinks, and its length, counted from settledContent, which
// follows typing at a short distance. links lets wikilinks open notes and tags
// search them (see livePreview's noteLinks).
export default function NoteView({
  note,
  mapId,
  view,
  settledContent,
  editorRef,
  titleRef,
  readerRef,
  links,
  wikiNotes,
  backlinks = [],
  onOpenBacklink,
  onImageFiles,
  ai,
  onEditTitle,
  onEditContent
}) {
  const noteActions = useStableCallbacks({
    toggleTaskLine: (line, checked) => onEditContent(toggleTaskLine(note.content, line, checked))
  });
  return <>
    <div className={`note-body mode-${view.mode}`} data-note-scroller>
      <div className="note-heading">
        <NoteTitle ref={titleRef} key={note.id} value={note.title}
          onChange={onEditTitle} onEnter={() => view.edit('start')} />
        {note.updated_at && <p className="note-last-edited">
          Last edited <time dateTime={note.updated_at}>
            {new Date(note.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}
          </time>
        </p>}
      </div>
      <NotePane ref={view.paneRef} noteId={note.id} value={note.content} view={view} editorRef={editorRef} readerRef={readerRef}
        links={links} mapId={mapId} onToggleTaskLine={noteActions.toggleTaskLine}
        readerClassName="note-reader" readerTestId="note-reader"
        wikiNotes={wikiNotes} excludeWikiId={note.id} onImageFiles={onImageFiles} ai={ai}
        maxLength={MAX_IDEA_DESCRIPTION_LENGTH} label={`${note.title || 'Untitled'} (Markdown)`} onChange={onEditContent} />
    </div>
    <NoteFooter content={settledContent} backlinks={backlinks} onOpenBacklink={onOpenBacklink} />
  </>;
}

const NoteFooter = memo(function NoteFooter({ content, backlinks, onOpenBacklink }) {
  const words = useMemo(() => (content.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length, [content]);
  return <footer className="note-footer" aria-label="Note details">
    {backlinks.length > 0 && <div className="note-backlinks" aria-label="Backlinks">
      <span className="note-backlinks-label">Linked from</span>
      {backlinks.map((item) => (
        <button key={item.id} type="button" className="note-backlink-chip" onClick={() => onOpenBacklink?.(item.id)}>
          <Link2 size={11} aria-hidden="true" />
          <span>{item.title}{item.headings.length > 0 && <small> to {item.headings.join(', ')}</small>}</span>
        </button>
      ))}
    </div>}
    <div className="note-footer-counts">
      <span>{words.toLocaleString()} words</span>
      <span>{content.length.toLocaleString()} characters</span>
    </div>
  </footer>;
});

// The inline title above the note, as in Obsidian; it is the idea's name on the
// map. While focused it keeps what is typed, and leaving it blank names the
// note "Untitled"; otherwise it shows the idea's current name.
const NoteTitle = forwardRef(function NoteTitle({ value, onChange, onEnter }, ref) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(value);
  return <input ref={ref} type="text" className="note-title-input" aria-label="Note title" maxLength={MAX_IDEA_LABEL_LENGTH}
    placeholder="Untitled" value={focused ? draft : (value === 'Untitled' ? '' : value)}
    onFocus={() => { setDraft(value === 'Untitled' ? '' : value); setFocused(true); }}
    onBlur={() => { setFocused(false); if (!value.trim()) onChange('Untitled'); }}
    onChange={(event) => { setDraft(event.target.value); onChange(event.target.value); }}
    onKeyDown={(event) => {
      if (isComposing(event)) return;
      if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); onEnter(); }
    }} />;
});
