import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Check, RotateCcw, Sparkles, Square, Trash2, X } from 'lucide-react';
import { api, getStoredToken } from '../../utils/api';
import useDialogFocus from '../../utils/useDialogFocus';
import { MarkdownRenderer } from '../../utils/markdown.jsx';
import { AI_LEVELS, chatRequest, readAIResponse, readsWholeNote } from '../../utils/noteAI.mjs';
import useAIReady from '../../utils/useAIReady';
import { isComposing } from '../../utils/composition.mjs';

const SUGGESTIONS = ['Summarize this note', 'Fix spelling and grammar', 'Make it more concise', 'Continue writing'];
let nextMessageId = 1;

// The AI chat beside a note. The conversation is about the open note, which
// goes with every message; replies can edit the note, as one undoable change
// each. thread and onThread keep the conversation per note while the notes
// workspace is open. context() captures the document and selection at send
// time. applyEdits(edits, original) returns { changed, canUndo, undo }.
export default function NoteAIPanel({ mobile, noteTitle, thread, onThread, level, onLevel, context, applyEdits, onClose, onSetUpAI }) {
  const [messages, setMessages] = useState(thread);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const ready = useAIReady(level);
  const [, setTick] = useState(0);
  const attemptRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => { onThread(messages); }, [messages, onThread]);
  useEffect(() => () => attemptRef.current?.controller.abort(), []);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, pending]);

  // The composer grows with its text, up to a few lines.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [draft]);

  async function send(text) {
    const message = text.trim();
    if (!message || pending) return;
    const original = context();
    const { doc, selection, from } = original;
    const history = messages.filter((item) => item.role !== 'error').map((item) => ({
      role: item.role,
      content: item.role === 'assistant' && item.edit ? `${item.content}\n\n(I edited the note: ${item.edit.count} ${item.edit.count === 1 ? 'change' : 'changes'}.)` : item.content
    }));
    const attempt = { controller: new AbortController(), session: getStoredToken() };
    attemptRef.current = attempt;
    setDraft('');
    setMessages((list) => [...list, { id: nextMessageId++, role: 'user', content: message, selection: selection.trim() ? selection : '' }]);
    setPending(true);
    try {
      const request = chatRequest({ doc, title: noteTitle, history, message, selection, from, level });
      const response = await api.requestAI(request, { signal: attempt.controller.signal });
      if (attemptRef.current !== attempt || getStoredToken() !== attempt.session) return;
      const reply = readAIResponse(response);
      let edit = null;
      let editError = '';
      if (reply.edits.length) {
        try {
          const result = applyEdits(reply.edits, original);
          if (result.changed) edit = { count: reply.edits.length, result };
        } catch (error) { editError = error.message; }
      }
      const content = reply.reply || (edit ? 'Done.' : editError ? '' : 'I had nothing to add. Try rephrasing your request.');
      setMessages((list) => [...list, { id: nextMessageId++, role: 'assistant', content, edit, editError, partial: !readsWholeNote(request, doc) }]);
    } catch (error) {
      if (attemptRef.current !== attempt || attempt.controller.signal.aborted) return;
      setMessages((list) => [...list, { id: nextMessageId++, role: 'error', content: error.message, retry: message, setup: error.code === 'AI_SETUP' }]);
    } finally {
      original.release?.();
      if (attemptRef.current === attempt) {
        attemptRef.current = null;
        setPending(false);
      }
    }
  }

  const stop = () => {
    attemptRef.current?.controller.abort();
    attemptRef.current = null;
    setPending(false);
  };

  const undo = (item) => {
    if (item.edit.result.undo()) setMessages((list) => list.map((entry) => entry.id === item.id ? { ...entry, undone: true } : entry));
    else setTick((value) => value + 1);
  };

  const onKeyDown = (event) => {
    if (isComposing(event)) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send(draft);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (pending) stop(); else onClose();
    }
  };

  useDialogFocus(mobile, panelRef, pending ? stop : onClose, inputRef);
  return <aside ref={panelRef} className="notes-ai-panel" aria-label="AI assistant">
    <header className="notes-ai-header">
      <Sparkles size={14} aria-hidden="true" className="notes-ai-glyph" />
      <h2>AI</h2>
      <span className="notes-ai-subject" title={noteTitle || 'Untitled'}>{noteTitle || 'Untitled'}</span>
      {messages.length > 0 && <button type="button" className="notes-ai-icon" aria-label="Clear conversation" title="Clear conversation"
        disabled={pending} onClick={() => setMessages([])}><Trash2 size={14} aria-hidden="true" /></button>}
      <button type="button" className="notes-ai-icon" aria-label="Close AI assistant" title="Close (Esc)" onClick={onClose}>
        <X size={15} aria-hidden="true" />
      </button>
    </header>

    <div ref={listRef} className="notes-ai-messages" role="log" aria-live="polite" aria-label="Conversation">
      {ready === false && <div className="notes-ai-setup">
        <p>Choose a model and add its key before asking AI.</p>
        <button type="button" onClick={() => onSetUpAI(level)}>Set up AI models</button>
      </div>}
      {!messages.length && <div className="notes-ai-empty">
        <p>Ask about this note, or tell AI what to change. Edits apply directly and can be undone.</p>
        <div className="notes-ai-suggestions">
          {SUGGESTIONS.map((text) => <button key={text} type="button" disabled={pending} onClick={() => send(text)}>{text}</button>)}
        </div>
        <p className="notes-ai-tip">Tip: in the note, write <code>@ai</code> and an instruction on its own line, then press Enter.</p>
      </div>}
      {messages.map((item) => item.role === 'user'
        ? <div key={item.id} className="notes-ai-message user">
          {item.selection && <span className="notes-ai-quote" title={item.selection}>“{item.selection.replace(/\s+/g, ' ').slice(0, 80)}{item.selection.length > 80 ? '…' : ''}”</span>}
          <p>{item.content}</p>
        </div>
        : item.role === 'error'
          ? <div key={item.id} className="notes-ai-message error" role="alert">
            <p>{item.content}</p>
            <button type="button" className="notes-ai-link" disabled={pending} onClick={() => send(item.retry)}>Try again</button>
            {item.setup && <> <button type="button" className="notes-ai-link" onClick={() => onSetUpAI(level)}>Set up AI models</button></>}
          </div>
          : <div key={item.id} className="notes-ai-message assistant">
            {item.content && <MarkdownRenderer content={item.content} />}
            {item.edit && <div className={`notes-ai-edit${item.undone ? ' undone' : ''}`}>
              {item.undone ? <RotateCcw size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
              <span>{item.undone ? 'Change undone' : `Edited the note · ${item.edit.count} ${item.edit.count === 1 ? 'change' : 'changes'}`}</span>
              {!item.undone && item.edit.result.canUndo() && <button type="button" className="notes-ai-link" onClick={() => undo(item)}>Undo</button>}
            </div>}
            {item.partial && <p className="notes-ai-partial">This note is long. AI read only the part around your cursor or selection.</p>}
            {item.editError && <p className="notes-ai-edit-error" role="alert">{item.editError}</p>}
          </div>)}
      {pending && <div className="notes-ai-message assistant pending" role="status">
        <span className="notes-ai-dots" aria-hidden="true"><i /><i /><i /></span><span className="sr-only">AI is working…</span>
      </div>}
    </div>

    <form className="notes-ai-composer" onSubmit={(event) => { event.preventDefault(); send(draft); }}>
      <textarea ref={inputRef} rows={1} value={draft} maxLength={4000} aria-label="Message AI"
        placeholder="Ask or tell AI what to change…" onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} />
      <div className="notes-ai-composer-bar">
        <label className="notes-ai-level">
          <span className="sr-only">AI model</span>
          <select value={level} onChange={(event) => onLevel(event.target.value)} title="Which of your AI models answers">
            {AI_LEVELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <span className="notes-ai-hint">Selected text is included</span>
        {/* Keys keep these two buttons apart: reusing one element would let the click on Stop submit. */}
        {pending
          ? <button key="stop" type="button" className="notes-ai-send" aria-label="Stop" title="Stop" onClick={stop}><Square size={11} aria-hidden="true" /></button>
          : <button key="send" type="submit" className="notes-ai-send" aria-label="Send" title="Send (Enter)" disabled={!draft.trim()}><ArrowUp size={14} aria-hidden="true" /></button>}
      </div>
    </form>
  </aside>;
}
