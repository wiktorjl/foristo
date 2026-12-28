import DraftRecoveryNotice from './DraftRecoveryNotice';
import { brand } from '../../shared/branding.mjs';

function draftText(nodes) {
  return nodes.map((node) => [node.label || 'Recovered idea', node.description || ''].join('\n\n')).join('\n\n---\n\n');
}

const tourText = (stops) => draftText((stops || []).map((stop, index) => ({ label: `${index + 1}. ${stop.title || 'Untitled stop'}`, description: stop.notes })));

// Save recovery is a single feature surface: retained journals, missing rows,
// revision conflicts, and the retry/reload actions that resolve them.
export default function SaveNotices({
  retainedDrafts,
  structuralDrafts,
  missingDrafts,
  refusedDrafts,
  tourDrafts,
  conflicts,
  newBuildId,
  recoveryError,
  showSaveError,
  canReloadFromServer,
  workspaceError,
  offline,
  onDiscardRetained,
  onDiscardStructural,
  onDiscardMissing,
  onDiscardRefused,
  onDiscardTour,
  onKeepMine,
  onTakeTheirs,
  onReloadAfterSaving,
  onReloadFromServer,
  onRetrySaving,
  onRetryLoading,
  onReconnect
}) {
  return (
    <div className="save-notices">
      {retainedDrafts.map(({ key, record, kind }) => {
        const edits = { ...record.batch?.patch, ...record.patch };
        return <DraftRecoveryNotice key={`${key}:${record.id}`}
          text={kind === 'tour' ? tourText(edits.stops) : draftText(kind === 'structure' ? record.graph.nodes : [edits])}
          message="Another tab left a separate draft. Recover its text before discarding it."
          onDiscard={() => onDiscardRetained(key, record, kind)} />;
      })}
      {structuralDrafts.map((record) => (
        <DraftRecoveryNotice key={`structure-${record.mapId}`}
          message={record.message}
          text={draftText(record.graph.nodes)}
          discardLabel="Discard project drafts"
          onDiscard={() => onDiscardStructural(record)} />
      ))}
      {missingDrafts.map(({ id, state, node }) => (
        <DraftRecoveryNotice key={`missing-${id}`} text={draftText([node])}
          message="The idea or project was deleted elsewhere. Your unsaved text is preserved."
          onDiscard={() => onDiscardMissing(id, state)} />
      ))}
      {refusedDrafts.map(({ id, state, node, name, reason }) => (
        <DraftRecoveryNotice key={`refused-${id}`} text={draftText([node])}
          message={`A change to “${name}” is not saved. ${reason} Correct it and it saves again. Your text is kept in this browser, and other changes to the idea still save.`}
          discardLabel="Discard this change"
          onDiscard={() => onDiscardRefused(id, state)} />
      ))}
      {tourDrafts.map(({ mapId, stops, message }) => (
        <DraftRecoveryNotice key={`tour-${mapId}`} text={tourText(stops)} message={message}
          discardLabel="Discard my tour changes" onDiscard={() => onDiscardTour(mapId)} />
      ))}
      {conflicts.map(([id, state]) => (
        <div className="save-error-banner" role="alert" key={id}>
          <span>“{state.conflict.label}” changed in another tab or device. Your draft is preserved.</span>
          <button type="button" onClick={() => onKeepMine(id)}>Keep mine</button>
          <button type="button" onClick={() => onTakeTheirs(id, state)}>Take theirs</button>
        </div>
      ))}
      {newBuildId && <div className="workspace-error-banner" role="status">
        <span>A new version of {brand.name} is available.</span>
        <button type="button" onClick={onReloadAfterSaving}>Save and reload</button>
      </div>}
      {recoveryError && <div className="workspace-error-banner" role="alert">{recoveryError}</div>}

      {offline && (
        <div className="workspace-error-banner offline-notice" role="status">
          <span>The server cannot be reached. This is the copy on this device. Your changes are kept here and saved once the server answers.</span>
          <button type="button" onClick={onReconnect}>Try again</button>
        </div>
      )}

      {showSaveError && !offline && (
        <div className="save-error-banner" role="alert">
          {canReloadFromServer ? (
            <span>Your ideas are saved, but their order here may not be. Retry, or reload the project from the server.</span>
          ) : (
            <span>Some changes aren’t saved yet. {brand.name} keeps trying. Keep this tab open, or retry now.</span>
          )}
          {canReloadFromServer && <button type="button" onClick={onReloadFromServer}>Reload from server</button>}
          <button type="button" onClick={onRetrySaving}>Retry saving</button>
        </div>
      )}

      {workspaceError && !offline && (
        <div className="workspace-error-banner" role="alert">
          <span>{workspaceError}</span>
          <button type="button" onClick={onRetryLoading}>Retry loading</button>
        </div>
      )}
    </div>
  );
}
