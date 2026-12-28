import { Fragment, useRef, useState } from 'react';
import useDialogFocus from '../utils/useDialogFocus';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Confirms deleting an idea, alone or with the ideas inside it. Notes shows
// those as the contents of a folder, so there they are included unless unticked;
// on the map they stay, as separate branches, unless ticked. For several ideas
// at once, labels lists them and rootKept says that the root was one of them.
// The dialog is mounted only while a deletion is pending, so focus can be
// registered for its whole lifetime.
export default function DeleteNodeDialog({ node, labels = [node.label], rootKept = false, inNotes = false, edgeCount, insideCount = 0, undoable = true, branchUndoable = true, onConfirm, onClose }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const [withInside, setWithInside] = useState(inNotes);
  useDialogFocus(true, dialogRef, onClose, cancelRef);
  const count = labels.length;
  const several = count > 1;
  const word = several ? 'ideas' : inNotes ? 'note' : 'node';
  const them = several ? 'them' : 'it';
  const includesInside = insideCount > 0 && withInside;
  const edgesLabel = !inNotes && !includesInside && edgeCount > 0 ? ` and its ${plural(edgeCount, 'connected edge')}` : '';
  const what = inNotes ? 'note' : 'idea';

  return (
    <div className="confirm-modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        aria-describedby="confirm-delete-description"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="confirm-modal-header">
          <span className="confirm-badge-danger">CONFIRM DELETE</span>
        </div>
        <h3 id="confirm-delete-title" className="confirm-modal-title">
          {several ? `Delete ${count} ideas?` : <>Delete {word} &ldquo;{node.label}&rdquo;?</>}
        </h3>
        <p id="confirm-delete-description" className="confirm-modal-desc">
          This will remove {several ? <>{labels.slice(0, 3).map((label, index) => <Fragment key={index}>
            {index > 0 && (index === count - 1 ? ' and ' : ', ')}<strong>{label}</strong></Fragment>)}
            {count > 3 && ` and ${count - 3} more`}</> : <strong>{node.label}</strong>}
          {edgesLabel}{includesInside && <>{several ? ', and' : ' and'} the {plural(insideCount, what)} inside {them}</>}{' '}
          from {inNotes ? 'Notes and the mind map' : 'the mind map'}.{' '}
          {(includesInside ? branchUndoable : undoable)
            ? <>You can undo this anytime<span className="shortcut-hint"> with{' '}
              <kbd className="kbd-mini">⌘Z</kbd> / <kbd className="kbd-mini">Ctrl+Z</kbd></span>.</>
            : `${several ? 'They are' : 'It is'} too large to undo here, but Version history can bring ${them} back.`}
          {rootKept && ' The root idea is selected too. It cannot be deleted, so it stays.'}
        </p>
        {insideCount > 0 && <label className="confirm-modal-option">
          <input type="checkbox" checked={withInside} onChange={(event) => setWithInside(event.target.checked)} />
          <span>Also delete the {plural(insideCount, what)} inside {them}
            {!withInside && <small>Otherwise {insideCount === 1 ? 'it stays as a separate branch' : 'they stay as separate branches'}.</small>}</span>
        </label>}
        <div className="confirm-modal-actions">
          <button ref={cancelRef} type="button" className="confirm-btn cancel" onClick={onClose}>
            Keep {word}
          </button>
          <button
            type="button"
            data-testid="confirm-delete-node-btn"
            className="confirm-btn danger"
            onClick={() => onConfirm(node.id, { withInside: includesInside })}
          >
            Delete {includesInside ? `${insideCount + count} ${what}s` : several ? `${count} ideas` : word}
          </button>
        </div>
      </div>
    </div>
  );
}
