import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, History, Loader2, RotateCcw, X } from 'lucide-react';
import { api } from '../utils/api';
import VersionChanges from './VersionChanges';
import useDialogFocus from '../utils/useDialogFocus';
import './VersionHistoryDialog.css';

export default function VersionHistoryDialog({ map, nodes, edges, onClose, onRestore, onRestoreChosen, prepare }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const restoringRef = useRef(false);
  const prepareRef = useRef(prepare);
  const requestRef = useRef(0);
  const headRevisionRef = useRef(null);
  const [versions, setVersions] = useState([]);
  const [headVersion, setHeadVersion] = useState(null);
  const [nextBefore, setNextBefore] = useState(null);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  const [requiresReload, setRequiresReload] = useState(false);
  // What the selected version holds that differs from now, or why that is unknown.
  const [comparison, setComparison] = useState(null);
  const [chosen, setChosen] = useState(() => new Set());
  const graph = useMemo(() => ({ nodes, edges }), [nodes, edges]);
  prepareRef.current = prepare;

  const close = () => { if (!restoringRef.current) onClose(); };
  useDialogFocus(true, dialogRef, close, closeRef);

  const loadVersions = useCallback(async (before) => {
    const requestId = ++requestRef.current;
    const isOlder = before !== undefined && before !== null;
    setError('');
    if (isOlder) setLoadingOlder(true);
    else {
      setLoading(true);
      setSelectedVersion(null);
    }
    try {
      if (!isOlder) await prepareRef.current?.();
      if (requestId !== requestRef.current) return;
      const data = await api.getVersions(map.id, before);
      if (requestId !== requestRef.current) return;
      if (isOlder && (data.revision ?? data.version) !== headRevisionRef.current) {
        setRequiresReload(true);
        setError('This project changed. Reload history before restoring.');
        return;
      }
      if (!isOlder) {
        headRevisionRef.current = data.revision ?? data.version;
        setHeadVersion(data.version);
        setRequiresReload(false);
      }
      setNextBefore(data.nextBefore ?? null);
      setVersions((previous) => isOlder
        ? [...previous, ...(data.versions || []).filter((entry) => !previous.some((item) => item.version === entry.version))]
        : data.versions || []);
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setError(error.message || 'Could not load version history. Please try again.');
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
        setLoadingOlder(false);
      }
    }
  }, [map.id]);

  useEffect(() => {
    loadVersions();
    return () => { requestRef.current += 1; };
  }, [loadVersions]);

  useEffect(() => {
    setComparison(null);
    setChosen(new Set());
    if (selectedVersion === null) return undefined;
    let current = true;
    api.getVersionChanges(map.id, selectedVersion).then((then) => { if (current) setComparison({ then }); },
      (error) => { if (current) setComparison({ error: error.message || 'Could not compare this version.' }); });
    return () => { current = false; };
  }, [map.id, selectedVersion]);

  const run = async (action) => {
    if (restoringRef.current || requiresReload || selectedVersion === null || headVersion === null) return;
    restoringRef.current = true;
    setRestoring(true);
    setError('');
    try {
      await action();
    } catch (error) {
      if (error.status === 409) setRequiresReload(true);
      setError(error.message || 'Could not restore this version. Please try again.');
    } finally {
      restoringRef.current = false;
      setRestoring(false);
    }
  };

  const restore = () => run(() => onRestore(selectedVersion, headVersion, headRevisionRef.current));
  const restoreTicked = () => run(() => onRestoreChosen(comparison.then, chosen));

  return (
    <div className="version-history-backdrop" onClick={close}>
      <section ref={dialogRef} className="version-history-dialog" role="dialog" aria-modal="true"
        aria-labelledby="version-history-title" aria-describedby="version-history-description"
        aria-busy={loading || restoring} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header className="version-history-header">
          <div className="version-history-heading">
            <History size={20} aria-hidden="true" />
            <div>
              <h2 id="version-history-title">Version history</h2>
              <p id="version-history-description">{map.title}</p>
            </div>
          </div>
          <button ref={closeRef} className="version-history-close" type="button" onClick={close}
            aria-label="Close version history" disabled={restoring}><X size={18} /></button>
        </header>

        <div className="version-history-body" role="region" aria-label="Saved versions" tabIndex={0}>
          {loading ? (
            <p className="version-history-status" role="status"><Loader2 size={16} className="version-history-spinner" />Loading saved versions…</p>
          ) : (
            <>
              <div className="version-history-list-heading">
                <span>Saved changes</span>
                {headVersion !== null && <span>Current: v{headVersion}</span>}
              </div>
              <ol className="version-history-list">
                {versions.map((entry) => {
                  const current = entry.version === headVersion;
                  const selected = entry.version === selectedVersion;
                  return (
                    <li key={entry.version}>
                      <button type="button" className={`version-history-entry${selected ? ' selected' : ''}${current ? ' current' : ''}`}
                        aria-label={current ? `Version ${entry.version}, current` : `Select version ${entry.version}`}
                        aria-pressed={selected} disabled={current || restoring}
                        onClick={() => { setSelectedVersion(entry.version); if (!requiresReload) setError(''); }}>
                        <span className="version-history-number">v{entry.version}</span>
                        <span className="version-history-entry-details">
                          <span className="version-history-summary">{entry.summary}</span>
                          <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString()}</time>
                        </span>
                        {current && <span className="version-history-current-badge">Current</span>}
                        {selected && <Check size={16} className="version-history-selected-icon" aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ol>
              {!versions.length && !error && <p className="version-history-status">No saved versions yet.</p>}
              {nextBefore !== null && (
                <button type="button" className="version-history-older" disabled={loadingOlder || restoring || requiresReload}
                  onClick={() => loadVersions(nextBefore)}>{loadingOlder ? 'Loading…' : 'Load older versions'}</button>
              )}
            </>
          )}
          {error && <div className="version-history-error" role="alert">
            <p>{error}</p>
            <button type="button" disabled={loading || loadingOlder || restoring} onClick={() => loadVersions()}>Reload history</button>
          </div>}
        </div>

        <footer className="version-history-footer">
          <p className="version-history-restore-description" aria-live="polite">
            {selectedVersion === null ? 'Choose a saved version to restore.' : `Restore the whole project to version ${selectedVersion}? This creates a new version.`}
            {selectedVersion !== null && <span className="version-history-selected-summary">{versions.find((entry) => entry.version === selectedVersion)?.summary}</span>}
            <span>Node positions and later history are kept.</span>
          </p>
          {selectedVersion !== null && (comparison?.then
            ? <VersionChanges graph={graph} then={comparison.then} chosen={chosen} onChoose={setChosen} disabled={restoring} />
            : <p className="version-changes-none" role="status">{comparison?.error || 'Comparing with now…'}</p>)}
          {comparison?.then?.partial && selectedVersion !== null && <p className="version-changes-none">Tick ideas to bring back only those and keep everything else as it is.</p>}
          <div className="version-history-actions">
            <button type="button" className="version-history-cancel" disabled={restoring} onClick={close}>Cancel</button>
            {chosen.size > 0 && <button type="button" className="version-history-chosen" disabled={restoring || requiresReload}
              onClick={restoreTicked}>Restore only the {chosen.size === 1 ? 'one' : chosen.size} ticked</button>}
            <button type="button" className="version-history-restore" disabled={selectedVersion === null || loading || loadingOlder || restoring || requiresReload}
              onClick={restore}>
              {restoring ? <Loader2 size={14} className="version-history-spinner" /> : <RotateCcw size={14} />}
              {restoring ? 'Restoring…' : selectedVersion === null ? 'Restore version' : `Restore version ${selectedVersion}`}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
