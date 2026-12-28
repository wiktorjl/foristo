import { saveFile } from '../utils/saveFile';

export default function DraftRecoveryNotice({ message, text, discardLabel = 'Discard draft', onDiscard }) {
  return <div className="save-error-banner" role="alert">
    <span>{message}</span>
    <details><summary>Recover draft</summary><textarea readOnly aria-label="Recovered draft" value={text} /></details>
    <button type="button" onClick={() => saveFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'recovered-ideas.txt')}>Download draft</button>
    <button type="button" onClick={onDiscard}>{discardLabel}</button>
  </div>;
}
