import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowLeft, Bot, Check, Globe, History, Loader2, Mic, Play, RefreshCw, X } from 'lucide-react';
import { api } from '../utils/api';
import { AI_SLOTS, AI_AUDIO_MAX_BYTES, AI_AUDIT_LIMIT, AI_AUDIT_MAX_BYTES } from '../../shared/ai.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import useMobileLayout from '../utils/useMobileLayout';
import './AISettings.css';

const WEB_SEARCH = 'webSearch';
const noKey = { apiKey: '', clearApiKey: false };
// The key as the API takes it: left out unless it changes.
const keyChange = ({ apiKey, clearApiKey }) => clearApiKey ? { apiKey: '' } : apiKey ? { apiKey } : {};

function ApiKeyFields({ draft, hasApiKey, placeholder, onChange }) {
  return <>
    <label>API key<input type="password" autoComplete="new-password" value={draft.apiKey} disabled={draft.clearApiKey}
      placeholder={hasApiKey ? 'Saved · leave blank to keep' : placeholder} maxLength={4096}
      onChange={(event) => onChange({ apiKey: event.target.value })} /></label>
    {hasApiKey && <label className="ai-checkbox"><input type="checkbox" checked={draft.clearApiKey}
      onChange={(event) => onChange({ clearApiKey: event.target.checked, apiKey: '' })} />Remove saved API key</label>}
  </>;
}

const ModelSettings = forwardRef(function ModelSettings({ onSaved, onState, initialSlot }, ref) {
  const [saved, setSaved] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [searchDraft, setSearchDraft] = useState(noKey);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(initialSlot || 'voice');
  const generation = useRef(0);
  const formRef = useRef(null);
  useEffect(() => { onState({ dirty, saving, conflict, notice, error, loading, loaded: Boolean(saved) }); }, [dirty, saving, conflict, notice, error, loading, saved, onState]);
  const accept = useCallback((data) => {
    setSaved(data);
    setDrafts(data.configs.map((config) => ({ ...config, ...noKey })));
    setSearchDraft(noKey);
    setDirty(false);
    setConflict(false);
    onSaved(data);
  }, [onSaved]);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const data = await api.getAIConfig();
      if (current === generation.current) accept(data);
    } catch (error) { if (current === generation.current) setError(error.message); }
    finally { if (current === generation.current) setLoading(false); }
  }, [accept]);
  const invalidate = useCallback(() => { generation.current++; }, []);
  useEffect(() => { load(); return invalidate; }, [load, invalidate]);
  const edited = () => { setDirty(true); setNotice(''); };
  const change = (id, patch) => {
    setDrafts((previous) => previous.map((item) => item.id === id ? { ...item, ...patch } : item));
    edited();
  };
  const save = async () => {
    if (saving || conflict || !saved) return false;
    const missingModel = drafts.find((draft) => !draft.model.trim());
    if (missingModel) {
      setSelectedSlot(missingModel.id);
      setError(`Enter a model ID for ${AI_SLOTS.find((slot) => slot.id === missingModel.id).label}.`);
      return false;
    }
    if (!formRef.current?.reportValidity()) {
      setError('Check the highlighted model settings before saving.');
      return false;
    }
    const current = ++generation.current;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const data = await api.saveAIConfig({ expectedRevision: saved.revision,
        configs: drafts.map(({ id, provider, baseUrl, model, ...draft }) => ({ id, provider, baseUrl, model, ...keyChange(draft) })),
        webSearch: keyChange(searchDraft) });
      if (current === generation.current) { accept(data); setNotice('AI settings saved.'); return true; }
    } catch (error) {
      if (current === generation.current) { setError(error.message); setConflict(error.status === 409); }
    } finally { if (current === generation.current) setSaving(false); }
    return false;
  };
  useImperativeHandle(ref, () => ({ save, load }));
  if (loading) return <p className="ai-message" role="status">Loading AI settings…</p>;
  if (!saved) return <div><p role="alert" className="ai-error">{error}</p><button className="ai-button" onClick={load}>Retry loading settings</button></div>;
  return <form id="ai-model-form" ref={formRef} onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <p className="ai-intro">Models apply to every project in your account. Choose a job to edit its configuration.</p>
    <div className="ai-model-workspace">
      <div className="ai-model-list" aria-label="Model configurations">
        {AI_SLOTS.map((slot) => {
          const draft = drafts.find((item) => item.id === slot.id);
          const previous = saved.configs.find((item) => item.id === slot.id);
          const changed = ['provider', 'baseUrl', 'model'].some((key) => draft[key] !== previous[key]) || Boolean(draft.apiKey) || draft.clearApiKey;
          return <button key={slot.id} type="button" className="ai-model-row" aria-pressed={selectedSlot === slot.id}
            aria-label={`Edit ${slot.label}`} onClick={() => setSelectedSlot(slot.id)}>
            <strong>{slot.label}</strong><span>{draft.model || 'No model selected'}</span>
            <span className="ai-model-readiness">{changed ? 'Unsaved changes' : previous.ready ? 'Ready' : 'Setup needed'}</span>
          </button>;
        })}
        <button type="button" className="ai-model-row" aria-pressed={selectedSlot === WEB_SEARCH} aria-label="Edit Web search" onClick={() => setSelectedSlot(WEB_SEARCH)}>
          <strong>Web search</strong><span>Brave Search · optional</span>
          <span className="ai-model-readiness">{searchDraft.apiKey || searchDraft.clearApiKey ? 'Unsaved changes' : saved.webSearch.ready ? 'Ready' : saved.webSearch.hasApiKey ? 'Setup needed' : 'Off'}</span>
        </button>
      </div>
      {selectedSlot === WEB_SEARCH && <fieldset className="ai-model-card" disabled={saving}>
        <legend><Globe size={16} aria-hidden="true" />Web search</legend>
        <p className="ai-hint">Lets Lena look things up on the web. She shows you every search first, and nothing is sent until you allow it.</p>
        <ApiKeyFields draft={searchDraft} hasApiKey={saved.webSearch.hasApiKey} placeholder="Leave empty to keep web search off" onChange={(patch) => {
          setSearchDraft((previous) => ({ ...previous, ...patch }));
          edited();
        }} />
        <p className="ai-hint">Create a key for the Search plan at <a href="https://api-dashboard.search.brave.com/" target="_blank" rel="noopener noreferrer">Brave Search API</a>.
          Brave charges for searches beyond its free monthly credit and keeps what you search for up to 90 days.</p>
      </fieldset>}
      {AI_SLOTS.filter((slot) => slot.id === selectedSlot).map((slot) => {
        const draft = drafts.find((item) => item.id === slot.id);
        const previous = saved.configs.find((item) => item.id === slot.id);
        const endpointChanged = previous.hasApiKey && (draft.provider !== previous.provider || draft.baseUrl !== previous.baseUrl);
        return <fieldset key={slot.id} className="ai-model-card" disabled={saving}>
          <legend>{slot.type === 'voice' ? <Mic size={16} aria-hidden="true" /> : <Bot size={16} aria-hidden="true" />}{slot.label}</legend>
          <label>Provider<select aria-label="Provider" value={draft.provider} onChange={(event) => change(slot.id, {
            provider: event.target.value, baseUrl: event.target.value === 'openrouter' ? 'https://openrouter.ai/api/v1' : '',
          })}>
            {slot.type === 'llm' && <option value="openrouter">OpenRouter</option>}
            <option value="openai-compatible">OpenAI-compatible</option>
          </select></label>
          <label>API base URL<input type="url" value={draft.baseUrl} disabled={draft.provider === 'openrouter'}
            placeholder={slot.type === 'voice' ? 'https://whisper.example.com/v1' : 'https://api.example.com/v1'} maxLength={2048}
            onChange={(event) => change(slot.id, { baseUrl: event.target.value })} /></label>
          <label>Model ID<input value={draft.model} required maxLength={200} spellCheck={false}
            onChange={(event) => change(slot.id, { model: event.target.value })} /></label>
          <ApiKeyFields draft={draft} hasApiKey={draft.hasApiKey} placeholder="Enter a key if required" onChange={(patch) => change(slot.id, patch)} />
          {endpointChanged && <p className="ai-hint">Re-enter or remove the saved key when changing providers or URLs.</p>}
          {slot.type === 'voice' && <p className="ai-hint">Use a server with an audio transcription API. For a local server, ask your administrator to allow its origin.</p>}
        </fieldset>;
      })}
    </div>
    <p className="ai-hint">Keys are encrypted on the server and never sent back to your browser. Prompts and responses appear in your request history.</p>
  </form>;
});

function TryRequest({ config, onHistory }) {
  const [slot, setSlot] = useState('simple');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [context, setContext] = useState('');
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState('text');
  const [audio, setAudio] = useState(null);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState(null);
  const [error, setError] = useState('');
  const controller = useRef(null);
  const voice = slot === 'voice';
  const savedModel = config?.configs.find((item) => item.id === slot);
  const submit = async (event) => {
    event.preventDefault();
    if (running) return;
    setError('');
    setOutput(null);
    if (voice && (!audio || !audio.size || audio.size > AI_AUDIO_MAX_BYTES)) { setError('Choose a nonempty audio file up to 25 MiB.'); return; }
    setRunning(true);
    controller.current = new AbortController();
    try {
      setOutput(await api.requestAI({ type: voice ? 'voice' : 'llm', ...(voice ? { audio } : { level: slot, responseFormat: format }),
        systemPrompt, context, prompt: voice ? '' : prompt, label: 'Test request' }, { signal: controller.current.signal }));
    } catch (error) { setError(error.message); }
    finally { setRunning(false); controller.current = null; }
  };
  return <form onSubmit={submit} className="ai-test-form">
    <p className="ai-intro">Uses your saved model and may use provider credits. Input and output are saved in request history.</p>
    <fieldset disabled={running}>
      <label>Model level<select aria-label="Model level" value={slot} onChange={(event) => { setSlot(event.target.value); setOutput(null); setError(''); }}>
        {AI_SLOTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <p className="ai-hint">{savedModel?.ready ? `Saved model: ${savedModel.model}` : 'Add the endpoint and any required API key in Models, then save.'}</p>
      {voice ? <label>Audio file (up to 25 MiB)<input type="file" accept="audio/*,video/webm,video/mp4" onChange={(event) => setAudio(event.target.files?.[0] || null)} /></label>
        : <><label>Prompt<textarea aria-label="Prompt" rows={4} value={prompt} maxLength={65536} required={!context.trim()}
          placeholder="For example: improve this note, or create a list of ideas" onChange={(event) => setPrompt(event.target.value)} /></label>
        <label>Response format<select aria-label="Response format" value={format} onChange={(event) => setFormat(event.target.value)}>
          <option value="text">Text</option><option value="json">JSON</option>
        </select></label></>}
      <details className="ai-request-options"><summary>Optional instructions and context</summary>
        <label>{voice ? 'Transcription hints' : 'System prompt'}<textarea aria-label={voice ? 'Transcription hints' : 'System prompt'} rows={2} value={systemPrompt} maxLength={65536}
          placeholder={voice ? 'Optional vocabulary or transcript hints' : 'Describe how the model should respond'} onChange={(event) => setSystemPrompt(event.target.value)} /></label>
        <label>Context<textarea aria-label="Context" rows={2} value={context} maxLength={65536} placeholder="Notes or background to include" onChange={(event) => setContext(event.target.value)} /></label>
      </details>
    </fieldset>
    {error && <p role="alert" className="ai-error">{error}</p>}
    <div className="ai-actions">
      {running && <button type="button" className="ai-button" onClick={() => controller.current?.abort()}>Cancel request</button>}
      <button type="submit" className="ai-button ai-primary" disabled={running || !savedModel?.ready}>
        {running ? <Loader2 size={15} className="ai-spinner" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
        {running ? 'Waiting for AI…' : 'Send test request'}
      </button>
    </div>
    {output && <section className="ai-result" aria-label="AI response"><h3>Response</h3>
      <pre>{output.data === undefined ? output.text : JSON.stringify(output.data, null, 2)}</pre>
      <button type="button" className="ai-button" onClick={() => onHistory(output.requestId)}>View request in history</button>
    </section>}
  </form>;
}

const prettyResponse = (value) => { try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; } };
function responseText(raw) {
  try {
    const value = JSON.parse(raw);
    return prettyResponse(value?.text ?? value?.choices?.[0]?.message?.content ?? raw);
  } catch { return raw; }
}

function RequestHistory({ initialId }) {
  const mobile = useMobileLayout();
  const [entries, setEntries] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [detail, setDetail] = useState(null);
  const [selectedId, setSelectedId] = useState(initialId || null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const generation = useRef(0);
  const detailGeneration = useRef(0);
  const detailRef = useRef(null);
  const historyRef = useRef(null);
  const listScroll = useRef(0);
  const selectedButton = useRef(null);
  useEffect(() => { if (detail) detailRef.current?.focus({ preventScroll: true }); }, [detail]);
  useEffect(() => {
    if (mobile && selectedId) {
      historyRef.current?.closest('.ai-body')?.scrollTo({ top: 0 });
      detailRef.current?.focus({ preventScroll: true });
    }
  }, [mobile, selectedId]);
  const loadDetail = useCallback(async (id) => {
    const current = ++detailGeneration.current;
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    try { const data = await api.getAIRequest(id); if (current === detailGeneration.current) setDetail(data.request); }
    catch (error) { if (current === detailGeneration.current) setDetailError(error.message); }
    finally { if (current === detailGeneration.current) setDetailLoading(false); }
  }, []);
  const load = useCallback(async (before) => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const data = await api.getAIRequests(before);
      if (current !== generation.current) return;
      setEntries((previous) => before ? [...previous, ...data.requests.filter((item) => !previous.some((old) => old.id === item.id))] : data.requests);
      setNextBefore(data.nextBefore);
    } catch (error) { if (current === generation.current) setError(error.message); }
    finally { if (current === generation.current) setLoading(false); }
  }, []);
  const invalidate = useCallback(() => { generation.current++; detailGeneration.current++; }, []);
  useEffect(() => {
    load();
    if (initialId) loadDetail(initialId);
    return invalidate;
  }, [load, loadDetail, initialId, invalidate]);
  const refresh = () => { load(); if (selectedId) loadDetail(selectedId); };
  const back = () => {
    detailGeneration.current++;
    setSelectedId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError('');
    requestAnimationFrame(() => {
      historyRef.current?.closest('.ai-body')?.scrollTo({ top: listScroll.current });
      (selectedButton.current || historyRef.current?.querySelector('.ai-history-entry'))?.focus({ preventScroll: true });
    });
  };
  return <div ref={historyRef} className={`ai-history ${mobile && selectedId ? 'ai-history-show-detail' : ''}`}>
    {mobile && selectedId && <button type="button" className="ai-button ai-history-back" onClick={back}><ArrowLeft size={16} aria-hidden="true" />Back to requests</button>}
    <div className="ai-history-heading"><p className="ai-intro">Your latest {AI_AUDIT_LIMIT} requests, across all projects, or fewer if they take more than {AI_AUDIT_MAX_BYTES / 1024 / 1024} MB. Audio files are not retained; transcription hints and results are.</p>
      <button className="ai-button" onClick={refresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" />Refresh history</button></div>
    {error && <p role="alert" className="ai-error">{error}</p>}
    {loading && <p role="status" className="ai-message">Loading request history…</p>}
    {!loading && !entries.length && !error && <p className="ai-message">No AI requests yet. Use Try a request to test your saved models.</p>}
    <div className="ai-history-grid">
      <div className="ai-history-list-pane"><ol className="ai-history-list">{entries.map((entry) => <li key={entry.id}>
        <button className="ai-history-entry" aria-pressed={selectedId === entry.id} onClick={(event) => {
          listScroll.current = historyRef.current?.closest('.ai-body')?.scrollTop || 0;
          selectedButton.current = event.currentTarget;
          loadDetail(entry.id);
        }}>
          <strong>{entry.label}</strong><span>{entry.type === 'voice' ? 'Voice' : entry.type === 'search' ? 'Web search' : entry.level} · {entry.model}</span>
          <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
          <span className={`ai-request-status ai-status-${entry.status}`}>{entry.status.replaceAll('_', ' ')}{entry.durationMs != null ? ` · ${(entry.durationMs / 1000).toFixed(1)}s` : ''}</span>
        </button>
      </li>)}</ol>
      {nextBefore && <button className="ai-button ai-load-more" onClick={() => load(nextBefore)} disabled={loading}>Load older requests</button>}</div>
      <section ref={detailRef} className="ai-request-detail" aria-label="Request details" tabIndex={-1}>
        {detailLoading && <p role="status">Loading request details…</p>}
        {detailError && <><p className="ai-error" role="alert">{detailError}</p><button className="ai-button" onClick={() => loadDetail(selectedId)}>Retry request details</button></>}
        {!selectedId && entries.length > 0 && <p className="ai-message">Select a request to review its input and response.</p>}
        {detail && <><h3>{detail.label} · #{detail.id}</h3>
          <p className="ai-hint">{detail.provider} · {detail.model}<br />{detail.baseUrl}</p>
          {detail.error && <p className="ai-error">{detail.error}</p>}
          <div className="ai-audit-input"><h4>{detail.type === 'search' ? 'Sent to the search service' : 'Sent to AI'}</h4>
            {detail.type === 'search' ? <pre>{detail.request.query}</pre> : detail.type === 'llm' ? detail.request.messages?.map((message, index) => <div key={index}>
              <p className="ai-hint">{message.role === 'system' ? 'System prompt' : message.role === 'assistant' ? 'Earlier response' : 'User input'}</p>
              <pre>{message.content}</pre>
            </div>) : <><p className="ai-hint">Audio: {detail.request.audio?.name} · {((detail.request.audio?.bytes || 0) / 1024).toFixed(1)} KiB</p>
              <pre>{detail.request.prompt || 'No transcription hints.'}</pre></>}
          </div>
          <div className="ai-audit-output"><h4>{detail.type === 'search' ? 'Search results' : 'Response from AI'}</h4><pre>{detail.type === 'search' && detail.status === 'succeeded' ? 'Web search results are not kept in history.' : detail.response === null ? (detail.status === 'pending' ? 'Request is still in progress. Refresh to see its outcome.' : 'No response was received.') : responseText(detail.response)}</pre></div>
          <details><summary tabIndex={0}>Full request and response</summary>
            <h4>Request payload</h4><pre>{JSON.stringify(detail.request, null, 2)}</pre>
            <h4>Response payload</h4><pre>{detail.response === null ? 'No response received.' : prettyResponse(detail.response)}</pre>
          </details>
        </>}
      </section>
    </div>
  </div>;
}

function UnsavedChanges({ saving, conflict, onKeepEditing, onDiscard, onSave }) {
  const ref = useRef(null);
  const keepRef = useRef(null);
  useDialogFocus(true, ref, onKeepEditing, keepRef);
  return <div className="ai-unsaved-backdrop" onClick={(event) => { event.stopPropagation(); onKeepEditing(); }}>
    <section ref={ref} className="ai-unsaved-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ai-unsaved-title"
      aria-describedby="ai-unsaved-description" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <h2 id="ai-unsaved-title">Save AI settings before closing?</h2>
      <p id="ai-unsaved-description">Your model changes have not been saved.{conflict ? ' Resolve the settings conflict before saving.' : ''}</p>
      <div className="ai-actions">
        <button ref={keepRef} type="button" className="ai-button" disabled={saving} onClick={onKeepEditing}>Keep editing</button>
        <button type="button" className="ai-button" disabled={saving} onClick={onDiscard}>Discard changes</button>
        <button type="button" className="ai-button ai-primary" disabled={saving || conflict} onClick={onSave}>{saving ? 'Saving…' : 'Save and close'}</button>
      </div>
    </section>
  </div>;
}

export default function AISettings({ initialView = 'models', initialSlot = 'voice', onClose }) {
  const [view, setView] = useState(initialView);
  const [config, setConfig] = useState(null);
  const [requestId, setRequestId] = useState(null);
  const [modelState, setModelState] = useState({ dirty: false, saving: false, loading: true });
  const [confirmClose, setConfirmClose] = useState(false);
  const modelRef = useRef(null);
  const backdropRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const requestClose = () => {
    if (modelState.saving) return;
    if (modelState.dirty) setConfirmClose(true);
    else onClose();
  };
  const saveModels = async (closeAfter = false) => {
    setView('models');
    await new Promise(requestAnimationFrame);
    const saved = await modelRef.current?.save();
    if (saved && closeAfter) onClose();
    else setConfirmClose(false);
  };
  useDialogFocus(true, dialogRef, requestClose, closeRef);
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame;
    const update = () => {
      backdropRef.current?.style.setProperty('--ai-viewport-height', `${viewport?.height ?? window.innerHeight}px`);
      backdropRef.current?.style.setProperty('--ai-viewport-top', `${viewport?.offsetTop ?? 0}px`);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (dialogRef.current?.contains(field) && field.matches('input, textarea, select')) {
          field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return <div ref={backdropRef} className="ai-backdrop" onClick={requestClose}>
    <section className="ai-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="ai-title" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <header className="ai-header"><div><Bot size={22} aria-hidden="true" /><div><h2 id="ai-title">AI models &amp; requests</h2><p>Configure models and review your AI activity.</p></div></div>
        <button ref={closeRef} className="ai-close" disabled={modelState.saving} onClick={requestClose} aria-label="Close AI settings"><X size={20} /></button></header>
      <nav className="ai-tabs" aria-label="AI settings sections">
        {[['models', 'Models', Bot], ['try', 'Try a request', Play], ['history', 'Request history', History]].map(([id, label, Icon]) =>
          <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => { setView(id); setRequestId(null); }}><Icon size={15} aria-hidden="true" />{label}</button>)}
      </nav>
      <div className="ai-body">
        <div hidden={view !== 'models'}><ModelSettings ref={modelRef} initialSlot={initialSlot} onSaved={setConfig} onState={setModelState} /></div>
        <div hidden={view !== 'try'}><TryRequest config={config} onHistory={(id) => { setRequestId(id); setView('history'); }} /></div>
        {view === 'history' && <RequestHistory initialId={requestId} />}
      </div>
      {(view === 'models' || modelState.dirty) && <footer className="ai-save-footer">
        {modelState.loaded && modelState.error && <p role="alert" className="ai-error ai-save-error">{modelState.error}</p>}
        <span className="ai-saved" role="status">{modelState.loading ? 'Loading settings…' : modelState.saving ? 'Saving settings…' : modelState.dirty ? 'Unsaved changes' : !modelState.loaded ? 'Settings unavailable' : modelState.notice || 'Changes saved'}</span>
        {modelState.conflict && <button type="button" className="ai-button" onClick={() => { setView('models'); modelRef.current?.load(); }}>Reload saved settings (discard edits)</button>}
        <button type="button" className="ai-button ai-primary" disabled={!modelState.dirty || modelState.saving || modelState.conflict} onClick={() => saveModels()}>
          {modelState.saving ? <Loader2 size={15} className="ai-spinner" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
          {modelState.saving ? 'Saving…' : 'Save AI settings'}
        </button>
      </footer>}
    </section>
    {confirmClose && <UnsavedChanges saving={modelState.saving} conflict={modelState.conflict}
      onKeepEditing={() => { if (!modelState.saving) setConfirmClose(false); }} onDiscard={onClose} onSave={() => saveModels(true)} />}
  </div>;
}
