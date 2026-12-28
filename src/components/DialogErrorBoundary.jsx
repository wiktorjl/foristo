import { Component, useRef, useState } from 'react';
import useDialogFocus from '../utils/useDialogFocus';
import { brand } from '../../shared/branding.mjs';

class DialogBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function DialogLoadFailure({ onClose, onReload, newBuildAvailable }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useDialogFocus(true, dialogRef, onClose, closeRef);
  return <div className="modal-backdrop" onClick={onClose}>
    <div ref={dialogRef} className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="dialog-load-failure-title"
      onClick={(event) => event.stopPropagation()} tabIndex={-1}>
      <h3 id="dialog-load-failure-title" className="confirm-modal-title">Could not open dialog</h3>
      <p className="confirm-modal-desc">{newBuildAvailable
        ? `A new version of ${brand.name} is available. Save your changes and reload to open this dialog.`
        : 'This dialog could not be loaded. Your workspace and pending edits are preserved.'}</p>
      {error && <p role="alert">{error}</p>}
      <div className="confirm-modal-actions">
        <button ref={closeRef} type="button" className="confirm-btn cancel" onClick={onClose}>Close</button>
        <button type="button" className="confirm-btn" disabled={busy || !onReload} onClick={async () => {
          setBusy(true); setError('');
          try {
            if ((await onReload()) === false) setError('Some changes could not be saved. Close this dialog to resolve them before reloading.');
          } catch (_) { setError('Your changes could not be saved. Close this dialog and retry before reloading.'); }
          finally { setBusy(false); }
        }}>{busy ? 'Saving…' : 'Save and reload'}</button>
      </div>
    </div>
  </div>;
}

// A missing deployment chunk must affect only its dialog, never unmount the
// workspace holding pending edits. Changing resetKey closes the failed surface.
export default function DialogErrorBoundary({ children, resetKey, onClose, onReload, newBuildAvailable = false }) {
  return <DialogBoundary key={resetKey} fallback={<DialogLoadFailure onClose={onClose} onReload={onReload} newBuildAvailable={newBuildAvailable} />}>
    {children}
  </DialogBoundary>;
}
