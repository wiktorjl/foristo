import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { FileText, Square, SquareCheck } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';
import { outlineBranches } from '../utils/ideaBranches.mjs';
import { clipInHtml } from '../utils/ideaClipboard.mjs';
import { canRestoreIdeas } from '../utils/nodeContentUndo.mjs';
import { MAX_PASTED_TEXT } from '../utils/useIdeaClipboard';
import { outlineRows, parseTextOutline } from '../../shared/textOutline.mjs';
import './PasteTextDialog.css';

const MAX_SHOWN = 200;
const MAX_INDENT = 8;

function readOutline(text) {
  if (text.length > MAX_PASTED_TEXT) {
    return { ideas: [], rows: [], notices: [], problem: `This text is too long. Add at most ${MAX_PASTED_TEXT.toLocaleString()} characters at a time.` };
  }
  const { ideas, notices } = parseTextOutline(text);
  const rows = outlineRows(ideas);
  const { nodes, edges } = outlineBranches(ideas, { mapId: '' });
  return { ideas, rows, notices, problem: canRestoreIdeas([...nodes, ...edges]) ? ''
    : `This text has ${rows.length.toLocaleString()} ideas, which is too much to add in one step. Add a part of it at a time.` };
}

// Shows how text becomes branches before adding them. It is also the way to
// paste where a button may not read the clipboard: a text field always can.
export default function PasteTextDialog({ text: initialText, parentLabel, refused, onAdd, onPasteIdeas, onClose }) {
  const dialogRef = useRef(null);
  const textRef = useRef(null);
  const [text, setText] = useState(initialText);
  useDialogFocus(true, dialogRef, onClose, textRef);
  // Reading a long text must not hold up typing.
  const shownText = useDeferredValue(text);
  const { ideas, rows, notices, problem } = useMemo(() => readOutline(shownText), [shownText]);
  const levels = rows.reduce((most, { depth }) => Math.max(most, depth + 1), 0);
  const ready = rows.length > 0 && !problem && shownText === text;
  return <div className="confirm-modal-backdrop" onClick={onClose}>
    <form ref={dialogRef} className="confirm-modal paste-text-dialog" role="dialog" aria-modal="true" aria-labelledby="paste-text-title"
      aria-describedby="paste-text-help" tabIndex={-1} onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => { event.preventDefault(); if (ready && onAdd(ideas)) onClose(); }}>
      <h2 id="paste-text-title" className="confirm-modal-title">Paste text as branches</h2>
      <p id="paste-text-help" className="confirm-modal-desc">
        {refused && 'The browser does not let this button read the clipboard. Paste into the field instead. '}
        Indented lines, headings and lists become ideas under “{parentLabel}”. Text below a heading or list item becomes its notes.</p>
      <div className="paste-text-panes">
        <textarea ref={textRef} aria-label="Text to add" value={text} spellCheck={false}
          placeholder={'Launch plan\n  - Write the announcement\n  - Invite testers'}
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => {
            // Copied ideas keep their notes, files and formatting this way.
            const html = event.clipboardData.getData('text/html');
            if (!clipInHtml(html)) return;
            event.preventDefault();
            onClose();
            onPasteIdeas({ html, text: event.clipboardData.getData('text/plain') });
          }}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form.requestSubmit(); }} />
        <div className="paste-text-preview" role="region" aria-label="Preview" tabIndex={0}>
          {rows.length ? <ol>
            {rows.slice(0, MAX_SHOWN).map(({ idea, depth }, index) => <li key={index} style={{ '--depth': Math.min(depth, MAX_INDENT) }}>
              <span className="sr-only">Level {depth + 1}: </span>
              {idea.task && (idea.task.status === 'done' ? <SquareCheck size={13} aria-label="Done" /> : <Square size={13} aria-label="Task" />)}
              <span className="paste-text-label">{idea.label}</span>
              {idea.description && <FileText size={13} aria-label="Has notes" />}
            </li>)}
          </ol> : <p className="paste-text-empty">A preview of the branches appears here.</p>}
          {rows.length > MAX_SHOWN && <p className="paste-text-empty">And {(rows.length - MAX_SHOWN).toLocaleString()} more</p>}
        </div>
      </div>
      {notices.map((notice) => <p key={notice} className="confirm-modal-desc">{notice}</p>)}
      {problem && <p className="paste-text-problem" role="alert">{problem}</p>}
      <div className="confirm-modal-actions">
        <span className="paste-text-count" role="status">{rows.length > 0 && !problem
          && `${rows.length.toLocaleString()} ${rows.length === 1 ? 'idea' : 'ideas'}${levels > 1 ? ` in ${levels} levels` : ''}`}</span>
        <button type="button" className="confirm-btn cancel" onClick={onClose}>Cancel</button>
        <button type="submit" className="confirm-btn primary" disabled={!ready}>Add</button>
      </div>
    </form>
  </div>;
}
