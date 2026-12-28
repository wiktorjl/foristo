import { useState, useEffect, useRef } from 'react';
import {
  Lock,
  User,
  ArrowRight,
  Sparkles,
  Palette,
  ShieldAlert,
  CheckCircle2,
  GitBranch,
  Star,
  Eye,
  EyeOff
} from 'lucide-react';
import { api } from '../utils/api';
import './AuthScreen.css';
import ThemePicker from './ThemePicker';
import { brand } from '../../shared/branding.mjs';

export default function AuthScreen({ onAuthenticated, theme, onSelectTheme, preferenceSaved }) {
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [mode, setMode] = useState('login'); // 'login' | 'signup'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [allowSignups, setAllowSignups] = useState(null);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const [configError, setConfigError] = useState(false);
  const [loading, setLoading] = useState(null);
  const [error, setError] = useState('');
  const requestPendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    api
      .getAuthConfig()
      .then((res) => {
        if (active) {
          setAllowSignups(Boolean(res.allowSignups));
          setDemoAvailable(Boolean(res.demoAvailable));
        }
      })
      .catch(() => {
        if (active) setConfigError(true);
      });
    return () => { active = false; };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (requestPendingRef.current || (mode === 'signup' && !allowSignups)) return;
    if (!username.trim()) {
      setError('Enter your username.');
      return;
    }
    requestPendingRef.current = true;
    setError('');
    setLoading(mode);
    try {
      const res =
        mode === 'signup'
          ? await api.signup(username.trim(), password)
          : await api.login(username.trim(), password);
      await onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      requestPendingRef.current = false;
      setLoading(null);
    }
  };

  const handleDemoQuickLogin = async () => {
    if (requestPendingRef.current || !demoAvailable) return;
    requestPendingRef.current = true;
    setError('');
    setLoading('demo');
    try {
      const res = await api.login('demo', 'demo');
      await onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Demo login failed');
    } finally {
      requestPendingRef.current = false;
      setLoading(null);
    }
  };

  const switchMode = (nextMode) => {
    if (requestPendingRef.current || mode === nextMode) return;
    setError('');
    setMode(nextMode);
    setPassword('');
    setShowPassword(false);
  };

  return (
    <div className="auth-page">
      <div className="auth-bg-grid" />
      <div className="auth-top-bar">
        <div className="brand-badge">
          <div className="brand-icon">
            <img src="./icons/favicon.png" alt="" />
          </div>
          <span className="brand-name">{brand.wordmark}</span>
          {brand.badge && <span className="brand-tag">{brand.badge}</span>}
        </div>

        <button
          type="button"
          className="icon-btn auth-theme-trigger"
          onClick={() => setShowThemePicker(true)}
          title={`Choose a theme (current: ${theme.name})`}
          aria-label="Choose a theme"
          aria-haspopup="dialog"
        >
          <Palette size={16} />
          <span className="hide-mobile">Themes</span>
        </button>
      </div>

      <div className="auth-container">
        <div className="auth-card" aria-busy={Boolean(loading)}>
          <div className="auth-header">
            <div className="auth-logo-mark">
              <img src="./icons/icon-192.png" alt="" />
            </div>
            <h1>Welcome to {brand.name}</h1>
            <p className="auth-subtitle">
              Capture your ideas, connect your thinking, and pick up where you left off.
            </p>
          </div>

          <div className="auth-tabs" role="group" aria-label="Account access">
            <button
              type="button"
              aria-pressed={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => switchMode('login')}
              disabled={Boolean(loading)}
            >
              Sign In
            </button>
            <button
              type="button"
              aria-pressed={mode === 'signup'}
              className={`auth-tab ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => switchMode('signup')}
              disabled={Boolean(loading)}
            >
              <span>Create Account</span>
            </button>
          </div>

          {mode === 'signup' && allowSignups !== true && (
            <div className="auth-banner warning" role="status">
              <ShieldAlert size={16} />
              <div>
                <strong>{configError ? 'Registration is unavailable' : allowSignups === null ? 'Checking registration availability…' : 'Registration is currently closed'}</strong>
                <p>
                  {configError ? 'Reload the page to try again, or sign in with an existing account.' : demoAvailable
                    ? 'You can sign in with an existing account or explore the demo below.'
                    : 'You can sign in with an existing account.'}
                </p>
              </div>
            </div>
          )}

          {error && (
            <div id="auth-error" className="auth-banner error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}

          {error && mode === 'login' && <p className="auth-field-hint">
            Forgot your password? {window.location.protocol === 'turbo:'
              ? 'Choose File → Reset Password… in the menu.' : 'Ask the person who runs this server to reset it.'}
          </p>}

          <form onSubmit={handleSubmit} className="auth-form" aria-label={mode === 'login' ? 'Sign in' : 'Create account'}>
            <div className="form-group">
              <label htmlFor="auth-username">Username</label>
              <div className="input-with-icon">
                <User size={15} className="input-icon" />
                <input
                  id="auth-username"
                  name="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your username' : 'Choose a username'}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  minLength={mode === 'signup' ? 2 : undefined}
                  maxLength={mode === 'signup' ? 64 : undefined}
                  aria-describedby={mode === 'signup' ? 'auth-username-hint' : undefined}
                  disabled={Boolean(loading) || (mode === 'signup' && !allowSignups)}
                  autoFocus
                  required
                />
              </div>
              {mode === 'signup' && <p id="auth-username-hint" className="auth-field-hint">Use 2–64 characters.</p>}
            </div>

            <div className="form-group">
              <label htmlFor="auth-password">Password</label>
              <div className="input-with-icon auth-password-field">
                <Lock size={15} className="input-icon" />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'Create a password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={mode === 'signup' ? 8 : undefined}
                  maxLength={mode === 'signup' ? 1024 : undefined}
                  aria-describedby={mode === 'signup' ? 'auth-password-hint' : undefined}
                  disabled={Boolean(loading) || (mode === 'signup' && !allowSignups)}
                  required
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                  disabled={Boolean(loading) || (mode === 'signup' && !allowSignups)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {mode === 'signup' && <p id="auth-password-hint" className="auth-field-hint">At least 8 characters. A longer, unique password is best.</p>}
            </div>

            <button
              type="submit"
              className="primary-submit-btn"
              disabled={Boolean(loading) || (mode === 'signup' && !allowSignups)}
            >
              <span>
                {loading === 'login' || loading === 'signup'
                  ? loading === 'signup' ? 'Creating account…' : 'Signing in…'
                  : mode === 'login'
                  ? 'Sign In'
                  : 'Create Account'}
              </span>
              <ArrowRight size={16} />
            </button>
          </form>

          {demoAvailable && <><div className="auth-divider">
            <span>JUST EXPLORING?</span>
          </div>

          <button
            type="button"
            className="demo-login-btn"
            onClick={handleDemoQuickLogin}
            disabled={Boolean(loading)}
          >
            <Sparkles size={15} className="demo-sparkle" />
            <span>{loading === 'demo' ? 'Opening demo…' : 'Explore the Demo'}</span>
          </button>
          <p className="auth-demo-hint">Try a shared workspace. No account needed.</p></>}

          <div className="auth-feature-pills">
            <div className="feature-mini">
              <CheckCircle2 size={13} />
              <span>Opens where you left off</span>
            </div>
            <div className="feature-mini">
              <GitBranch size={13} />
              <span>A map and notes in one</span>
            </div>
            <div className="feature-mini">
              <Star size={13} />
              <span>Saves as you type</span>
            </div>
          </div>
        </div>
      </div>
      {showThemePicker && <ThemePicker theme={theme} onSelectTheme={onSelectTheme} preferenceSaved={preferenceSaved}
        onClose={() => setShowThemePicker(false)} />}
    </div>
  );
}
