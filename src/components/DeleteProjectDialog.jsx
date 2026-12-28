import { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';

export default function DeleteProjectDialog({ project, onDelete, onClose }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const deletingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!deletingRef.current) onClose(); };
  useDialogFocus(true, dialogRef, close, cancelRef);

  const confirm = async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setError('');
    try {
      await onDelete(project.id, project.title);
      onClose(true);
    } catch (error) {
      setError(error.message || 'Could not delete this project. Please try again.');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  return (
    <div className="confirm-modal-backdrop" onClick={close}>
      <div ref={dialogRef} className="confirm-modal" role="dialog" aria-modal="true" tabIndex={-1}
        aria-labelledby="delete-project-title" aria-describedby="delete-project-description" aria-busy={deleting}
        onClick={(event) => event.stopPropagation()}>
        <Trash2 size={23} className="project-delete-icon" aria-hidden="true" />
        <h2 id="delete-project-title" className="confirm-modal-title">Delete “{project.title}”?</h2>
        <p id="delete-project-description" className="confirm-modal-desc">This will permanently delete this project and all of its ideas, connections and notes. This cannot be undone.</p>
        {error && <p role="alert" className="rail-form-error">{error}</p>}
        <div className="confirm-modal-actions">
          <button ref={cancelRef} type="button" className="confirm-btn cancel" onClick={close} disabled={deleting}>Keep project</button>
          <button type="button" className="confirm-btn danger" onClick={confirm} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete project'}</button>
        </div>
      </div>
    </div>
  );
}
