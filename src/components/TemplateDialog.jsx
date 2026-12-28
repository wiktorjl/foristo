import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Search, Trash2, X } from 'lucide-react';
import { BUILT_IN_TEMPLATES } from '../../shared/builtInTemplates.mjs';
import { NODE_COLORS } from '../../shared/formatting.mjs';
import { MAX_TEMPLATE_DESCRIPTION_LENGTH, MAX_TEMPLATE_NAME_LENGTH, templateOutline } from '../../shared/templates.mjs';
import { api } from '../utils/api';
import { outlineGraph } from '../utils/templateGraphs.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import useMobileLayout from '../utils/useMobileLayout';
import { isMobileLayout } from '../utils/responsiveLayout.mjs';
import './TemplateDialog.css';

const OWN = 'Your templates';
const plural = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;
const colorOf = (id) => NODE_COLORS.find((color) => color.id === id)?.hex;
const builtIn = BUILT_IN_TEMPLATES.map(({ outline, ...template }) => {
  const graph = outlineGraph(outline);
  return { ...template, id: `built-in:${template.id}`, graph, outline: templateOutline(graph), idea_count: graph.nodes.length };
});

// A template's first levels as an indented outline. A new project's name takes
// the place of its root's label, unless it holds several branches.
function TemplatePreview({ template, projectName, children }) {
  const named = projectName && template.outline.filter((row) => row.depth === 0).length === 1;
  const rest = template.idea_count - template.outline.length;
  return <div className="template-preview">
    <div className="template-preview-text">
      <strong>{template.name}</strong>
      {template.description && <p>{template.description}</p>}
      <small>{plural(template.idea_count, 'idea')}{template.file_count ? ` · ${plural(template.file_count, 'file')}` : ''}{template.graph ? '' : ' · Your template'}</small>
    </div>
    {children}
    <ul className="template-outline" aria-label={`Ideas in ${template.name}`}>
      {template.outline.map((row, index) => <li key={index} style={{ '--depth': row.depth, '--dot': colorOf(row.color) }}>{named && index === 0 ? projectName : row.label}</li>)}
      {rest > 0 && <li className="template-outline-rest">and {plural(rest, 'more idea')}</li>}
    </ul>
  </div>;
}

// The gallery of built-in and personal templates. In create mode the chosen one
// becomes a new project; in insert mode it goes below an idea of the open one.
export default function TemplateDialog({ mode, parentLabel, onCreate, onInsert, onClose }) {
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const editRef = useRef(null);
  const busyRef = useRef(false);
  const [own, setOwn] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [chosenId, setChosenId] = useState(null);
  const [title, setTitle] = useState('');
  const [panel, setPanel] = useState(null);
  const [draft, setDraft] = useState({ name: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mobile = useMobileLayout();
  const creating = mode === 'create';

  const load = async () => {
    setLoadError('');
    try { setOwn((await api.getTemplates()).templates); } catch (failure) { setLoadError(failure.message); }
  };
  useEffect(() => { load(); }, []);

  const groups = useMemo(() => {
    const text = query.trim().toLowerCase();
    const matches = (template) => !text || `${template.name} ${template.description} ${template.group || OWN}`.toLowerCase().includes(text);
    const all = [...(own || []).map((template) => ({ ...template, group: OWN })), ...builtIn].filter(matches);
    return [...new Set(all.map((template) => template.group))].map((group) => [group, all.filter((template) => template.group === group)]);
  }, [own, query]);
  const shown = groups.flatMap(([, templates]) => templates);
  const chosen = shown.find((template) => template.id === chosenId) || shown[0];

  const projectName = title.trim() || chosen?.name;

  const closePanel = () => {
    setPanel(null); setError('');
    requestAnimationFrame(() => listRef.current?.querySelector('input:checked')?.focus());
  };
  const close = () => { if (!busyRef.current) (panel ? closePanel : onClose)(); };
  // On a phone the search field would open the keyboard over the list.
  const [initialFocusRef] = useState(() => isMobileLayout() ? dialogRef : searchRef);
  useDialogFocus(true, dialogRef, close, initialFocusRef);
  useEffect(() => { if (panel) editRef.current?.focus(); }, [panel]);

  const run = async (action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try { await action(); } catch (failure) { setError(failure.message || 'That did not work. Please try again.'); }
    busyRef.current = false;
    setBusy(false);
  };
  // Kept, so that trying again uses the same graph.
  const graphsRef = useRef(new Map());
  const loadGraph = async (template) => {
    if (template.graph) return template.graph;
    const key = `${template.id} ${template.updated_at}`;
    if (!graphsRef.current.has(key)) graphsRef.current.set(key, { ...(await api.getTemplate(template.id)).template.content, templateId: template.id });
    return graphsRef.current.get(key);
  };
  const submit = (event) => {
    event.preventDefault();
    if (panel) {
      run(async () => {
        if (panel === 'delete') await api.deleteTemplate(chosen.id);
        else await api.updateTemplate(chosen.id, draft);
        setOwn((await api.getTemplates()).templates);
        closePanel();
      });
      return;
    }
    if (!chosen) return;
    run(async () => {
      const graph = await loadGraph(chosen);
      if (creating && !await onCreate(graph, projectName)) throw new Error('The project was not created. Check your connection and try again.');
      if (!creating) await onInsert(graph, chosen.name);
      onClose();
    });
  };

  if (panel) {
    const removing = panel === 'delete';
    return <div className="confirm-modal-backdrop" onClick={close}>
      <form ref={dialogRef} className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="template-dialog-title" tabIndex={-1}
        aria-busy={busy} onClick={(event) => event.stopPropagation()} onSubmit={submit}>
        <h2 id="template-dialog-title" className="confirm-modal-title">{removing ? `Delete the template “${chosen.name}”?` : 'Edit template'}</h2>
        {removing ? <p className="confirm-modal-desc">Projects and branches made from it stay as they are. This cannot be undone.</p> : <>
          <label className="template-field">Name
            <input ref={editRef} type="text" value={draft.name} maxLength={MAX_TEMPLATE_NAME_LENGTH} required
              onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className="template-field">Description
            <textarea rows={3} value={draft.description} maxLength={MAX_TEMPLATE_DESCRIPTION_LENGTH}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        </>}
        {error && <p role="alert" className="rail-form-error">{error}</p>}
        <div className="confirm-modal-actions">
          <button ref={removing ? editRef : undefined} type="button" className="confirm-btn cancel" onClick={close} disabled={busy}>Cancel</button>
          <button type="submit" className={`confirm-btn ${removing ? 'danger' : 'template-primary'}`} disabled={busy || (!removing && !draft.name.trim())}>
            {removing ? 'Delete template' : 'Save changes'}</button>
        </div>
      </form>
    </div>;
  }

  const preview = chosen && <TemplatePreview template={chosen} projectName={creating && projectName}>
    {!chosen.graph && <div className="template-manage">
      <button type="button" onClick={() => { setDraft({ name: chosen.name, description: chosen.description }); setError(''); setPanel('edit'); }}>
        <Pencil size={14} aria-hidden="true" />Rename</button>
      <button type="button" className="danger" onClick={() => { setError(''); setPanel('delete'); }}>
        <Trash2 size={14} aria-hidden="true" />Delete</button>
    </div>}
  </TemplatePreview>;

  return <div className="confirm-modal-backdrop" onClick={close}>
    <form ref={dialogRef} className="confirm-modal template-dialog" role="dialog" aria-modal="true" aria-labelledby="template-dialog-title"
      tabIndex={-1} aria-busy={busy} onClick={(event) => event.stopPropagation()} onSubmit={submit}>
      <header className="template-header">
        <h2 id="template-dialog-title" className="confirm-modal-title">{creating ? 'New project from a template' : 'Insert a template'}</h2>
        <button type="button" className="template-close" onClick={close} aria-label="Close templates"><X size={18} /></button>
      </header>
      <div className="template-search">
        <Search size={15} aria-hidden="true" />
        <input ref={searchRef} type="search" aria-label="Search templates" placeholder="Search templates…" value={query} autoComplete="off"
          onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return;
            event.preventDefault();
            listRef.current?.querySelector('input:checked')?.focus();
          }} />
      </div>
      <div className="template-body">
        <div ref={listRef} className="template-list">
          {groups.map(([group, templates]) => <fieldset key={group}>
            <legend>{group}</legend>
            {templates.map((template) => <div key={template.id}>
              <label className="template-option">
                <input type="radio" name="template" value={template.id} checked={template === chosen} onChange={() => { setChosenId(template.id); setError(''); }} />
                <span><strong>{template.name}</strong><small>{template.description || plural(template.idea_count, 'idea')}</small></span>
              </label>
              {mobile && template === chosen && preview}
            </div>)}
          </fieldset>)}
          {!shown.length && <p className="template-note" role="status">No templates match “{query.trim()}”.</p>}
          {!own && !loadError && <p className="template-note" role="status">Loading your templates…</p>}
          {loadError && <p className="template-note" role="alert">Your own templates could not be loaded. {loadError} <button type="button" className="template-link" onClick={load}>Retry</button></p>}
          {own?.length === 0 && !query.trim() && <p className="template-note">Your own templates appear here. To add one, choose “Save branch as template…” in an idea’s menu or “Save as template” in the project menu.</p>}
        </div>
        {!mobile && preview}
      </div>
      {error && <p role="alert" className="rail-form-error">{error}</p>}
      <footer className="template-footer">
        {creating ? <label className="template-field">Project name
          <input type="text" maxLength={200} value={title} placeholder={chosen?.name} autoComplete="off"
            onChange={(event) => setTitle(event.target.value)} /></label>
          : <p className="confirm-modal-desc">It is added inside “{parentLabel || 'Untitled'}”. You can undo this.</p>}
        <button type="submit" className="confirm-btn template-primary" disabled={busy || !chosen}>
          {creating ? busy ? 'Creating…' : 'Create project' : busy ? 'Inserting…' : 'Insert'}</button>
      </footer>
    </form>
  </div>;
}
