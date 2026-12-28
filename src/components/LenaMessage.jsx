import { useEffect, useRef, useState } from 'react';
import { MarkdownRenderer } from '../utils/markdown.jsx';
import { Check, Copy, Pencil, RotateCcw } from 'lucide-react';
import { WebSearches } from './LenaWebSearch';
import LenaProposal, { proposalText } from './LenaProposal';

async function copyText(text) {
  try {
    if (navigator.clipboard) return await navigator.clipboard.writeText(text);
  } catch { /* A browser may refuse the clipboard here; copy the older way. */ }
  const field = document.createElement('textarea');
  const active = document.activeElement;
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus();
  }
}

export default function LenaMessage({ message, busy, editing, onEdit, onCancel, onResend, onRegenerate, onApprove, onReject }) {
  const [revised, setRevised] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await copyText([message.content, ...(message.proposals || []).map(proposalText)].join('\n\n'));
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Select the text to copy it.');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopyStatus(''), 2500);
  }
  const user = message.role === 'user';
  return <article className={user ? 'lena-message from-user' : 'lena-message from-lena'}>
    <strong className="lena-author">{user ? 'You' : 'Lena'}</strong>
    {editing ? <form className="lena-revision" onSubmit={event => { event.preventDefault(); onResend(revised.trim()); }}>
      <textarea aria-label="Edit your message" autoFocus value={revised} maxLength={4000} onChange={event => setRevised(event.target.value)} />
      <small>Resending replaces the conversation from here. Previously approved project changes stay saved.</small>
      <div><button type="submit" disabled={busy || !revised.trim()}>Save and resend</button> <button type="button" onClick={onCancel}>Cancel</button></div>
    </form> : user ? <p>{message.content}</p> : <div className="lena-response"><MarkdownRenderer content={message.content}/></div>}
    {message.webSearches?.length > 0 && <WebSearches searches={message.webSearches} />}
    {message.partlyRead?.length > 0 && <small className="lena-partial">Read only in part: {message.partlyRead.join(', ')}</small>}
    {message.proposals?.map(proposal => <LenaProposal key={proposal.id} proposal={proposal} busy={busy}
      onApprove={() => onApprove(proposal)} onReject={() => onReject(proposal)} />)}
    {!editing && <div className="lena-actions">
      <button aria-label="Copy message" title="Copy message" onClick={copy}>{copyStatus === 'Copied' ? <Check size={14}/> : <Copy size={14}/>}</button>
      {user && <button aria-label="Edit message" title="Edit message" disabled={busy} onClick={() => { setRevised(message.content); onEdit(); }}><Pencil size={14}/></button>}
      {onRegenerate && <button aria-label="Regenerate reply" title="Regenerate reply" disabled={busy} onClick={onRegenerate}><RotateCcw size={14}/></button>}
      <small role="status">{copyStatus}</small>
    </div>}
  </article>;
}
