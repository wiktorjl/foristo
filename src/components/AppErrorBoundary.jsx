import { Component } from 'react';
import { brand } from '../../shared/branding.mjs';

// An error while rendering would otherwise unmount the whole workspace and
// leave a blank page. Say what happened and offer a reload instead. React
// already logs the error itself.
export default class AppErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="app-failure" role="alert">
        <h1>Something went wrong</h1>
        <p>{brand.name} stopped after an unexpected error. Edits that were already saved are safe.</p>
        <button type="button" className="btn-primary-sm" onClick={() => window.location.reload()}>Reload</button>
      </main>
    );
  }
}
