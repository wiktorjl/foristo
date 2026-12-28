import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, MessageCircle, PanelRightClose, Square } from 'lucide-react';
import { api, getStoredToken } from '../utils/api';
import { randomId } from '../utils/randomId.mjs';
import { askLena, proposalMemory } from '../utils/lena.mjs';
import { sliceText } from '../utils/sliceText.mjs';
import useAIReady from '../utils/useAIReady';
import AIActivityIndicator from './AIActivityIndicator';
import LenaMessage from './LenaMessage';
import { WebSearchRequest } from './LenaWebSearch';
import './LenaPanel.css';
import { isComposing } from '../utils/composition.mjs';

const THINKING = 'Thinking…';

export default function LenaPanel({ open, onOpen, onClose, map, nodes, edges, selected, view, canvas, onApply, onSetup }) {
  const [thread, setThread] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(null);
  const launcher = useRef(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const ready = useAIReady('simple');
  const webReady = useAIReady('webSearch');
  // The web search waiting for an answer: { query, answer(allowed) }.
  const [webRequest, setWebRequest] = useState(null);
  const lifetime = useRef(null);
  // The question being answered: { controller, thread, prompt }.
  const question = useRef(null);
  const input = useRef(null);
  const log = useRef(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => { controller.abort(); question.current?.controller.abort(); };
  }, []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [thread, open, busy, webRequest]);

  function session({ signal } = lifetime.current) {
    const token = getStoredToken();
    return { signal, check() {
      signal.throwIfAborted();
      if (getStoredToken() !== token) throw new Error('Your session changed. Reopen Lena to continue.');
    } };
  }
  // Resolves to the user's answer. Stopping the question withdraws the request.
  async function confirmSearch(query, { signal, check }) {
    let withdraw;
    try {
      return await new Promise((resolve, reject) => {
        withdraw = () => reject(signal.reason);
        signal.addEventListener('abort', withdraw);
        setWebRequest({ query, answer: resolve });
      }).then(allowed => { check(); return allowed; });
    } finally {
      signal.removeEventListener('abort', withdraw);
      setWebRequest(null);
    }
  }
  async function send(prompt, history, fromComposer = false) {
    if (!prompt || busy || ready === false) return;
    const asked = { controller: new AbortController(), thread, prompt };
    question.current = asked;
    const active = session(asked.controller);
    if (fromComposer) setDraft('');
    setNotice('');
    setEditing(null);
    setError('');
    setBusy(THINKING);
    setThread([...history, { id: randomId(), role: 'user', content: prompt }]);
    try {
      const response = await fetch('./SOULD.md', { signal: active.signal, cache: 'no-cache' });
      if (!response.ok) throw new Error('Could not load SOULD.md.');
      const soul = await response.text();
      active.check();
      const messages = history.slice(-10).map(({ role, content, proposals }) => ({ role,
        content: proposals?.length ? [sliceText(content, 0, 1000), ...proposals.map(proposal => sliceText(proposalMemory(proposal), 0, Math.max(300, Math.floor(1000 / proposals.length))))].join('\n')
          : sliceText(content, 0, 1400) }));
      const reply = await askLena({ api, soul, map, nodes, edges, view, selected,
        canvas: canvas.describe(), setView: canvas.setView,
        prompt, messages, signal: active.signal, check: active.check,
        confirmSearch: webReady ? query => confirmSearch(query, active) : undefined });
      active.check();
      setThread(previous => [...previous, { ...reply, proposals: reply.proposals.map(proposal => ({ ...proposal, id: randomId() })), id: randomId() }]);
    } catch (err) {
      if (!active.signal.aborted) { setError(err.message); if (fromComposer) setDraft(value => value || prompt); }
    } finally { if (question.current === asked) { question.current = null; setBusy(''); } }
  }
  // Ends the lookups for the current question and puts the conversation back as
  // it was before it, with the question in the message box.
  function stop() {
    const asked = question.current;
    if (!asked) return;
    question.current = null;
    asked.controller.abort();
    setThread(asked.thread);
    setDraft(value => value || asked.prompt);
    setBusy('');
    setNotice('Stopped. Nothing was changed.');
    input.current?.focus();
  }
  function mark(proposalId, status) {
    setThread(previous => previous.map(m => m.proposals?.some(({ id }) => id === proposalId)
      ? { ...m, proposals: m.proposals.map(proposal => proposal.id === proposalId ? { ...proposal, status } : proposal) } : m));
  }
  async function approve(proposal) {
    if (busy || proposal.status) return;
    const active = session();
    setBusy('Saving…');
    setError('');
    try {
      await onApply(proposal);
      mark(proposal.id, 'Applied');
    } catch (err) { if (!active.signal.aborted) setError(err.message); }
    finally { if (!active.signal.aborted) setBusy(''); }
  }
  if (!open) return <button ref={launcher} className="lena-launcher" aria-label="Lena, AI chat" aria-expanded={false} title="Ask Lena, the AI assistant, about this project" onClick={onOpen}>
    <MessageCircle size={17} aria-hidden="true"/><span>Lena</span><small>AI chat</small>
  </button>;
  function close() {
    stop();
    onClose();
    requestAnimationFrame(() => launcher.current?.focus());
  }
  return <aside className="lena-panel" aria-label="Lena project chat" onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Escape') { if (question.current) stop(); else close(); }
  }}>
    <header><span className="lena-symbol" aria-hidden="true"><MessageCircle size={20}/></span><div className="lena-heading"><h2>Lena</h2><small>{map.title}</small></div>
      <button aria-label="Collapse Lena" title="Collapse Lena" onClick={close}><PanelRightClose size={18} /></button></header>
    <div className="lena-log" ref={log} role="log">
      {ready === false && <div className="lena-setup">
        <p>Lena needs the Simple AI model. Choose one and add its API key if it needs one.</p>
        <button onClick={onSetup}>Set up AI models</button>
      </div>}
      {!thread.length && <div className="lena-empty">
        <p>What would you like to work on?</p>
        {['Summarize this project', 'Suggest next steps'].map(prompt => <button key={prompt} onClick={() => {
          setDraft(prompt);
          input.current?.focus();
        }}>{prompt}</button>)}
      </div>}
      {thread.map((message, i) => <LenaMessage key={message.id} message={message} busy={Boolean(busy)} editing={editing === i}
        onEdit={() => setEditing(i)} onCancel={() => setEditing(null)} onResend={text => send(text, thread.slice(0, i))}
        onRegenerate={message.role === 'assistant' && i === thread.length - 1 && !message.proposals.some(({ status }) => status)
          ? () => send(thread[i - 1].content, thread.slice(0, i - 1)) : null}
        onApprove={approve} onReject={({ id }) => mark(id, 'Rejected')} />)}
      {webRequest && <WebSearchRequest query={webRequest.query} onAnswer={webRequest.answer} />}
      {busy && !webRequest && <div className="lena-progress" role="status"><Loader2 size={14} className="ai-spinner" />{busy}</div>}
    </div>
    {!busy && <AIActivityIndicator />}
    {notice && <div className="lena-notice" role="status">{notice}</div>}
    {error && <div role="alert">{error} <button onClick={onSetup}>AI settings</button></div>}
    <form className="lena-composer" onSubmit={event => { event.preventDefault(); send(draft.trim(), thread, true); }}><textarea ref={input} rows={2} aria-label="Message Lena" placeholder="Message Lena…" maxLength={4000}
      value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !isComposing(e)) { e.preventDefault(); e.currentTarget.form.requestSubmit(); }
      }} />{/* Keys keep these two buttons apart: reusing one element would let the click on Stop submit. */}
      {busy === THINKING
        ? <button key="stop" type="button" aria-label="Stop Lena" title="Stop" onClick={stop}><Square size={14} /></button>
        : <button key="send" type="submit" aria-label="Send to Lena" disabled={busy || ready === false || !draft.trim()}><ArrowUp size={18} /></button>}</form>
  </aside>;
}
