import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Check, Loader2, Mic, RotateCcw, Square, X } from 'lucide-react';
import { api, getStoredToken } from '../utils/api';
import useDialogFocus from '../utils/useDialogFocus';
import { AI_AUDIO_MAX_BYTES } from '../../shared/ai.mjs';
import { MAX_IDEA_DESCRIPTION_LENGTH } from '../../shared/ideaFields.mjs';
import './VoiceNoteDialog.css';
import { brand } from '../../shared/branding.mjs';

const MAX_SECONDS = 10 * 60;
const MAX_NOTES = MAX_IDEA_DESCRIPTION_LENGTH;
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];
// Phases with a recording or transcript that closing would lose.
const UNSAVED = ['recording', 'stopping', 'transcribing', 'review', 'error'];
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function release(attempt) {
  if (!attempt) return;
  attempt.cancelled = true;
  clearInterval(attempt.timer);
  attempt.controller?.abort();
  if (attempt.recorder) {
    attempt.recorder.ondataavailable = attempt.recorder.onstop = attempt.recorder.onerror = null;
    if (attempt.recorder.state !== 'inactive') attempt.recorder.stop();
  }
  attempt.stream?.getTracks().forEach((track) => { track.onended = track.onmute = track.onunmute = null; track.stop(); });
  attempt.chunks = [];
  attempt.file = null;
}

function microphoneError(error) {
  if (['NotAllowedError', 'SecurityError'].includes(error.name)) return 'Microphone access was blocked. Allow microphone access in your browser settings, then try again.';
  if (error.name === 'NotFoundError') return 'No microphone was found. Connect a microphone and try again.';
  if (error.name === 'NotReadableError') return 'Your microphone is unavailable. Close other apps using it and try again.';
  return 'Could not record audio. Check your microphone and try again.';
}

function DiscardVoiceNote({ recording, onKeep, onDiscard }) {
  const ref = useRef(null);
  const keepRef = useRef(null);
  useDialogFocus(true, ref, onKeep, keepRef);
  return <div className="voice-discard-backdrop" onClick={(event) => { event.stopPropagation(); onKeep(); }}>
    <section ref={ref} className="voice-discard" role="alertdialog" aria-modal="true" aria-labelledby="voice-discard-title"
      aria-describedby="voice-discard-description" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <h3 id="voice-discard-title">Discard this voice note?</h3>
      <p id="voice-discard-description">{recording ? `${brand.name} is still recording. Nothing` : 'Nothing'} has been added to your notes yet.</p>
      <div className="voice-discard-actions">
        <button type="button" className="voice-button" onClick={onDiscard}>Discard</button>
        <button ref={keepRef} type="button" className="voice-button voice-primary" onClick={onKeep}>{recording ? 'Keep recording' : 'Keep it'}</button>
      </div>
    </section>
  </div>;
}

export default function VoiceNoteDialog({ description, onConfirm, onClose, onConfigureTranscription }) {
  const [phase, setPhase] = useState('idle');
  const [config, setConfig] = useState(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [error, setError] = useState('');
  const [microphoneBlocked, setMicrophoneBlocked] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [configGeneration, setConfigGeneration] = useState(0);
  const attemptRef = useRef(null);
  const mounted = useRef(false);
  const session = useRef(getStoredToken());
  const backdropRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const transcriptRef = useRef(null);
  const actionRef = useRef(null);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;
  const close = () => { release(attemptRef.current); onClose(); };
  const unsaved = UNSAVED.includes(phase);
  // Escape and a click outside happen by accident; only Cancel discards at once.
  const requestClose = () => { if (unsaved) setConfirmingClose(true); else close(); };
  useDialogFocus(true, dialogRef, requestClose, closeRef);

  useEffect(() => {
    if (!unsaved) { setConfirmingClose(false); return undefined; }
    const leaving = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', leaving);
    return () => window.removeEventListener('beforeunload', leaving);
  }, [unsaved]);

  useEffect(() => {
    mounted.current = true;
    const changedSession = () => {
      if (getStoredToken() !== session.current) { release(attemptRef.current); closeCallback.current(); }
    };
    const leaving = () => { release(attemptRef.current); closeCallback.current(); };
    window.addEventListener('storage', changedSession);
    window.addEventListener('turbo:unauthorized', changedSession);
    window.addEventListener('pagehide', leaving);
    return () => {
      mounted.current = false;
      release(attemptRef.current);
      window.removeEventListener('storage', changedSession);
      window.removeEventListener('turbo:unauthorized', changedSession);
      window.removeEventListener('pagehide', leaving);
    };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const update = () => {
      backdropRef.current?.style.setProperty('--voice-viewport-height', `${viewport?.height ?? window.innerHeight}px`);
      backdropRef.current?.style.setProperty('--voice-viewport-top', `${viewport?.offsetTop ?? 0}px`);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    let current = true;
    setConfigLoading(true);
    setConfigError('');
    api.getAIConfig().then((data) => {
      if (current) setConfig(data.configs.find((item) => item.id === 'voice'));
    }).catch((error) => { if (current) setConfigError(error.message); })
      .finally(() => { if (current) setConfigLoading(false); });
    return () => { current = false; };
  }, [configGeneration]);

  useEffect(() => {
    if (phase === 'review') transcriptRef.current?.focus();
    else if (['permission', 'recording', 'transcribing', 'error'].includes(phase)) actionRef.current?.focus();
  }, [phase]);

  const current = (attempt) => mounted.current && attemptRef.current === attempt && !attempt.cancelled && getStoredToken() === session.current;
  const supported = window.isSecureContext && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const mimeType = supported && RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  const availability = !window.isSecureContext ? 'Microphone recording requires HTTPS or localhost. Open the secure version of this site.'
    : !supported || !mimeType ? 'This browser does not support microphone recording in a supported audio format. Try a current version of Chrome, Safari, Firefox or Edge.' : '';
  const notes = transcript.trim() ? `${description}${description ? '\n\n' : ''}${transcript.trim()}` : '';
  const tooLong = notes.length > MAX_NOTES;
  const needsSetup = !availability && !configLoading && !configError && !config?.ready;
  const idleStatus = availability ? 'Recording unavailable' : configLoading ? 'Checking transcription settings…'
    : configError ? 'Transcription settings unavailable' : !config?.ready ? 'Set up voice transcription'
      : microphoneBlocked ? 'Microphone access blocked' : error ? 'Recording needs attention' : 'Ready to record';

  async function transcribe(attempt) {
    if (!current(attempt)) return;
    setError('');
    setPhase('transcribing');
    attempt.controller = new AbortController();
    try {
      const response = await api.requestAI({ type: 'voice', audio: attempt.file, label: 'Node voice note' }, { signal: attempt.controller.signal });
      if (!current(attempt)) return;
      if (!response.text.trim()) throw new Error('No speech was recognized. Try recording again, or retry this recording.');
      setTranscript(response.text);
      setPhase('review');
    } catch (error) {
      if (current(attempt)) { setError(error.message); setPhase('error'); }
    }
  }

  function stop(attempt) {
    if (!current(attempt) || attempt.stopping || !attempt.recorder || attempt.recorder.state === 'inactive') return;
    attempt.stopping = true;
    clearInterval(attempt.timer);
    setPhase('stopping');
    attempt.recorder.stop();
    attempt.stream.getTracks().forEach((track) => track.stop());
  }

  async function start() {
    if (availability || configLoading || configError || !config?.ready || ['permission', 'recording', 'stopping', 'transcribing'].includes(phase)) return;
    release(attemptRef.current);
    const attempt = { chunks: [], bytes: 0, cancelled: false };
    attemptRef.current = attempt;
    setTranscript('');
    setError('');
    setMicrophoneBlocked(false);
    setSeconds(0);
    setMuted(false);
    setInterrupted(false);
    setPhase('permission');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Permission prompts cannot be aborted. A late grant must release its mic.
      if (!current(attempt)) { stream.getTracks().forEach((track) => track.stop()); return; }
      attempt.stream = stream;
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
      attempt.recorder = recorder;
      const fail = (message) => {
        if (!current(attempt)) return;
        release(attempt);
        setError(message);
        setPhase('idle');
      };
      recorder.ondataavailable = (event) => {
        if (!current(attempt) || !event.data.size) return;
        attempt.bytes += event.data.size;
        if (attempt.bytes > AI_AUDIO_MAX_BYTES) { fail('The recording exceeds 25 MiB. Please record a shorter voice note.'); return; }
        attempt.chunks.push(event.data);
      };
      const finish = () => {
        if (!current(attempt) || attempt.finished) return;
        attempt.finished = true;
        clearInterval(attempt.timer);
        stream.getTracks().forEach((track) => track.stop());
        if (!attempt.bytes) {
          fail(attempt.interrupted ? 'Recording was interrupted before anything was recorded. Check your microphone and record again.'
            : 'The recording was empty. Please record again.');
          return;
        }
        // The transcription API expects the container MIME type without codecs.
        const type = (recorder.mimeType || mimeType).split(';')[0].trim().toLowerCase();
        attempt.file = new File(attempt.chunks, `voice-note.${type.split('/')[1]}`, { type });
        attempt.chunks = [];
        void transcribe(attempt);
      };
      recorder.onstop = finish;
      // A phone call, another app or an unplugged microphone can end recording.
      // Keep what was recorded until then.
      const interrupt = () => {
        if (!current(attempt) || attempt.stopping || attempt.finished) return;
        attempt.interrupted = true;
        setInterrupted(true);
        stop(attempt);
        // A recorder that failed may never report that it stopped.
        setTimeout(finish, 1000);
      };
      recorder.onerror = interrupt;
      for (const track of stream.getTracks()) {
        track.onended = interrupt;
        track.onmute = () => { if (current(attempt)) setMuted(true); };
        track.onunmute = () => { if (current(attempt)) setMuted(false); };
      }
      recorder.start(1000);
      attempt.startedAt = Date.now();
      attempt.timer = setInterval(() => {
        if (!current(attempt)) { release(attempt); return; }
        const elapsed = Math.floor((Date.now() - attempt.startedAt) / 1000);
        setSeconds(elapsed);
        if (elapsed >= MAX_SECONDS) stop(attempt);
      }, 250);
      setPhase('recording');
    } catch (error) {
      if (current(attempt)) {
        release(attempt);
        setMicrophoneBlocked(['NotAllowedError', 'SecurityError'].includes(error.name));
        setError(microphoneError(error)); setPhase('idle');
      }
    }
  }

  return createPortal(<div className="voice-backdrop" ref={backdropRef} onClick={(event) => { event.stopPropagation(); requestClose(); }}>
    <section className="voice-dialog" role="dialog" aria-modal="true" aria-labelledby="voice-title" aria-describedby="voice-help"
      ref={dialogRef} tabIndex={-1} onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()} onPaste={(event) => event.stopPropagation()}>
      <header className="voice-header"><div><Mic size={22} aria-hidden="true" /><h2 id="voice-title">Voice note</h2></div>
        <button ref={closeRef} type="button" className="voice-close" onClick={requestClose} aria-label="Close voice note"><X size={20} /></button></header>
      <div className="voice-body">
        <p id="voice-help">{phase === 'review' ? 'Review the transcript before adding it to the end of this idea’s notes.' : 'Record a thought, review the transcript, then add it to your notes.'}</p>
        {phase !== 'review' && <p className="voice-hint">Up to 10 minutes · 25 MiB. Audio is sent to your transcription provider after you stop. Transcripts appear in AI request history.</p>}
        {availability ? <p role="alert" className="voice-error">{availability}</p> : configLoading ? <p role="status">Checking voice transcription settings…</p>
          : configError ? <p role="alert" className="voice-error">{configError}</p>
            : !config?.ready && <p role="alert" className="voice-error">Configure Voice transcription with a transcription endpoint before recording.</p>}
        {!availability && !configLoading && (configError || !config?.ready) && <button type="button" className="voice-button" onClick={() => setConfigGeneration((value) => value + 1)}>Check settings again</button>}
        <div className={`voice-status voice-${phase}`} role="status" aria-live="polite">
          {phase === 'idle' && <><Mic size={26} aria-hidden="true" /><span>{idleStatus}</span></>}
          {phase === 'permission' && <><Loader2 className="voice-spinner" size={32} aria-hidden="true" /><span>Allow microphone access in your browser…</span></>}
          {phase === 'recording' && <><span className="voice-recording-dot" aria-hidden="true" /><span>{muted ? 'Microphone in use by another app or call' : 'Recording'}</span><time aria-label="Recording duration" aria-live="off">{clock(seconds)} / 10:00</time></>}
          {['stopping', 'transcribing'].includes(phase) && <><Loader2 className="voice-spinner" size={32} aria-hidden="true" /><span>{phase === 'stopping' ? 'Finishing recording…' : 'Transcribing your voice note…'}</span></>}
          {phase === 'review' && <><Check size={18} aria-hidden="true" /><span>Transcript ready to edit</span></>}
          {phase === 'error' && <span>Transcription could not finish</span>}
        </div>
        {phase === 'recording' && muted && <p className="voice-hint">Nothing is being recorded right now. Recording goes on when the microphone is free. What you said before is kept.</p>}
        {interrupted && unsaved && <p className="voice-hint">Recording stopped early because the microphone was interrupted, for example by a call. Everything recorded until then was kept.</p>}
        {error && <p role="alert" className="voice-error">{error}</p>}
        {phase === 'error' && <p className="voice-hint">You can retry this recording. Check AI request history if the outcome is uncertain; another request may use provider credits.</p>}
        {phase === 'review' && <div className="voice-review"><label htmlFor="voice-transcript">Transcript — edit before adding</label>
          <textarea id="voice-transcript" ref={transcriptRef} value={transcript} rows={8} onChange={(event) => setTranscript(event.target.value)} />
          {tooLong && <p role="alert" className="voice-error">Combined notes exceed {MAX_NOTES.toLocaleString()} characters. Shorten the transcript before adding it.</p>}
        </div>}
      </div>
      <footer className="voice-actions">
        <button type="button" className="voice-button" ref={phase === 'permission' || phase === 'transcribing' ? actionRef : undefined} onClick={close}>Cancel</button>
        {phase === 'idle' && needsSetup && onConfigureTranscription && <button type="button" className="voice-button voice-primary" onClick={() => { close(); onConfigureTranscription(); }}>Configure transcription</button>}
        {phase === 'idle' && !availability && !configLoading && config?.ready && !configError && <button type="button" className="voice-button voice-primary" onClick={start}><Mic size={16} aria-hidden="true" />{microphoneBlocked ? 'Try microphone again' : 'Start recording'}</button>}
        {phase === 'recording' && <button type="button" className="voice-button voice-primary" ref={actionRef} onClick={() => stop(attemptRef.current)}><Square size={16} aria-hidden="true" />Stop recording</button>}
        {phase === 'error' && <button type="button" className="voice-button voice-primary" ref={actionRef} onClick={() => transcribe(attemptRef.current)}>Retry transcription</button>}
        {['review', 'error'].includes(phase) && <button type="button" className="voice-button" onClick={start}><RotateCcw size={16} aria-hidden="true" />Re-record</button>}
        {phase === 'review' && <button type="button" className="voice-button voice-primary" disabled={!transcript.trim() || tooLong} onClick={() => {
          if (getStoredToken() === session.current) { onConfirm(notes); release(attemptRef.current); }
          else close();
        }}><Check size={16} aria-hidden="true" />Add to notes</button>}
      </footer>
      {confirmingClose && unsaved && <DiscardVoiceNote recording={phase === 'recording'} onKeep={() => setConfirmingClose(false)} onDiscard={() => {
        // Close the question first, so focus can return to what opened the dialog.
        flushSync(() => setConfirmingClose(false));
        close();
      }} />}
    </section>
  </div>, document.body);
}
