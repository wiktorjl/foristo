import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api, setStoredToken } from '../utils/api';
import useDialogFocus from '../utils/useDialogFocus';
import { deletePendingEditJournals } from '../utils/pendingEditJournal.mjs';
import { deleteLocalNoteData } from '../utils/noteLocalData.mjs';
import './AccountSettings.css';

export default function AccountSettings({ user, onClose }) {
  const [sessions, setSessions] = useState([]);
  const [storage, setStorage] = useState(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  useDialogFocus(true, dialogRef, () => { if (!busy) onClose(); });
  const refresh = useCallback(async () => {
    const data = await api.accountSessions();
    setSessions(data.sessions);
    setStorage(data);
  }, []);
  useEffect(() => { refresh().catch((failure) => setError(failure.message)); }, [refresh]);
  const run = async (work) => {
    setBusy(true); setError(''); setMessage('');
    try { await work(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const signOut = () => {
    setStoredToken('');
    window.dispatchEvent(new Event('turbo:unauthorized'));
  };
  return <div className="account-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="account-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="account-heading">
      <div className="account-heading"><h2 id="account-heading">Account · {user.username}</h2><button type="button" aria-label="Close account settings" disabled={busy} onClick={onClose}><X size={20} /></button></div>
      {error && <p role="alert" className="account-error">{error}</p>}
      {message && <p role="status">{message}</p>}
      {storage && <p>File storage: {(storage.storageBytes / 1048576).toFixed(1)} MiB of {(storage.storageLimitBytes / 1048576).toFixed(0)} MiB</p>}
      {storage?.textLimitBytes && <p>Notes{storage.textIncludesHistory ? ' and version history' : ''}: {(storage.textBytes / 1048576).toFixed(1)} MiB of {(storage.textLimitBytes / 1048576).toFixed(0)} MiB</p>}
      <form onSubmit={(event) => { event.preventDefault(); run(async () => {
        await api.changePassword({ currentPassword, newPassword });
        setCurrentPassword(''); setNewPassword('');
        setMessage('Password changed. Your other sessions have been signed out.');
        await refresh();
      }); }}>
        <h3>Change password</h3>
        <label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
        <label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={1024} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label>
        <button disabled={busy} type="submit">Change password</button>
      </form>
      <h3>Signed-in sessions</h3>
      <ul className="account-sessions">{sessions.map((session) => <li key={session.id}>
        <span>{session.current ? 'This session' : 'Other session'}<small>Last used {new Date(session.lastSeenAt).toLocaleString()}</small></span>
        {!session.current && <button type="button" disabled={busy} onClick={() => run(async () => { await api.revokeSession(session.id); await refresh(); })}>Sign out</button>}
      </li>)}</ul>
      <form onSubmit={(event) => { event.preventDefault(); run(async () => {
        await api.deleteAccount({ currentPassword, confirmUsername: confirmation });
        try {
          deleteLocalNoteData(user.id);
          await deletePendingEditJournals(user.id);
        } finally { signOut(); }
      }); }}>
        <h3>Delete account</h3><p>This permanently deletes your projects, notes, history, files, and sessions. Export projects you want to keep first.</p>
        <label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
        <label>Type {user.username} to confirm<input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" required /></label>
        <button className="account-delete" disabled={busy || confirmation !== user.username} type="submit">Delete my account</button>
      </form>
    </section>
  </div>;
}
