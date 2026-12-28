import { brand } from '../../shared/branding.mjs';

// Shown while a stored session cannot be checked, for example during a server
// restart. It says nothing about the session, so nobody is signed out.
export default function SessionUnavailable({ onRetry }) {
  return (
    <main className="app-failure" role="alert">
      <h1>The server cannot be reached</h1>
      <p>You are still signed in. {brand.name} keeps trying and opens your workspace as soon as the server answers.</p>
      <button type="button" className="btn-primary-sm" onClick={onRetry}>Try again</button>
    </main>
  );
}
