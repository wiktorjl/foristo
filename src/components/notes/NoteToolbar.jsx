import { ChevronRight, FolderInput, Mic, Network, PanelLeftOpen, Sparkles, Trash2 } from 'lucide-react';
import InsertImageButton from './InsertImageButton';
import NoteModeSwitch from './NoteModeSwitch';

const STATUS_LABELS = {
  saved: 'Saved', saving: 'Saving…', retrying: 'Offline · retrying',
  conflict: 'Changed elsewhere', missing: 'Deleted elsewhere', error: 'Not saved'
};

// The note's own toolbar, above it: the notes it is inside on the left; whether
// it is saved, how it is shown and what can be done with it on the right. The
// top bar stays the same in every view, so none of this goes there, and the
// mode switch is a quiet tool rather than a second row of views.
export default function NoteToolbar({ note, path, isRoot, status, mode, onModeChange, sidebarOpen, onShowSidebar, onOpen, onShowOnMap, onMove, onDelete, onInsertImages, uploadingImages = false, onVoice, aiOpen, onToggleAI }) {
  return <header className="note-header" aria-label="Note toolbar">
    <div className="note-toolbar-leading">
      {!sidebarOpen && <button type="button" className="notes-icon-button notes-show-sidebar" onClick={onShowSidebar}
        aria-label="Show notes list" title="Show notes list"><PanelLeftOpen size={16} aria-hidden="true" /></button>}
      <nav className="note-breadcrumbs" aria-label="Note location">
        {path.map((folder) => <span key={folder.id}>
          <button type="button" onClick={() => onOpen(folder.id)}>{folder.title || 'Untitled'}</button><ChevronRight size={12} aria-hidden="true" />
        </span>)}
        <span className="note-breadcrumb-current">{note.title || 'Untitled'}</span>
      </nav>
    </div>
    <div className="note-toolbar-actions">
      <span className={`note-save-status status-${status}`} role="status" aria-live="polite">{STATUS_LABELS[status]}</span>
      <NoteModeSwitch mode={mode} onModeChange={onModeChange} />
      <span className="note-toolbar-divider" aria-hidden="true" />
      <InsertImageButton className="notes-icon-button" uploading={uploadingImages} onFiles={onInsertImages} />
      <button type="button" className="notes-icon-button notes-voice" aria-label="Add voice note" aria-haspopup="dialog" title="Speak and have it written into this note"
        onClick={onVoice}><Mic size={16} aria-hidden="true" /></button>
      <button type="button" className={`notes-icon-button notes-ai-toggle${aiOpen ? ' active' : ''}`} aria-label="AI assistant"
        aria-pressed={aiOpen} title={aiOpen ? 'Hide AI assistant' : 'AI assistant: chat about this note and let AI edit it'}
        onClick={onToggleAI}><Sparkles size={16} aria-hidden="true" /></button>
      <button type="button" className="notes-icon-button note-show-on-map" aria-label="Show on mind map" title="Show on mind map" onClick={() => onShowOnMap(note.id)}><Network size={16} aria-hidden="true" /></button>
      {!isRoot && <>
        <button type="button" className="notes-icon-button" aria-label="Move note" title="Move into another note" onClick={() => onMove(note.id)}><FolderInput size={16} aria-hidden="true" /></button>
        <button type="button" className="notes-icon-button danger" aria-label="Delete note" title="Delete note" onClick={() => onDelete(note.id)}><Trash2 size={16} aria-hidden="true" /></button>
      </>}
    </div>
  </header>;
}
