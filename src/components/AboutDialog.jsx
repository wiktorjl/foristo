import { useEffect, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';
import { api } from '../utils/api';
import { MarkdownRenderer } from '../utils/markdown';
import useDialogFocus from '../utils/useDialogFocus';
import './AboutDialog.css';
import { brand } from '../../shared/branding.mjs';

function Timestamp({ value }) {
  return value ? <time dateTime={value} title={value}>{new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' })}</time>
    : <span>Unavailable</span>;
}

export default function AboutDialog({ onClose }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useDialogFocus(true, dialogRef, onClose, closeRef);

  useEffect(() => {
    let active = true;
    setError('');
    api.getAppInfo().then((data) => { if (active) setInfo(data); })
      .catch((error) => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [attempt]);

  return (
    <div className="about-backdrop" onClick={onClose}>
      <section ref={dialogRef} className="about-dialog" role="dialog" aria-modal="true"
        aria-labelledby="about-title" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header className="about-header">
          <div><Info size={20} aria-hidden="true" /><h2 id="about-title">About {brand.name}</h2></div>
          <button ref={closeRef} type="button" className="about-close" aria-label={`Close About ${brand.name}`} onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="about-body" tabIndex={0} aria-label="Build information and changelog">
          {!info && !error && <p role="status">Loading app information…</p>}
          {error && <div role="alert" className="about-error"><p>{error}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
          </div>}
          {info && <>
            <dl className="about-version">
              <div><dt>App version</dt><dd>{info.version}</dd></div>
            </dl>
            <section className="about-changelog" aria-label="Recent features and fixes">
              <MarkdownRenderer content={info.changelog} />
            </section>
            <details className="about-build-details">
              <summary>Build and deployment details</summary>
              <dl className="about-metadata">
              <div><dt>Commit SHA</dt><dd><code>{info.commitSha || 'Unavailable (not supplied at build)'}</code></dd></div>
              <div><dt>Image built</dt><dd><Timestamp value={info.imageBuiltAt} /></dd></div>
              <div><dt>Deployment live since</dt><dd><Timestamp value={info.deployedAt} /></dd></div>
              <div><dt>Server started</dt><dd><Timestamp value={info.serverStartedAt} /></dd></div>
              </dl>
            <p className="about-hint">The live date is when this image first started serving in this deployment. Restarting the same image keeps that date.</p>
            {!info.imageBuiltAt && <p className="about-hint">Running from source. Image build and deployment dates are unavailable.</p>}
            </details>
            {info.deployments.length > 0 && <details className="about-deployments">
              <summary>Recent deployments</summary>
              <ol>
                {info.deployments.map((deployment, index) => <li key={`${deployment.deployedAt}-${index}`}>
                  <strong>{deployment.commitSha ? <code>{deployment.commitSha.slice(0, 12)}</code> : `Version ${deployment.version}`}</strong>
                  <span>Live since <Timestamp value={deployment.deployedAt} /></span>
                  <span>Image built <Timestamp value={deployment.imageBuiltAt} /></span>
                </li>)}
              </ol>
            </details>}
          </>}
        </div>
      </section>
    </div>
  );
}
