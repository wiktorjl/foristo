import { useEffect, useRef, useState } from 'react';
import { Loader2, Wand2, X } from 'lucide-react';
import { api, getStoredToken } from '../utils/api';
import { buildNodeAISystemPrompt } from '../utils/nodeAI.mjs';
import { sliceText } from '../utils/sliceText.mjs';
import useAIReady from '../utils/useAIReady';
import { MAX_IDEA_DESCRIPTION_LENGTH } from '../../shared/ideaFields.mjs';

const MAX_NOTES = MAX_IDEA_DESCRIPTION_LENGTH;

function cancel(attempt) {
  if (!attempt) return;
  attempt.cancelled = true;
  attempt.controller.abort();
}

export default function NodeAIPrompt({ node, nodes, edges, onGenerate, onCancel, onSetUpAI }) {
  const [prompt, setPrompt] = useState(node.label || '');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const ready = useAIReady('simple');
  const attemptRef = useRef(null);
  const mountedRef = useRef(false);
  const latestDescription = useRef(node.description || '');
  latestDescription.current = node.description || '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancel(attemptRef.current);
    };
  }, []);

  const current = (attempt) => mountedRef.current && attemptRef.current === attempt
    && !attempt.cancelled && getStoredToken() === attempt.session;

  async function generate(event) {
    event.preventDefault();
    const value = prompt.trim();
    if (!value || generating || ready === false) return;
    cancel(attemptRef.current);
    const attempt = {
      cancelled: false,
      controller: new AbortController(),
      session: getStoredToken(),
      originalDescription: latestDescription.current
    };
    attemptRef.current = attempt;
    setError('');
    setGenerating(true);
    try {
      const response = await api.requestAI({
        type: 'llm',
        level: 'simple',
        systemPrompt: buildNodeAISystemPrompt(node, nodes, edges),
        prompt: value,
        label: sliceText(`Generate notes: ${node.label || 'Untitled idea'}`, 0, 120)
      }, { signal: attempt.controller.signal });
      if (!current(attempt)) return;
      if (['length', 'content_filter'].includes(response.finishReason)) {
        throw new Error('The AI response was incomplete, so your notes were not changed. Review AI request history, then ask for a shorter or different answer.');
      }
      const description = response.text.trim();
      if (!description) throw new Error('The AI returned an empty response. Try rephrasing your prompt.');
      if (description.length > MAX_NOTES) throw new Error(`The AI response exceeds ${MAX_NOTES.toLocaleString()} characters. Ask for a shorter answer and try again.`);
      if (latestDescription.current !== attempt.originalDescription) {
        setError('Your notes changed while the AI was working, so the response was not applied. The response remains available in AI request history.');
        setGenerating(false);
        return;
      }
      onGenerate(description);
    } catch (requestError) {
      if (current(attempt)) {
        setError(requestError.message);
        setGenerating(false);
      }
    }
  }

  return <form className="node-ai-form" onSubmit={generate}>
    <div className="node-ai-intro">
      <p className="node-ai-help" id="node-ai-help">
        Ask a question or enter a topic. AI uses this node’s ancestors and siblings as context, then replaces its notes with Markdown. You can undo the change.
      </p>
      {onCancel && <button type="button" className="node-ai-close" aria-label="Close AI prompt" title="Close AI prompt" onClick={onCancel}>
        <X size={15} aria-hidden="true" />
      </button>}
    </div>
    {ready === false && <p className="node-ai-setup" role="status">AI needs a model before it can write. Choose one and add its API key if it needs one.{' '}
      <button type="button" className="btn-primary-sm" onClick={onSetUpAI}>Set up AI models</button></p>}
    <label className="detail-label" htmlFor="node-ai-prompt">PROMPT</label>
    <div className="detail-quick-child-form node-ai-prompt-row">
      <input id="node-ai-prompt" type="text" value={prompt} maxLength={4096}
        aria-describedby="node-ai-help" placeholder="What should AI write?"
        disabled={generating} onChange={(event) => setPrompt(event.target.value)} />
      <button type="submit" className="btn-primary-sm" disabled={generating || ready === false || !prompt.trim()}>
        {generating ? <Loader2 size={14} className="node-ai-spinner" aria-hidden="true" />
          : <Wand2 size={14} aria-hidden="true" />}
        <span>{generating ? 'Generating…' : error ? 'Try again' : 'Generate'}</span>
      </button>
    </div>
    {generating && <p className="node-ai-status" role="status">Generating notes with the simple AI model…</p>}
    {error && <p className="node-ai-error" role="alert">{error}</p>}
  </form>;
}
