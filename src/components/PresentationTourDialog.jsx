import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, NotebookText, Play, Plus, Presentation, Redo2, Trash2, Undo2, X } from 'lucide-react';
import TourStopMap from './TourStopMap';
import useDialogFocus from '../utils/useDialogFocus';
import useMobileLayout from '../utils/useMobileLayout';
import { clientId } from '../utils/randomId.mjs';
import './PresentationTourDialog.css';
import { isComposing } from '../utils/composition.mjs';

export default function PresentationTourDialog({ map, nodes, edges, selectedNodeId, stops, onChange, onClose, onPresent,
  onUndo, onRedo, canUndo, canRedo, saveState, onRetry, onReload }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const previewHeadingRef = useRef(null);
  const fieldGroupRef = useRef(null);
  const editorHeadingRef = useRef(null);
  const addedStopRef = useRef(null);
  const isMobile = useMobileLayout();
  const [editingStop, setEditingStop] = useState(false);
  const [selectedId, setSelectedId] = useState(stops[0]?.id || null);
  const [newTarget, setNewTarget] = useState(nodes.some((node) => node.id === selectedNodeId) ? selectedNodeId : map.root_node_id);
  const [previewIndex, setPreviewIndex] = useState(null);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState('');
  const selected = stops.find((stop) => stop.id === selectedId) || stops[0];
  const index = stops.findIndex((stop) => stop.id === selected?.id);
  const previewStop = previewIndex === null ? null : stops[Math.min(previewIndex, stops.length - 1)];
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const backToSequence = () => {
    setEditingStop(false);
    requestAnimationFrame(() => dialogRef.current?.querySelector('.tour-stop-select[aria-current="true"], .tour-add button')?.focus({ preventScroll: true }));
  };
  const leavePreview = () => {
    setPreviewIndex(null);
    requestAnimationFrame(() => {
      if (isMobile && editingStop) editorHeadingRef.current?.focus({ preventScroll: true });
      else dialogRef.current?.querySelector('.tour-stop-select[aria-current="true"]')?.focus({ preventScroll: true });
    });
  };
  useDialogFocus(true, dialogRef, () => previewIndex !== null ? leavePreview() : isMobile && editingStop ? backToSequence() : onClose(), closeRef);
  const editStop = (id) => {
    setSelectedId(id);
    setEditingStop(true);
    if (isMobile) requestAnimationFrame(() => editorHeadingRef.current?.focus({ preventScroll: true }));
  };
  // A new stop takes focus as it appears. A frame later, focus could leave the
  // field someone has already moved on to, and what they type with it.
  useLayoutEffect(() => {
    const added = addedStopRef.current && dialogRef.current?.querySelector(`[data-tour-stop-id="${addedStopRef.current}"] button`);
    if (!added) return;
    addedStopRef.current = null;
    added.focus();
  }, [stops]);
  useEffect(() => {
    if (previewIndex !== null) previewHeadingRef.current?.focus();
  }, [previewIndex]);
  const update = (patch, group) => onChange(stops.map((stop) => stop.id === selected.id ? { ...stop, ...patch } : stop), group);
  const move = (offset) => {
    const next = stops.slice();
    const destination = index + offset;
    if (index < 0 || destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    onChange(next);
  };
  const add = () => {
    if (!byId.has(newTarget)) return;
    const stop = { id: clientId('stop'), node_id: newTarget, kind: 'node', title: '', notes: '' };
    onChange([...stops, stop]);
    editStop(stop.id);
    if (!isMobile) addedStopRef.current = stop.id;
  };
  const keyboard = (event) => {
    if (isComposing(event)) return;
    if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey || event.key.toLowerCase() === 'y') onRedo();
      else onUndo();
    } else if (previewStop && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      setPreviewIndex(event.key === 'Home' ? 0 : event.key === 'End' ? stops.length - 1
        : Math.max(0, Math.min(stops.length - 1, previewIndex + (event.key === 'ArrowRight' ? 1 : -1))));
    } else if (!previewStop && event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      move(event.key === 'ArrowUp' ? -1 : 1);
    }
  };

  return <div className="tour-backdrop">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="tour-title" tabIndex={-1}
      className="tour-dialog" onKeyDown={keyboard}>
      <header className="tour-header">
        <div><h2 id="tour-title"><Presentation size={20} aria-hidden="true" />Presentation tour</h2>
          <p>{map.title} · {stops.length} {stops.length === 1 ? 'stop' : 'stops'}</p></div>
        <button ref={closeRef} type="button" aria-label="Close presentation tour" onClick={onClose}><X size={18} /></button>
      </header>
      {previewStop && <div className="tour-preview">
        <div className="tour-preview-content">
        <div className="tour-preview-heading" ref={previewHeadingRef} tabIndex={-1}>
          <p>Stop {Math.min(previewIndex + 1, stops.length)} of {stops.length} · {previewStop.kind === 'branch' ? 'Branch' : 'Idea'}</p>
          <h3>{previewStop.title || byId.get(previewStop.node_id)?.label || 'Target deleted'}</h3>
        </div>
        <TourStopMap stop={previewStop} nodes={nodes} edges={edges} />
        {previewStop.notes && <div className="tour-speaker-notes"><h4>Speaker notes · not shown when you present</h4><p>{previewStop.notes}</p></div>}
        </div>
        <nav className="tour-preview-controls" aria-label="Tour preview">
          <button type="button" onClick={leavePreview}><ArrowLeft size={16} />Back to tour</button>
          <div><button type="button" disabled={previewIndex === 0} onClick={() => setPreviewIndex((value) => value - 1)}><ArrowLeft size={16} />Previous stop</button>
            <button type="button" disabled={previewIndex >= stops.length - 1} onClick={() => setPreviewIndex((value) => value + 1)}>Next stop<ArrowRight size={16} /></button></div>
        </nav>
      </div>}
      <div className="tour-editing" hidden={Boolean(previewStop)}>
        <div className="tour-toolbar" inert={reloading}>
          {isMobile && editingStop && <button type="button" className="tour-back-to-sequence" onClick={backToSequence}><ArrowLeft size={16} />Back to sequence</button>}
          <div className="tour-undo-controls">
            <button type="button" aria-label="Undo project change" title="Undo project change (Ctrl/⌘Z)" disabled={!canUndo} onClick={onUndo}><Undo2 size={16} /></button>
            <button type="button" aria-label="Redo project change" title="Redo project change (Ctrl/⌘Shift+Z)" disabled={!canRedo} onClick={onRedo}><Redo2 size={16} /></button>
          </div>
          <div className="tour-play-controls">
            <button type="button" title="For you: shows your speaker notes" disabled={!stops.length} onClick={() => setPreviewIndex(0)}><NotebookText size={15} />Preview sequence</button>
            <button type="button" className="tour-present" title="For an audience: full screen, without your speaker notes" disabled={!stops.length} onClick={onPresent}><Play size={15} />Present</button>
          </div>
        </div>
        <div className="tour-body" inert={reloading}>
          <div className="tour-sequence" hidden={isMobile && editingStop}>
            <h3>Story sequence</h3>
            <p className="tour-hint">Choose ideas in the order you want to explain them.</p>
            <div className="tour-add">
              <label htmlFor="tour-new-target">Idea to add</label>
              <select id="tour-new-target" value={newTarget} onChange={(event) => setNewTarget(event.target.value)}>
                {nodes.map((node) => <option key={node.id} value={node.id}>{node.label}</option>)}
              </select>
              <button type="button" disabled={stops.length >= 200 || !byId.has(newTarget)} onClick={add}><Plus size={16} />Add stop</button>
            </div>
            {stops.length ? <ol className="tour-stops" aria-label="Tour stops">
              {stops.map((stop, stopIndex) => <li key={stop.id} data-tour-stop-id={stop.id}>
                <button type="button" className="tour-stop-select" aria-current={selected?.id === stop.id ? 'true' : undefined}
                  onClick={() => editStop(stop.id)}>
                  <span className="tour-stop-number">{stopIndex + 1}</span>
                  <span><strong>{stop.title || byId.get(stop.node_id)?.label || 'Target deleted'}</strong>
                    <small className={!byId.has(stop.node_id) ? 'tour-missing' : ''}>{byId.has(stop.node_id)
                      ? `${stop.kind === 'branch' ? 'Branch' : 'Idea'} · ${byId.get(stop.node_id).label}` : 'Target deleted · Choose another idea to repair'}</small></span>
                </button>
              </li>)}
            </ol> : <p className="tour-empty">Your story starts with an idea. Add the first stop above.</p>}
            {stops.length >= 200 && <p className="tour-hint">This tour has reached the 200-stop limit.</p>}
          </div>
          <div className="tour-stop-editor" hidden={isMobile && !editingStop}>
            {selected ? <>
              <div className="tour-editor-heading"><h3 ref={editorHeadingRef} tabIndex={-1}>Stop {index + 1}</h3>
                <div className="tour-stop-actions">
                  <button type="button" aria-label="Move stop up" title="Move stop up (Alt+↑)" disabled={index <= 0} onClick={() => move(-1)}><ArrowUp size={16} /></button>
                  <button type="button" aria-label="Move stop down" title="Move stop down (Alt+↓)" disabled={index >= stops.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
                  <button type="button" aria-label="Remove stop" title="Remove stop" onClick={() => {
                    const next = stops.filter((stop) => stop.id !== selected.id);
                    setSelectedId(next[Math.min(index, next.length - 1)]?.id || null);
                    onChange(next);
                    if (isMobile) backToSequence();
                    else requestAnimationFrame(() => dialogRef.current?.querySelector('.tour-stop-select[aria-current="true"], .tour-add button')?.focus());
                  }}><Trash2 size={16} /></button>
                </div>
              </div>
              {!byId.has(selected.node_id) && <p className="tour-missing" role="alert">Target deleted. Choose another idea to repair this stop, or restore the original idea to reconnect it.</p>}
              <label htmlFor="tour-stop-target">Stop target</label>
              <select id="tour-stop-target" value={selected.node_id} onChange={(event) => update({ node_id: event.target.value })}>
                {!byId.has(selected.node_id) && <option value={selected.node_id}>Target deleted ({selected.node_id})</option>}
                {nodes.map((node) => <option key={node.id} value={node.id}>{node.label}</option>)}
              </select>
              <label htmlFor="tour-stop-kind">Show</label>
              <select id="tour-stop-kind" value={selected.kind} onChange={(event) => update({ kind: event.target.value })}>
                <option value="node">This idea</option><option value="branch">This branch and its descendants</option>
              </select>
              <label htmlFor="tour-stop-title">Stop title <span>(optional)</span></label>
              <input id="tour-stop-title" value={selected.title} maxLength={200} placeholder={byId.get(selected.node_id)?.label || 'Stop title'}
                onFocus={() => { fieldGroupRef.current = Symbol('tour-title'); }}
                onChange={(event) => update({ title: event.target.value }, fieldGroupRef.current)} />
              <label htmlFor="tour-stop-notes">Speaker notes <span>(optional)</span></label>
              <textarea id="tour-stop-notes" value={selected.notes} rows={6} maxLength={16000} placeholder="What do you want to say at this stop?"
                onFocus={() => { fieldGroupRef.current = Symbol('tour-notes'); }}
                onChange={(event) => update({ notes: event.target.value }, fieldGroupRef.current)} />
              <p className="tour-hint">Only you see speaker notes: here and in the preview, not when you present. Stops follow ideas as the map changes.</p>
            </> : <div className="tour-editor-empty"><Presentation size={32} /><p>Add a stop to give your story a title, target and speaker notes.</p></div>}
          </div>
        </div>
      </div>
      <footer className="tour-footer">
        <p role="status">{saveState?.status === 'error' ? 'Tour not saved' : saveState ? 'Saving tour…' : 'Changes saved'}</p>
        <p className="tour-hint">Your map view stays where you left it.</p>
        {(saveState?.status === 'error' || reloadError) && <div className="tour-save-error" role="alert">
          <p>{reloadError || saveState.error || 'Keep this tab open and retry saving.'}</p>
          <button type="button" onClick={onRetry}>Retry saving</button>
          {saveState?.error?.includes('another tab') && <button type="button" disabled={reloading} onClick={async () => {
            setReloading(true);
            setReloadError('');
            try { await onReload(); } catch (error) { setReloadError(error.message); } finally { setReloading(false); }
          }}>{reloading ? 'Reloading…' : 'Discard local tour edits and reload saved tour'}</button>}
        </div>}
      </footer>
    </section>
  </div>;
}
