import { useMemo, useRef, useState } from 'react';
import { Check, Download, Edit3, Folder, History, ImageDown, LayoutTemplate, ListChecks, Play, Plus, Presentation, Search, Star, Trash2, Upload,
  X } from 'lucide-react';
import './ProjectSwitcher.css';
import { isComposing } from '../utils/composition.mjs';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

// The one place for projects: find, open, create or import one on the left;
// manage the open project and jump to its key ideas on the right. Phones get
// the same sections stacked in a single scrolling sheet.
export default function ProjectSwitcher({
  maps, currentMap, nodes, lastEditedNode, selectedNodeId, starredOnlyFilter, setStarredOnlyFilter,
  initialMode = 'find', onClose, onSelectMap, onCreateMap, onOpenTemplates, onSaveTemplate, onImportProject, onRename,
  onOpenVersionHistory, onOpenTasks, onOpenTour, onPresentTour, onExportProject, onExportImage, onDeleteProject, onJumpToLastEdited, onFocusNode
}) {
  const [mode, setMode] = useState(initialMode);
  const [query, setQuery] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const switcherRef = useRef(null);
  const findRef = useRef(null);
  const nameRef = useRef(null);

  const trimmed = query.trim();
  const filtered = useMemo(() => {
    const needle = trimmed.toLowerCase();
    return needle ? maps.filter((map) => map.title.toLowerCase().includes(needle)) : maps;
  }, [maps, trimmed]);
  const exactMatch = filtered.some((map) => map.title.trim().toLowerCase() === trimmed.toLowerCase());
  const starredNodes = useMemo(() => nodes.filter((node) => node.is_starred), [nodes]);

  const startCreating = (title = trimmed) => {
    setNewTitle(title); setCreateError(''); setMode('create');
    if (switcherRef.current) switcherRef.current.scrollTop = 0;
    requestAnimationFrame(() => nameRef.current?.focus());
  };
  const stopCreating = () => {
    if (creating) return;
    setMode('find'); setCreateError('');
    requestAnimationFrame(() => findRef.current?.focus());
  };
  const create = async (title) => {
    if (creating || !title.trim()) return;
    setCreating(true); setCreateError('');
    try {
      const clean = title.trim();
      if (await onCreateMap({ title: clean, rootLabel: clean }) === false) {
        setCreateError('Could not create the project. Please try again.');
        return;
      }
      onClose();
    } catch (error) {
      setCreateError(error.message || 'Could not create the project.');
    } finally {
      setCreating(false);
    }
  };

  const projectMeta = (map) => plural(map.node_count ?? 1, 'idea');

  const findBox = mode === 'create' ? (
    <form className="switcher-search switcher-create" onSubmit={(event) => { event.preventDefault(); create(newTitle); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stopCreating(); } }}>
      <Plus size={15} aria-hidden="true" />
      <input ref={nameRef} type="text" aria-label="New project name" placeholder="Name your new project" maxLength={200}
        value={newTitle} onChange={(event) => setNewTitle(event.target.value)} disabled={creating} autoComplete="off" />
      <button type="button" className="switcher-ghost-btn" onClick={stopCreating} disabled={creating}
        aria-label="Cancel new project" title="Cancel (Esc)"><X size={15} /></button>
      <button type="submit" className="switcher-primary-btn" disabled={creating || !newTitle.trim()}>
        {creating ? 'Creating…' : 'Create project'}</button>
    </form>
  ) : (
    <div className="switcher-search">
      <Search size={15} aria-hidden="true" />
      <input ref={findRef} type="search" aria-label="Find or create a project" placeholder="Find or create a project…"
        value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" enterKeyHint="go"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposing(event)) return;
          event.preventDefault();
          if (filtered.length) onSelectMap(filtered[0].id);
          else if (trimmed) create(trimmed);
        }} />
      <span className="switcher-total" aria-hidden="true">{plural(maps.length, 'project')}</span>
    </div>
  );

  const searching = mode === 'find' && Boolean(trimmed);
  return <div ref={switcherRef} className={`settings-popover project-switcher${currentMap ? '' : ' no-project'}${searching ? ' searching' : ''}`} id="project-switcher"
    role="dialog" aria-label="Projects" data-shortcut-scope="popover" tabIndex={-1}>
    {findBox}
    {createError && <p role="alert" className="rail-form-error switcher-error">{createError}</p>}
    <div className="switcher-columns">
      <section className="switcher-projects" aria-label="All projects">
        <div className="popover-section-title">Projects</div>
        <div className="switcher-project-list" role="list">
          {filtered.map((map) => {
            const current = map.id === currentMap?.id;
            return <div role="listitem" key={map.id}>
              <button type="button" className={`switcher-project${current ? ' current' : ''}`}
                aria-current={current ? 'page' : undefined} aria-label={`Open project ${map.title}`}
                onClick={() => onSelectMap(map.id)} title={map.title}>
                <Folder size={15} aria-hidden="true" />
                <span className="switcher-project-copy">
                  <span className="switcher-project-name">{map.title}</span>
                  <span className="switcher-project-meta">{projectMeta(map)}</span>
                </span>
                {current && <Check size={15} className="switcher-current-mark" aria-hidden="true" />}
              </button>
            </div>;
          })}
          {mode === 'find' && trimmed && !exactMatch && <div role="listitem">
            <button type="button" className="switcher-project switcher-create-row" onClick={() => create(trimmed)} disabled={creating}>
              <Plus size={15} aria-hidden="true" />
              <span className="switcher-project-copy"><span className="switcher-project-name">Create “{trimmed}”</span>
                <span className="switcher-project-meta">New project{filtered.length ? '' : ' · Enter'}</span></span>
            </button>
          </div>}
        </div>
        {!filtered.length && !trimmed && <p className="switcher-empty" role="status">
          A fresh space for your next idea. Create a project to get started.</p>}
        <div className="switcher-project-actions">
          <button type="button" className="popover-menu-item switcher-new-project" aria-expanded={mode === 'create'}
            onClick={() => mode === 'create' ? stopCreating() : startCreating('')}><Plus size={15} /><span>New project</span></button>
          <button type="button" className="popover-menu-item" aria-label="New project from a template" onClick={onOpenTemplates}>
            <LayoutTemplate size={15} /><span>Templates</span></button>
          {onImportProject && <button type="button" className="popover-menu-item" aria-label="Import project" onClick={onImportProject}>
            <Download size={15} /><span>Import</span></button>}
        </div>
      </section>

      {currentMap && <div className="switcher-side">
      <section className="switcher-current" aria-label="This project">
        <div className="popover-section-title">This project</div>
        <div className="switcher-current-card">
          <strong title={currentMap.title}>{currentMap.title}</strong>
          <span>{projectMeta(maps.find((map) => map.id === currentMap.id) || currentMap)}</span>
        </div>
        <div className="switcher-actions">
          <button type="button" className="popover-menu-item" aria-label="Rename current project" onClick={onRename}><Edit3 size={15} /><span>Rename</span></button>
          <button type="button" className="popover-menu-item version-history-trigger" aria-label="Version history" onClick={onOpenVersionHistory}>
            <History size={15} /><span>Version history</span><span className="project-menu-version">v{currentMap.version ?? 1}</span></button>
          <button type="button" className="popover-menu-item" aria-label="Tasks" onClick={onOpenTasks}><ListChecks size={15} /><span>Tasks</span></button>
          <button type="button" className="popover-menu-item" aria-label="Presentation tour" onClick={onOpenTour}><Presentation size={15} /><span>Presentation tour</span></button>
          {onPresentTour && <button type="button" className="popover-menu-item" onClick={onPresentTour}><Play size={15} /><span>Present tour</span></button>}
          <button type="button" className="popover-menu-item" aria-label="Export project" onClick={onExportProject}><Upload size={15} /><span>Export</span></button>
          <button type="button" className="popover-menu-item" onClick={onExportImage}><ImageDown size={15} /><span>Export image or PDF</span></button>
          <button type="button" className="popover-menu-item" aria-label="Save project as template" onClick={onSaveTemplate}><LayoutTemplate size={15} /><span>Save as template</span></button>
          {onDeleteProject && <button type="button" className="popover-menu-item danger" aria-label="Delete project" onClick={onDeleteProject}><Trash2 size={15} /><span>Delete</span></button>}
        </div>
      </section>

        {(lastEditedNode || starredNodes.length > 0) && <section className="switcher-jump" aria-label="Jump to">
          <div className="popover-section-title switcher-jump-title">Jump to</div>
          {lastEditedNode && <button type="button" className="popover-menu-item switcher-jump" onClick={onJumpToLastEdited}
            aria-label={`Last edited: ${lastEditedNode.label}`} title={`Focus ${lastEditedNode.label}`}>
            <History size={15} aria-hidden="true" /><span className="switcher-jump-label"><small>Last edited</small>{lastEditedNode.label}</span>
            <kbd className="kbd-mini" aria-hidden="true">L</kbd></button>}
          {starredNodes.length > 0 && <div className="switcher-starred">
            <div className="switcher-starred-header">
              <span>Starred ideas <span className="switcher-total">{starredNodes.length}</span></span>
              <button type="button" className={`switcher-chip${starredOnlyFilter ? ' active' : ''}`}
                aria-label={`Highlight starred ideas (${starredNodes.length})`} aria-pressed={starredOnlyFilter}
                onClick={() => setStarredOnlyFilter((value) => !value)}
                title={starredOnlyFilter ? 'Stop highlighting starred ideas' : 'Highlight starred ideas on the map'}>
                <Star size={12} fill={starredOnlyFilter ? 'currentColor' : 'none'} aria-hidden="true" />Highlight</button>
            </div>
            <div className="switcher-starred-list">
              {starredNodes.map((node) => <button key={node.id} type="button"
                className={`popover-menu-item switcher-starred-item${node.id === selectedNodeId ? ' selected' : ''}`}
                onClick={() => onFocusNode(node.id)} title={node.label}>
                <Star size={13} className="star-gold" fill="currentColor" aria-hidden="true" /><span>{node.label}</span></button>)}
            </div>
          </div>}
        </section>}
      </div>}
    </div>
  </div>;
}
