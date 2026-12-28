import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Moon, Palette, Search, Sun, X } from 'lucide-react';
import { THEMES, THEME_CATEGORIES } from '../themes.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import './ThemePicker.css';

function ThemePreview({ theme }) {
  const color = (token) => theme.tokens[`--${token}`];
  return <svg className="theme-preview" viewBox="0 0 240 92" aria-hidden="true" focusable="false"
    style={{ background: color('bg-canvas') }}>
    <path d="M77 46H113Q123 46 123 36V25H156M123 36V67H156" fill="none"
      stroke={color('edge-trunk')} strokeWidth="2" strokeLinecap="round" />
    <rect x="18" y="31" width="70" height="30" rx="7" fill={color('bg-node-root')} stroke={color('accent-primary')} />
    <rect x="151" y="12" width="69" height="26" rx="6" fill={color('bg-node')} stroke={color('border-strong')} />
    <rect x="151" y="54" width="69" height="26" rx="6" fill={color('bg-node')} stroke={color('border-strong')} />
    <path d="M31 46H72M163 25H205M163 67H195" stroke={color('text-secondary')} strokeWidth="3" strokeLinecap="round" />
    <circle cx="123" cy="46" r="3" fill={color('accent-primary')} />
  </svg>;
}

export default function ThemePicker({ theme, onSelectTheme, preferenceSaved, onClose }) {
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const closeRef = useRef(null);
  const scrollRef = useRef(null);
  const [touchInput] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  // On touch screens, show the palettes without opening the software keyboard.
  useDialogFocus(true, dialogRef, onClose, touchInput ? closeRef : searchRef);
  const searchText = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const filtered = THEMES.filter((item) => (category === 'All' || item.category === category)
    && searchText(`${item.name} ${item.description} ${item.category}`).includes(searchText(query.trim())));
  const resetScroll = () => { scrollRef.current?.scrollTo({ top: 0 }); };

  return createPortal(<div className="theme-picker-backdrop" onClick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="theme-picker" role="dialog" aria-modal="true" aria-labelledby="theme-picker-title"
      aria-describedby="theme-picker-description" ref={dialogRef} tabIndex={-1}>
      <header className="theme-picker-header">
        <div className="theme-picker-heading">
          <Palette size={22} aria-hidden="true" />
          <div><h2 id="theme-picker-title">Choose a theme</h2>
            <p id="theme-picker-description">A different atmosphere for your ideas. Select a palette to apply it instantly.</p></div>
        </div>
        <button ref={closeRef} className="theme-picker-close" type="button" aria-label="Close theme picker" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="theme-picker-tools">
        <label className="theme-search">
          <Search size={16} aria-hidden="true" />
          <input ref={searchRef} type="search" aria-label="Search themes" placeholder="Search themes…" value={query}
            onChange={(event) => { setQuery(event.target.value); resetScroll(); }} />
        </label>
        <div className="theme-categories" role="group" aria-label="Theme categories">
          {['All', ...THEME_CATEGORIES].map((name) => <button key={name} type="button" aria-pressed={category === name}
            onClick={() => { setCategory(name); resetScroll(); }}>{name}</button>)}
        </div>
      </div>
      <div className="theme-picker-body" ref={scrollRef}>
        <p className="theme-results-count" role="status">{filtered.length} {filtered.length === 1 ? 'theme' : 'themes'}</p>
        <div className="theme-grid" role="group" aria-label="Color themes">
          {filtered.map((item) => <button type="button" className="theme-card" key={item.id}
            aria-label={item.name} aria-pressed={theme.id === item.id} aria-describedby={`theme-description-${item.id}`}
            onClick={() => onSelectTheme(item.id)}>
            <ThemePreview theme={item} />
            <span className="theme-card-info">
              <span className="theme-card-title"><span>{item.name}</span>
                {theme.id === item.id && <Check size={16} aria-hidden="true" />}</span>
              <span className="theme-card-meta">
                <span>{item.mode === 'light' ? <Sun size={12} aria-hidden="true" /> : <Moon size={12} aria-hidden="true" />}{item.category}</span>
                <span className="theme-swatches" aria-hidden="true">
                  {['--accent-primary', '--accent-star', '--accent-emerald'].map((token) =>
                    <i key={token} style={{ background: item.tokens[token] }} />)}
                </span>
              </span>
            </span>
            <span className="sr-only" id={`theme-description-${item.id}`}>{item.description}</span>
          </button>)}
        </div>
        {!filtered.length && <div className="theme-empty"><p>No themes match your search.</p>
          <button type="button" onClick={() => { setQuery(''); setCategory('All'); searchRef.current?.focus(); }}>Show all themes</button></div>}
      </div>
      <footer className="theme-picker-footer">
        <div><p aria-live="polite">Current theme: <strong>{theme.name}</strong></p>
          <p className="theme-preference-note" role={preferenceSaved ? undefined : 'status'}>
            {preferenceSaved ? 'Saved in this browser. Applies to all projects.' : 'Applied for this visit. Your browser could not save this preference.'}
          </p></div>
        <button className="theme-picker-done" type="button" onClick={onClose}>Done</button>
      </footer>
    </section>
  </div>, document.body);
}
