import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import CommandLegend from './CommandLegend';
import ThemePicker from './ThemePicker';
import ProjectSwitcher from './ProjectSwitcher';
import AIActivityIndicator from './AIActivityIndicator';
import DialogErrorBoundary from './DialogErrorBoundary';
import useKeyboardScope from '../utils/useKeyboardScope';
import { activeKeyboardScope, hasKeyboardScope } from '../utils/keyboardScope.mjs';
import { isDefaultUiSettings } from '../utils/uiSettings.mjs';
import './TopBar.css';
import { isComposing } from '../utils/composition.mjs';
import { brand } from '../../shared/branding.mjs';
import { Search, Palette, LogOut, Settings, HelpCircle, Info,
  History, Network, Bot, ChevronDown, NotebookPen, SlidersHorizontal } from 'lucide-react';

const AISettings = lazy(() => import('./AISettings'));
const AboutDialog = lazy(() => import('./AboutDialog'));
const AccountSettings = lazy(() => import('./AccountSettings'));
const UISettings = lazy(() => import('./UISettings'));

const SAVE_LABELS = { saved: 'Saved', saving: 'Saving…', error: 'Not saved' };

// Menu entries that are shown at this screen size (some exist only on phones).
// The project switcher's search field is part of the arrow-key order.
const menuItems = (menu) => [...(menu?.querySelectorAll('.settings-popover :is(button, input):not(:disabled)') || [])]
  .filter((item) => item.getClientRects().length > 0);

export default function TopBar({ lenaOpen, user, maps, currentMap, saveStatus, nodes, lastEditedNode, selectedNode,
  starredOnlyFilter, setStarredOnlyFilter, onSelectMap, onCreateMap, onOpenTemplates, onSaveTemplate, onImportProject, onJumpToLastEdited,
  onFocusNode, projectMenuRequest, allowSignups, onToggleAllowSignups, theme, onSelectTheme,
  preferenceSaved, uiSettings, uiSettingsSaved, onUpdateUiSettings, onApplyUiPreset, onResetUiSettings,
  onOpenCommandPalette, showShortcutsModal, setShowShortcutsModal,
  onRenameMap, workspaceView, onWorkspaceViewChange, viewShortcutEnabled, mindMapViewRef, onOpenVersionHistory,
  onOpenTour, onPresentTour, onOpenTasks, onExportProject, onExportImage, onDeleteProject, onLogout,
  aiSetupRequest, onReloadAfterSaving, newBuildAvailable }) {
  // The top bar is the same in every view: the project, the views, Find and
  // Settings. Each view keeps its own tools in its own area below it.
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [openMenu, setOpenMenu] = useState(null);
  const [projectMenuMode, setProjectMenuMode] = useState('find');
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [showUiSettings, setShowUiSettings] = useState(false);
  const [aiView, setAIView] = useState(null);
  const [aiInitialSlot, setAIInitialSlot] = useState(null);
  const [showAbout, setShowAbout] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const settingsMenuRef = useRef(null);
  const settingsTriggerRef = useRef(null);
  const projectMenuRef = useRef(null);
  const projectTriggerRef = useRef(null);
  useKeyboardScope(openMenu === 'settings', settingsMenuRef);
  useKeyboardScope(openMenu === 'project', projectMenuRef);
  const titleFinishedRef = useRef(false);
  const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform);
  const shortcutLabel = (key) => `${isMac ? '⌘' : 'Ctrl+'}${key}`;
  const viewShortcut = shortcutLabel('\\');
  const settingsShortcut = shortcutLabel(',');
  const findShortcut = shortcutLabel('K');

  useEffect(() => {
    if (!aiSetupRequest) return;
    setOpenMenu(null);
    setAIInitialSlot(aiSetupRequest.slot);
    setAIView('models');
  }, [aiSetupRequest]);

  useEffect(() => { setOpenMenu(null); setEditingTitle(false); }, [currentMap?.id, workspaceView]);

  // B and the empty workspace open the switcher, to find or to create a project.
  useEffect(() => {
    if (!projectMenuRequest) return;
    setEditingTitle(false);
    setProjectMenuMode(projectMenuRequest.mode || 'find');
    setOpenMenu('project');
  }, [projectMenuRequest]);
  const toggleProjectMenu = () => {
    setProjectMenuMode('find');
    setOpenMenu(openMenu === 'project' ? null : 'project');
  };

  useEffect(() => {
    const keyboard = (event) => {
      if (event.defaultPrevented || isComposing(event) ||
          event.ctrlKey === event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key !== '\\' && event.key !== ',') return;
      if (hasKeyboardScope('modal')) return;
      const popover = activeKeyboardScope('popover');
      const closingSettings = event.key === ',' && openMenu === 'settings';
      if (popover && !(closingSettings && popover === settingsMenuRef.current)) return;

      if (event.key === ',') {
        event.preventDefault(); event.stopPropagation();
        if (event.repeat) return;
        setOpenMenu(closingSettings ? null : 'settings');
        if (closingSettings) settingsTriggerRef.current?.focus({ preventScroll: true });
        return;
      }

      // Switching views unmounts the editor. Let text edits finish before doing so.
      const active = document.activeElement;
      if (!currentMap || !viewShortcutEnabled || active?.isContentEditable ||
          active?.closest('input, textarea, select, [role="textbox"]')) return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) onWorkspaceViewChange(workspaceView === 'notes' ? 'mindmap' : 'notes', { focus: true });
    };
    window.addEventListener('keydown', keyboard, true);
    return () => window.removeEventListener('keydown', keyboard, true);
  }, [currentMap, openMenu, workspaceView, viewShortcutEnabled, onWorkspaceViewChange]);

  useEffect(() => {
    if (!openMenu) return;
    const menuRef = openMenu === 'project' ? projectMenuRef : settingsMenuRef;
    const triggerRef = openMenu === 'project' ? projectTriggerRef : settingsTriggerRef;
    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpenMenu(null);
    };
    const keyboard = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        setOpenMenu(null); triggerRef.current?.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      const items = menuItems(menuRef.current);
      const index = items.indexOf(document.activeElement);
      if (index < 0 || (document.activeElement.tagName === 'INPUT' && ['Home', 'End'].includes(event.key))) return;
      event.preventDefault(); event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    // A touch keyboard would cover a phone's switcher, so it waits for a tap there.
    const switcher = openMenu === 'project' && menuRef.current?.querySelector('.project-switcher');
    if (switcher && !switcher.querySelector('.switcher-create') && !window.matchMedia?.('(pointer: fine)').matches) {
      switcher.focus({ preventScroll: true });
    }
    else menuItems(menuRef.current)[0]?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', keyboard);
    };
  }, [openMenu]);

  useEffect(() => {
    const showHelp = (event) => {
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey || isComposing(event)) return;
      if (event.target.closest?.('input, textarea, select, button, a, [contenteditable="true"], [role="dialog"]')) return;
      if (hasKeyboardScope('dialog')) return;
      event.preventDefault(); setOpenMenu(null); setShowShortcutsModal(true);
    };
    document.addEventListener('keydown', showHelp);
    return () => document.removeEventListener('keydown', showHelp);
  }, [setShowShortcutsModal]);

  const openDialog = (open) => {
    (openMenu === 'project' ? projectTriggerRef : settingsTriggerRef).current?.focus();
    setOpenMenu(null);
    open();
  };
  const openAI = (view) => openDialog(() => { setAIInitialSlot(null); setAIView(view); });
  const openFinder = () => { setOpenMenu(null); onOpenCommandPalette(); };
  // Leaving the switcher for a project or idea returns focus to its trigger.
  const closeProjectMenu = (then) => {
    projectTriggerRef.current?.focus({ preventScroll: true });
    setOpenMenu(null);
    then?.();
  };
  const startEditTitle = () => {
    if (!currentMap) return;
    titleFinishedRef.current = false;
    setOpenMenu(null); setTitleDraft(currentMap.title); setEditingTitle(true);
  };
  const commitTitle = () => {
    if (titleFinishedRef.current) return;
    titleFinishedRef.current = true;
    setEditingTitle(false);
    if (titleDraft.trim() && titleDraft.trim() !== currentMap?.title) onRenameMap(titleDraft.trim());
  };

  return <>
    <header className="top-hud-bar turbo-header" aria-label="Workspace toolbar">
      <div className="hud-left-cluster">
        <span className="turbo-logo-pill">
          <img className="logo-mark" src="./icons/favicon.png" alt="" /><span className="logo-text">{brand.wordmark}</span>
        </span>
        <div className="project-title-group" ref={projectMenuRef}>
          {editingTitle ? <input type="text" aria-label="Project name" className="map-title-inline-input" maxLength={200}
            value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onBlur={commitTitle} autoFocus
            onKeyDown={(event) => {
              if (isComposing(event)) return;
              if (event.key === 'Enter') { event.preventDefault(); commitTitle(); requestAnimationFrame(() => projectTriggerRef.current?.focus()); }
              if (event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation(); titleFinishedRef.current = true;
                setEditingTitle(false); requestAnimationFrame(() => projectTriggerRef.current?.focus());
              }
            }} /> : <button ref={projectTriggerRef} type="button" className="project-menu-trigger"
              aria-label="Projects" aria-haspopup="dialog" aria-expanded={openMenu === 'project'} aria-controls="project-switcher"
              aria-keyshortcuts="B" onClick={toggleProjectMenu}
              title={`${currentMap?.title ? `${currentMap.title} · ` : ''}Switch or manage projects (B)`}>
              <span className="project-title-copy"><span className="project-scope-label">Project{currentMap && <span className={`project-save-status status-${saveStatus}`}> · {SAVE_LABELS[saveStatus]}</span>}</span>
                <span className="project-current-name">{currentMap?.title || 'Choose a project'}</span></span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>}
          {openMenu === 'project' && <ProjectSwitcher key={projectMenuMode} initialMode={projectMenuMode}
            maps={maps} currentMap={currentMap} nodes={nodes} lastEditedNode={lastEditedNode}
            selectedNodeId={selectedNode?.id} starredOnlyFilter={starredOnlyFilter} setStarredOnlyFilter={setStarredOnlyFilter}
            onClose={() => closeProjectMenu()}
            onSelectMap={(mapId) => closeProjectMenu(() => onSelectMap(mapId))}
            onCreateMap={onCreateMap}
            onOpenTemplates={() => openDialog(onOpenTemplates)}
            onSaveTemplate={() => openDialog(onSaveTemplate)}
            onImportProject={onImportProject && (() => openDialog(onImportProject))}
            onRename={startEditTitle}
            onOpenVersionHistory={() => openDialog(onOpenVersionHistory)}
            onOpenTour={() => openDialog(onOpenTour)}
            onPresentTour={onPresentTour && (() => openDialog(onPresentTour))}
            onOpenTasks={() => openDialog(onOpenTasks)}
            onExportProject={() => openDialog(onExportProject)}
            onExportImage={() => openDialog(onExportImage)}
            onDeleteProject={onDeleteProject && (() => openDialog(onDeleteProject))}
            onJumpToLastEdited={() => closeProjectMenu(onJumpToLastEdited)}
            onFocusNode={(nodeId) => closeProjectMenu(() => onFocusNode(nodeId))} />}
        </div>
      </div>
      {/* The project's two views, in the middle of the window whichever is open. */}
      <div className="hud-center-cluster">
        {currentMap && <div className="workspace-view-switch" role="group" aria-label="Workspace view">
          <button ref={mindMapViewRef} type="button" className="workspace-view-option" aria-label="Mind map view" title={`Mind map · Switch with Notes (${viewShortcut})`} aria-keyshortcuts={workspaceView === 'mindmap' ? undefined : 'Control+\\ Meta+\\'} aria-pressed={workspaceView === 'mindmap'} onClick={() => onWorkspaceViewChange('mindmap')}><Network size={16} aria-hidden="true" /><span><span className="hide-mobile">Mind </span>map</span></button>
          <button type="button" className="workspace-view-option" aria-label="Notes view" title={`Notes · Every idea as a Markdown note, with branches as folders · Switch with Mind map (${viewShortcut})`} aria-keyshortcuts={workspaceView === 'notes' ? undefined : 'Control+\\ Meta+\\'} aria-pressed={workspaceView === 'notes'} onClick={() => onWorkspaceViewChange('notes')}><NotebookPen size={16} aria-hidden="true" /><span>Notes</span></button>
        </div>}
      </div>
      <div className="hud-right-cluster">
        <button type="button" className="hud-icon-pill toolbar-control" onClick={openFinder} title={`Find projects, ideas and notes (${findShortcut})`} aria-label="Find projects, ideas and notes" aria-keyshortcuts="Control+K Meta+K"><Search size={16} /><span className="control-label">Find</span><kbd className="kbd-mini hide-tablet" aria-hidden="true">{findShortcut}</kbd></button>
        <div className="settings-dropdown-wrapper" ref={settingsMenuRef}>
          <button type="button" ref={settingsTriggerRef} className="user-profile-pill toolbar-control" onClick={() => setOpenMenu(openMenu === 'settings' ? null : 'settings')}
            title={`Settings and account (${settingsShortcut})`} aria-label="Settings and account" aria-keyshortcuts="Control+, Meta+," aria-expanded={openMenu === 'settings'} aria-controls="workspace-settings-popover"><Settings size={16} /><span className="username-text">Settings</span><kbd className="kbd-mini hide-tablet" aria-hidden="true">{settingsShortcut}</kbd></button>
          {openMenu === 'settings' && <div className="settings-popover" id="workspace-settings-popover" data-shortcut-scope="popover">
            <div className="popover-section-title">Preferences</div>
            <button type="button" className="popover-menu-item" aria-label="Choose a theme" aria-haspopup="dialog" onClick={() => openDialog(() => setShowThemePicker(true))}><Palette size={15} /><span>Appearance</span><span className="theme-menu-current">{theme.name}</span></button>
            <button type="button" className="popover-menu-item" aria-label="Display and UI settings" aria-haspopup="dialog" onClick={() => openDialog(() => setShowUiSettings(true))}><SlidersHorizontal size={15} /><span>Display &amp; UI</span><span className="theme-menu-current">{!uiSettings || isDefaultUiSettings(uiSettings) ? 'Default' : uiSettings.textSize !== 100 ? `${uiSettings.textSize}%` : 'Custom'}</span></button>
            <div className="popover-section-title">AI</div>
            <button type="button" className="popover-menu-item" aria-haspopup="dialog" onClick={() => openAI('models')}><Bot size={15} /><span>AI models</span></button>
            <button type="button" className="popover-menu-item" aria-haspopup="dialog" onClick={() => openAI('history')}><History size={15} /><span>AI request history</span></button>
            <div className="popover-section-title">Help</div>
            <button type="button" className="popover-menu-item" onClick={() => openDialog(() => setShowShortcutsModal(true))}><HelpCircle size={15} /><span>Commands &amp; shortcuts</span></button>
            <button type="button" className="popover-menu-item" aria-haspopup="dialog" onClick={() => openDialog(() => setShowAbout(true))}><Info size={15} /><span>About {brand.name}</span></button>
            {user?.is_admin && <><div className="popover-section-title">Administration</div><div className="popover-setting-row">
              <div><div className="setting-label">Allow new accounts</div><div className="setting-sub">Let people join this workspace.</div></div>
              <button type="button" className="admin-toggle-target" onClick={() => onToggleAllowSignups(!allowSignups)} aria-pressed={allowSignups} aria-label="Allow new accounts">
                <span className={`toggle-switch ${allowSignups ? 'on' : 'off'}`} aria-hidden="true"><span className="toggle-thumb" /></span>
              </button>
            </div></>}
            <div className="popover-section-title">Account · <strong>{user?.username}</strong></div>
            <button type="button" className="popover-menu-item" aria-haspopup="dialog" onClick={() => openDialog(() => setShowAccount(true))}><Settings size={15} /><span>Account settings</span></button>
            <button type="button" className="popover-menu-item danger" onClick={() => { setOpenMenu(null); onLogout(); }}><LogOut size={15} /><span>Sign Out</span></button>
          </div>}
        </div>
      </div>
    </header>
    {showShortcutsModal && <CommandLegend onClose={() => setShowShortcutsModal(false)} />}
    {showThemePicker && <ThemePicker theme={theme} onSelectTheme={onSelectTheme} preferenceSaved={preferenceSaved} onClose={() => setShowThemePicker(false)} />}
    {showUiSettings && uiSettings && <DialogErrorBoundary onClose={() => setShowUiSettings(false)} onReload={onReloadAfterSaving} newBuildAvailable={newBuildAvailable}>
      <Suspense fallback={<span className="sr-only" role="status">Opening display settings…</span>}>
        <UISettings
          settings={uiSettings}
          onUpdate={onUpdateUiSettings}
          onApplyPreset={onApplyUiPreset}
          onReset={onResetUiSettings}
          preferenceSaved={uiSettingsSaved}
          theme={theme}
          onSelectTheme={onSelectTheme}
          onOpenThemePicker={() => { setShowUiSettings(false); setShowThemePicker(true); }}
          onClose={() => setShowUiSettings(false)}
        />
      </Suspense>
    </DialogErrorBoundary>}
    {aiView && <DialogErrorBoundary resetKey={aiView} onClose={() => setAIView(null)} onReload={onReloadAfterSaving} newBuildAvailable={newBuildAvailable}>
      <Suspense fallback={<span className="sr-only" role="status">Opening AI settings…</span>}><AISettings initialView={aiView} initialSlot={aiInitialSlot} onClose={() => setAIView(null)} /></Suspense>
    </DialogErrorBoundary>}
    {showAbout && <DialogErrorBoundary onClose={() => setShowAbout(false)} onReload={onReloadAfterSaving} newBuildAvailable={newBuildAvailable}>
      <Suspense fallback={<span className="sr-only" role="status">Opening About…</span>}><AboutDialog onClose={() => setShowAbout(false)} /></Suspense>
    </DialogErrorBoundary>}
    {showAccount && <DialogErrorBoundary onClose={() => setShowAccount(false)} onReload={onReloadAfterSaving} newBuildAvailable={newBuildAvailable}>
      <Suspense fallback={<span className="sr-only" role="status">Opening account settings…</span>}><AccountSettings user={user} onClose={() => setShowAccount(false)} /></Suspense>
    </DialogErrorBoundary>}
    {!(currentMap && lenaOpen) && <AIActivityIndicator />}
  </>;
}
