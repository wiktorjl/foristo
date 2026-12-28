import { BookOpen, Code2, PenLine } from 'lucide-react';

const NOTE_MODES = [
  { id: 'live', label: 'Live preview', short: 'Live', icon: PenLine, hint: 'Rendered as you write; the line you are on shows its Markdown' },
  { id: 'source', label: 'Source', short: 'Source', icon: Code2, hint: 'Plain Markdown, every character visible' },
  { id: 'reading', label: 'Reading', short: 'Reading', icon: BookOpen, hint: 'Rendered only; double-click the text to edit it' }
];

// How a note is shown, wherever notes are written. As in any group of radio
// buttons, Tab reaches the chosen one and the arrow keys move between them.
export default function NoteModeSwitch({ mode, onModeChange }) {
  return <div className="note-mode-switch" role="radiogroup" aria-label="Note view" onKeyDown={(event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (NOTE_MODES.findIndex((entry) => entry.id === mode) + step + NOTE_MODES.length) % NOTE_MODES.length;
    event.currentTarget.children[next].focus();
    onModeChange(NOTE_MODES[next].id, { focus: false });
  }}>
    {NOTE_MODES.map(({ id, label, short, icon: Icon, hint }) => <button key={id} type="button" role="radio" aria-checked={mode === id}
      aria-label={label} tabIndex={mode === id ? 0 : -1} data-testid={`view-mode-${id}`} className={mode === id ? 'active' : ''}
      title={`${label}: ${hint}${id === 'reading' || mode === 'reading' ? ' (Ctrl/⌘+E toggles reading)' : ''}`}
      onClick={() => onModeChange(id)}><Icon size={14} aria-hidden="true" /><span>{short}</span></button>)}
  </div>;
}
