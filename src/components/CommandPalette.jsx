import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Search, FolderGit2, Plus, Star, CornerDownLeft, Trash2, X, Zap, FileText, MoreHorizontal } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';
import { api } from '../utils/api';
import { finderMatches } from '../utils/finderMatches.mjs';
import { noteExcerpt } from '../utils/noteExcerpt.mjs';
import './CommandPalette.css';
import { isComposing } from '../utils/composition.mjs';

// Where an idea sits, without the root when the project already has its name.
// Of a long way down, the end tells the most.
function placeOf({ path = [], map_title: title }) {
  const names = path[0] === title ? path.slice(1) : path;
  return `${names.length > 3 ? '… › ' : ''}${names.slice(-3).join(' › ')}`;
}

export default function CommandPalette({
  isOpen, onClose, maps, allNodes, pendingNodeIds, currentMapId, onSelectMap,
  onSelectMapAndJumpLastEdited, onSelectNodeInMap, onCreateMap, onDeleteMap, actions
}) {
  const [query, setQuery] = useState('');
  const [remoteMatches, setRemoteMatches] = useState(null);
  const [searchError, setSearchError] = useState('');
  const [newMapTitle, setNewMapTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [projectMenuId, setProjectMenuId] = useState(null);
  const projectMenuRef = useRef(null);
  const projectMenuTriggerRef = useRef(null);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  const closeProjectMenu = () => {
    setProjectMenuId(null);
    projectMenuTriggerRef.current?.focus({ preventScroll: true });
  };
  useDialogFocus(isOpen, dialogRef, () => projectMenuId ? closeProjectMenu() : onClose(), inputRef);

  useEffect(() => {
    if (!projectMenuId) return;
    projectMenuRef.current?.querySelector('.finder-project-menu button')?.focus();
    const dismiss = (event) => {
      if (!projectMenuRef.current?.contains(event.target)) setProjectMenuId(null);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [projectMenuId]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setNewMapTitle('');
    setCreating(false);
    setActiveIndex(0);
    setProjectMenuId(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setSearchError('');
    const timer = setTimeout(() => {
      api.searchNodes(query.trim(), currentMapId).then(({ nodes, paths = {} }) => {
        if (active) setRemoteMatches({ query: query.trim().toLowerCase(), mapId: currentMapId, nodes: (nodes || []).map((node) => ({ ...node, path: paths[node.id] })) });
      }).catch(() => { if (active) setSearchError('Search is limited to projects opened in this tab until the server is reachable.'); });
    }, query.trim() ? 120 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [query, currentMapId, isOpen]);

  const filteredMaps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return maps;
    return maps.filter((m) => m.title.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q));
  }, [maps, query]);

  const matchingNodes = useMemo(() => {
    if (!isOpen) return [];
    const q = query.trim().toLowerCase();
    return finderMatches({ query: q, currentMapId, localNodes: allNodes || [], pendingNodeIds: pendingNodeIds || [],
      remoteNodes: !searchError && remoteMatches?.query === q && remoteMatches.mapId === currentMapId ? remoteMatches.nodes : null });
  }, [isOpen, allNodes, query, currentMapId, remoteMatches, pendingNodeIds, searchError]);

  // Commands, once part of their name is typed: { id, label, keywords, icon,
  // shortcut, disabled, onSelect }, as in the menu of an idea. They come last, so
  // they never take the place of a project or idea that Enter would open.
  const matchingActions = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? actions.filter(({ label, keywords = '', disabled }) => !disabled
      && words.every((word) => `${label} ${keywords}`.toLowerCase().includes(word))) : [];
  }, [actions, query]);

  const results = useMemo(() => [
    ...filteredMaps.map((map) => ({ type: 'map', item: map })),
    ...matchingNodes.map((item) => ({ type: 'node', item })),
    ...matchingActions.map((item) => ({ type: 'action', item }))
  ], [filteredMaps, matchingNodes, matchingActions]);
  const selectedIndex = Math.min(activeIndex, Math.max(0, results.length - 1));

  useEffect(() => {
    if (!isOpen) return;
    dialogRef.current?.querySelector(`[data-result-index="${selectedIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, isOpen]);

  const activateResult = (result) => {
    if (!result) return;
    if (result.type === 'action') { onClose(); result.item.onSelect(); return; }
    if (result.type === 'map') onSelectMap(result.item.id);
    else onSelectNodeInMap(result.item.map_id, result.item.id);
    onClose();
  };

  const handleSearchKeyDown = (event) => {
    if (isComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length) setActiveIndex((selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      activateResult(results[selectedIndex]);
    }
  };

  const beginCreate = () => {
    setNewMapTitle(query.trim());
    setCreating(true);
  };

  const handleQuickCreate = async (event) => {
    event.preventDefault();
    const title = newMapTitle.trim();
    if (!title) return;
    onClose();
    await onCreateMap({ title, rootLabel: title });
  };

  const ideasSection = matchingNodes.length > 0 && <section className="cmd-section" aria-labelledby="finder-ideas-heading">
    <div className="cmd-section-header"><span id="finder-ideas-heading">{query.trim() ? `Matching ideas (${matchingNodes.length})` : 'Starred & recent ideas'}</span></div>
    <div className="cmd-node-list">
      {matchingNodes.map((node, nodeIndex) => {
        const index = filteredMaps.length + nodeIndex;
        return <button key={node.id} type="button" className={`cmd-node-row ${selectedIndex === index ? 'finder-result-selected' : ''}`}
          data-result-index={index} onClick={() => activateResult({ type: 'node', item: node })} onFocus={() => setActiveIndex(index)} aria-label={`Open idea ${node.label} in ${node.map_title}`} aria-description={placeOf(node) || undefined}>
          <span className="cmd-node-left">
            {node.is_starred ? <Star size={14} className="star-gold" fill="currentColor" /> : <FileText size={14} className="node-doc-icon" />}
            <span className="finder-node-text"><span className="cmd-node-label">{node.label}</span>
              {placeOf(node) && <span className="finder-node-place">{placeOf(node)}</span>}
              {node.description && <span className="cmd-node-snippet">{noteExcerpt(node.description, query.trim().toLowerCase())}</span>}
            </span>
          </span>
          <span className="cmd-node-right"><span className="cmd-node-map-badge">{node.map_title}</span><CornerDownLeft size={13} /></span>
        </button>;
      })}
    </div>
  </section>;

  const actionsSection = matchingActions.length > 0 && <section className="cmd-section" aria-labelledby="finder-actions-heading">
    <div className="cmd-section-header"><span id="finder-actions-heading">Commands ({matchingActions.length})</span></div>
    <div className="cmd-node-list">
      {matchingActions.map((action, actionIndex) => {
        const index = filteredMaps.length + matchingNodes.length + actionIndex;
        const Icon = action.icon;
        return <button key={action.id} type="button" className={`cmd-node-row ${selectedIndex === index ? 'finder-result-selected' : ''}`}
          data-result-index={index} onClick={() => activateResult({ type: 'action', item: action })} onFocus={() => setActiveIndex(index)}>
          <span className="cmd-node-left">{Icon && <Icon size={14} className="node-doc-icon" aria-hidden="true" />}<span className="cmd-node-label">{action.label}</span></span>
          <span className="cmd-node-right">{action.shortcut && <kbd>{action.shortcut}</kbd>}<CornerDownLeft size={13} /></span>
        </button>;
      })}
    </div>
  </section>;

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop finder-backdrop" onClick={onClose}>
      <div ref={dialogRef} className="cmd-palette finder-dialog" onClick={(event) => event.stopPropagation()}
        role="dialog" aria-modal="true" aria-label="Find projects, ideas and notes" tabIndex={-1}>
            <div className="finder-heading"><h2>Find projects, ideas & notes</h2>
              <button type="button" className="cmd-clear-btn" onClick={onClose} aria-label="Close finder"><X size={18} /></button>
            </div>
            <div className="cmd-search-header">
              <Search size={17} className="cmd-search-icon" aria-hidden="true" />
              <input ref={inputRef} type="search" className="cmd-search-input" placeholder="Search project names, ideas, or notes…"
                aria-label="Search projects, ideas and notes" aria-describedby="finder-keyboard-help finder-result-status"
                value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }} onKeyDown={handleSearchKeyDown} />
              {query && <button type="button" className="cmd-clear-btn" onClick={() => { setQuery(''); setActiveIndex(0); inputRef.current?.focus(); }} aria-label="Clear search"><X size={16} /></button>}
            </div>
            <div id="finder-result-status" className="finder-result-status" role="status">
              {query.trim() ? `${filteredMaps.length} projects · ${matchingNodes.length}${matchingNodes.length === 30 ? '+' : ''} ideas${matchingActions.length ? ` · ${matchingActions.length} ${matchingActions.length === 1 ? 'command' : 'commands'}` : ''}` : 'Your projects and starred ideas'}
              {results[selectedIndex] && <span className="finder-selection-announcement">. Selected {{ map: 'project', node: 'idea', action: 'command' }[results[selectedIndex].type]}: {results[selectedIndex].item.title || results[selectedIndex].item.label || 'Untitled'}</span>}
            </div>
            <div className="cmd-body">
              <section className="cmd-section" aria-labelledby="finder-projects-heading">
                <div className="cmd-section-header"><span id="finder-projects-heading">Projects ({filteredMaps.length})</span>
                  <button type="button" className="cmd-new-map-toggle" onClick={() => creating ? setCreating(false) : beginCreate()} aria-expanded={creating}>
                    <Plus size={13} /><span>{creating ? 'Cancel' : 'New project'}</span>
                  </button>
                </div>
                {creating && <form onSubmit={handleQuickCreate} className="new-map-inline-form">
                  <input type="text" aria-label="New project title" placeholder="Project title" maxLength={200} value={newMapTitle} onChange={(event) => setNewMapTitle(event.target.value)} autoFocus required />
                  <button type="submit" className="btn-primary-sm" disabled={!newMapTitle.trim()}><Plus size={14} /><span>Create project</span></button>
                </form>}
                <div className="cmd-map-list">
                  {filteredMaps.map((map, index) => (
                    <div key={map.id} className={`cmd-map-card ${map.id === currentMapId ? 'active' : ''} ${selectedIndex === index ? 'finder-result-selected' : ''}`}>
                      <button type="button" className="cmd-map-main finder-map-open" data-result-index={index}
                        onClick={() => activateResult({ type: 'map', item: map })} onFocus={() => setActiveIndex(index)} aria-label={`Open project ${map.title}`}>
                        <span className="cmd-map-title-row"><FolderGit2 size={16} className="map-folder-icon" />
                          <span className="cmd-map-title">{map.title}</span>
                          {map.id === currentMapId && <span className="active-map-pill">Current</span>}
                        </span>
                        <span className="cmd-map-desc">{map.node_count || 1} {(map.node_count || 1) === 1 ? 'idea' : 'ideas'}{map.last_edited_node_label ? ` · Last edited: ${map.last_edited_node_label}` : map.description ? ` · ${noteExcerpt(map.description)}` : ''}</span>
                      </button>
                      <div className="cmd-map-actions">
                        {map.last_edited_node_id && <button type="button" className="jump-last-edited-chip" onClick={() => { onSelectMapAndJumpLastEdited(map.id, map.last_edited_node_id); onClose(); }} aria-label={`Resume ${map.title} at last edited idea`}><Zap size={12} /><span>Resume</span></button>}
                        {/* Focusable for Safari, which gives a clicked button's focus to what is around it. */}
                        <div className="finder-project-overflow" tabIndex={-1} ref={projectMenuId === map.id ? projectMenuRef : undefined}>
                          <button type="button" className="finder-more-btn" aria-label={`Project actions for ${map.title}`} aria-expanded={projectMenuId === map.id}
                            onClick={(event) => { projectMenuTriggerRef.current = event.currentTarget; setProjectMenuId(projectMenuId === map.id ? null : map.id); }}><MoreHorizontal size={18} /></button>
                          {projectMenuId === map.id && <div className="finder-project-menu">
                            <button type="button" onClick={() => { onClose(); onDeleteMap(map); }} aria-label={`Delete project ${map.title}`}><Trash2 size={15} />Delete project</button>
                          </div>}
                        </div>
                      </div>
                    </div>
                  ))}
                  {filteredMaps.length === 0 && <p className="finder-empty-note">{query.trim() ? 'No matching projects.' : 'Create a project to start capturing ideas.'}</p>}
                </div>
              </section>
              {ideasSection}
              {actionsSection}
              {searchError && <p role="status">{searchError}</p>}
              {results.length === 0 && query.trim() && <div className="cmd-empty-create">
                <p>Nothing matches “{query.trim()}”. Try another search, or start a project with this name.</p>
                <button type="button" className="btn-primary-sm" onClick={beginCreate}><Plus size={14} /><span>New project</span></button>
              </div>}
            </div>
            <div className="cmd-footer" id="finder-keyboard-help"><div className="cmd-footer-hints">
              <span><kbd>↑ ↓</kbd> Choose result</span><span><kbd>Enter</kbd> Open</span><span><kbd>Tab</kbd> More actions</span><span><kbd>Esc</kbd> Close</span>
            </div></div>
      </div>
    </div>
  );
}
