import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import useDialogFocus from '../utils/useDialogFocus';
import useKeyboardScope from '../utils/useKeyboardScope';
import { activeKeyboardScope } from '../utils/keyboardScope.mjs';
import NodeImages, { imageFiles, useImageUploads } from './NodeImages';
import NodeAttachments from './NodeAttachments';
import VoiceNoteDialog from './VoiceNoteDialog';
import NodeAIPrompt from './NodeAIPrompt';
import DetailPanelResizer from './DetailPanelResizer';
import NodeTitleField from './NodeTitleField';
import FormatPanel from './FormatPanel';
import NodeConnectionsPanel from './NodeConnectionsPanel';
import TaskPanel from './TaskPanel';
import './NodeDetailPanel.css';
import useMobileLayout from '../utils/useMobileLayout';
import useNoteLinks from '../utils/useNoteLinks';
import useStableCallbacks from '../utils/useStableCallbacks';
import useThrottledValue from '../utils/useThrottledValue';
import useInlineAI from '../utils/useInlineAI';
import useNoteImages from '../utils/useNoteImages';
import useNoteViewMode from '../utils/useNoteViewMode';
import { readPreference } from '../utils/preferences.mjs';
import InsertImageButton from './notes/InsertImageButton';
import NoteBanners from './notes/NoteBanners';
import NoteModeSwitch from './notes/NoteModeSwitch';
import NotePane from './notes/NotePane';
import {
  X,
  Star,
  Plus,
  Trash2,
  GitCommit,
  Check,
  Maximize2,
  Minimize2,
  Mic,
  Palette,
  Paperclip,
  Wand2,
  MoreHorizontal,
  NotebookPen,
  ListChecks,
  FileText
} from 'lucide-react';
import { findHeading, toggleTaskLine } from '../utils/markdownSyntax.mjs';
import { nodeConnections } from '../utils/nodeConnections.mjs';
import { linksNotOnMap } from '../utils/linksOnMap.mjs';
import { findNoteBacklinks, findOutgoingWikiLinks, noteHeadings, noteLinkResolver } from '../utils/noteTree.mjs';
import { MAX_IDEA_DESCRIPTION_LENGTH, MAX_IDEA_LABEL_LENGTH } from '../../shared/ideaFields.mjs';
import { AI_LEVELS } from '../utils/noteAI.mjs';
import { isComposing } from '../utils/composition.mjs';

const SETTLE_MS = 300;

const DETAIL_TOOLS = [
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'task', label: 'Task', icon: ListChecks },
  { id: 'appearance', label: 'Style', icon: Palette },
  { id: 'media', label: 'Files', icon: Paperclip },
  { id: 'connections', label: 'Links', icon: GitCommit }
];

// The model level chosen in Notes, which "@ai" lines use here too.
const inlineAILevel = (userId) => {
  const saved = readPreference(userId && `turbo_note_ai_level:${userId}`, 'simple');
  return AI_LEVELS.some((entry) => entry.id === saved) ? saved : 'simple';
};

export default function NodeDetailPanel({
  node,
  nodes,
  edges,
  userId,
  uiSettings,
  isMaximized,
  onToggleMaximize,
  panelSize,
  onResizePanel,
  onClose,
  onUpdateNode,
  formatting,
  onFormatOnMap,
  onFlushNode = () => {},
  onUpdateEdge,
  onDrawNoteLinks,
  focusEdgeId,
  attachmentFocus,
  onToggleStar,
  onAddChildNode,
  onCreateLinkedIdea,
  onDeleteNode,
  onFocusNode,
  onOpenInNotes,
  onOpenTasks,
  saveStatus = 'saved',
  onRetrySave,
  onUndo,
  onRedo,
  onSetUpAI
}) {
  const panelRef = useRef(null);
  const uploads = useImageUploads();
  const screenRef = useRef(null);
  const closeRef = useRef(null);
  const notesRef = useRef(null);
  const bodyRef = useRef(null);
  const toolsRef = useRef(null);
  const moreRef = useRef(null);
  const moreTriggerRef = useRef(null);
  const aiTriggerRef = useRef(null);
  const notesPosition = useRef(null);
  // A heading a [[Note#Heading]] link named, shown once its idea is open.
  const pendingHeadingRef = useRef(null);
  const [, setHeadingRequest] = useState(0);
  const [activeTab, setActiveTab] = useState('notes');
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const setNotesEditor = useCallback((editor) => {
    notesRef.current = editor;
    if (editor && pendingHeadingRef.current) setHeadingRequest((value) => value + 1);
  }, []);
  const initialModalRef = useRef(null);
  const previousNodeRef = useRef(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  useKeyboardScope(moreOpen, moreRef);
  const isMobile = useMobileLayout();
  const isModal = isMobile || isMaximized;
  initialModalRef.current ??= isModal;
  const expandedLayout = isMaximized && !isMobile;
  const resizeLayout = isMobile ? null : isMaximized ? 'modal' : 'drawer';
  const closeMore = (restoreFocus = true) => {
    setMoreOpen(false);
    if (restoreFocus) moreTriggerRef.current?.focus({ preventScroll: true });
  };
  const closeAI = () => {
    setAiOpen(false);
    aiTriggerRef.current?.focus({ preventScroll: true });
  };
  const selectTab = useCallback((tab) => {
    if (activeTabRef.current === 'notes' && tab !== 'notes') {
      notesPosition.current = {
        selection: notesRef.current?.getSelection?.() || null,
        scrollTop: bodyRef.current?.scrollTop || 0
      };
    }
    setActiveTab(tab);
    setMoreOpen(false);
    setAiOpen(false);
  }, []);
  useDialogFocus(true, panelRef, () => {
    if (moreOpen) closeMore();
    else if (isMobile) onClose();
    else onToggleMaximize(false);
  }, closeRef, { modal: isModal });
  useEffect(() => {
    if (!initialModalRef.current) closeRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!moreOpen) return;
    moreRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (event) => {
      if (moreRef.current?.contains(event.target) || moreTriggerRef.current?.contains(event.target)) return;
      const modal = activeKeyboardScope('modal');
      if (modal && !modal.classList.contains('detail-drawer')) return;
      closeMore(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [moreOpen]);
  useEffect(() => {
    if (focusEdgeId) selectTab('connections');
  }, [focusEdgeId, node?.id, selectTab]);
  useEffect(() => {
    if (attachmentFocus) selectTab('media');
  }, [attachmentFocus, node?.id, selectTab]);
  useEffect(() => {
    const requested = activeTab === 'connections' && focusEdgeId
      ? document.getElementById(`cross-link-label-${focusEdgeId}`)
      : activeTab === 'media' && attachmentFocus
        ? toolsRef.current?.querySelector(attachmentFocus.kind === 'image' ? '.node-images' : '.node-attachments')
        : null;
    if (!requested) return;
    const frame = requestAnimationFrame(() => {
      requested.focus({ preventScroll: true });
      requested.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTab, focusEdgeId, attachmentFocus, node?.id]);
  useEffect(() => {
    if (!aiOpen) return;
    const frame = requestAnimationFrame(() => {
      const input = document.getElementById('node-ai-prompt');
      input?.focus({ preventScroll: true });
      input?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [aiOpen, node?.id]);
  useLayoutEffect(() => {
    if (activeTab !== 'notes' || !notesPosition.current) return;
    const position = notesPosition.current;
    if (position.selection) {
      notesRef.current?.setSelection?.(position.selection.anchor, position.selection.head);
    }
    if (bodyRef.current) bodyRef.current.scrollTop = position.scrollTop;
  }, [activeTab]);
  useEffect(() => {
    if (!isMobile) return;
    // Mobile keyboards can resize only the visual viewport (not the layout
    // viewport). Keep the document and its tools above the keyboard.
    const viewport = window.visualViewport;
    const screen = screenRef.current;
    const update = () => {
      screenRef.current?.style.setProperty('--detail-viewport-height', `${viewport?.height ?? window.innerHeight}px`);
      screenRef.current?.style.setProperty('--detail-viewport-top', `${viewport?.offsetTop ?? 0}px`);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      screen?.style.removeProperty('--detail-viewport-height');
      screen?.style.removeProperty('--detail-viewport-top');
    };
  }, [isMobile]);

  const [voiceNodeId, setVoiceNodeId] = useState(null);
  const view = useNoteViewMode(node, uiSettings);
  const images = useNoteImages({ mapId: node?.map_id, noteId: node?.id, nodes, reading: view.mode === 'reading', editorRef: notesRef, onUpdateNode });
  const inlineAI = useInlineAI({ noteId: node?.id, title: node?.label, level: inlineAILevel(userId) });

  // Reset the previous idea's tools before the next idea becomes interactive.
  useLayoutEffect(() => {
    if (previousNodeRef.current === node?.id) return;
    previousNodeRef.current = node?.id;
    setVoiceNodeId(null);
    notesPosition.current = null;
    setMoreOpen(false);
    setAiOpen(false);
    setActiveTab(focusEdgeId ? 'connections' : attachmentFocus ? 'media' : 'notes');
  }, [node, focusEdgeId, attachmentFocus]);
  useEffect(() => {
    const pending = pendingHeadingRef.current;
    if (!pending || pending.nodeId !== node?.id || activeTab !== 'notes') return;
    if (view.paneRef.current?.revealLine(pending.line)) pendingHeadingRef.current = null;
  });

  // The ideas change with every keystroke. What depends on their titles and text
  // follows at a short distance, so a large map does not slow down typing.
  const settledNodes = useThrottledValue(nodes, SETTLE_MS);
  const settledNode = settledNodes.find((item) => item.id === node?.id) || node;
  const wikiNotes = useMemo(() => settledNodes.map((item) => ({ id: item.id, title: item.label })), [settledNodes]);
  const notesById = useMemo(() => new Map(wikiNotes.map((item) => [item.id, item])), [wikiNotes]);
  const resolveNote = useMemo(() => noteLinkResolver(wikiNotes.map((item) => [item.id, item.title])), [wikiNotes]);
  const openWikiTarget = (targetTitle) => {
    const clean = String(targetTitle || '').split('/').pop().trim().slice(0, MAX_IDEA_LABEL_LENGTH);
    if (!clean || !node) return;
    onFlushNode(node.id);
    if (onCreateLinkedIdea) onCreateLinkedIdea(node.id, clean);
    else onAddChildNode(node.id, clean, false);
  };
  const noteActions = useStableCallbacks({
    openLink: (link) => {
      // Use the current titles: the settled ones may miss an idea just created.
      const targetId = link.target ? noteLinkResolver(nodes.map((item) => [item.id, item.label]))(link.target) : node.id;
      const heading = targetId && link.heading
        && findHeading(noteHeadings(nodes.find((item) => item.id === targetId)?.description), link.heading);
      pendingHeadingRef.current = heading ? { nodeId: targetId, line: heading.line } : null;
      if (!targetId) openWikiTarget(link.target);
      else if (targetId === node.id) setHeadingRequest((value) => value + 1);
      else {
        onFlushNode(node.id);
        onFocusNode(targetId, true);
      }
    },
    toggleTaskLine: (lineIndex, nextChecked) => {
      const description = String(node.description || '').replace(/\r\n/g, '\n');
      const next = toggleTaskLine(description, lineIndex, nextChecked);
      if (next !== description) onUpdateNode(node.id, { description: next });
    }
  });
  const wikiLinks = useNoteLinks(node?.description, resolveNote, noteActions.openLink);

  const outgoingWikiLinks = useMemo(
    () => findOutgoingWikiLinks(settledNode?.description || '', resolveNote, notesById),
    [settledNode?.description, resolveNote, notesById]
  );
  const backlinks = useMemo(
    () => findNoteBacklinks(node?.id, settledNodes, resolveNote),
    [node?.id, settledNodes, resolveNote]
  );

  const hiddenLinkCount = useMemo(() => activeTab === 'connections' && node ? linksNotOnMap(settledNodes, edges, node.id).length : 0, [activeTab, node, settledNodes, edges]);

  if (!node) return null;

  const connections = nodeConnections(node.id, nodes, edges);
  const totalLinksCount = connections.count + outgoingWikiLinks.length + backlinks.length;

  return (
    <div
      ref={screenRef}
      className={isMobile ? 'detail-mobile-screen' : isMaximized ? 'detail-maximized-backdrop' : 'detail-drawer-wrap'}
      onClick={() => {
        if (!isMobile && isMaximized) onToggleMaximize(false);
      }}
    >
      <aside
        ref={panelRef}
        id="node-detail-view"
        role={isModal ? 'dialog' : undefined}
        aria-modal={isModal ? 'true' : undefined}
        className={`detail-drawer ${expandedLayout ? 'maximized' : ''}`}
        aria-label="Node Detail View"
        onPaste={(event) => {
          const files = imageFiles(event.clipboardData);
          if (files.length) { event.preventDefault(); uploads.enqueue(node.map_id, node.id, files); }
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // The drawer owns these shortcuts when focus has left the canvas.
          // The app's capture listener may already have handled the shortcut.
          if (e.defaultPrevented || isComposing(e) || e.repeat) return;
          if ((e.metaKey || e.ctrlKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())
            && !e.target.closest('input, textarea, select, [contenteditable="true"]')) {
            // Text fields undo their own typing. Elsewhere, such as on the AI
            // button after a rewrite, undo the project's last change.
            e.preventDefault(); e.stopPropagation();
            if (e.shiftKey || e.key.toLowerCase() === 'y') onRedo(); else onUndo();
            return;
          }
          if (e.key === 'Escape' && moreOpen) {
            e.preventDefault(); e.stopPropagation(); closeMore(); return;
          }
          if (e.key === 'Escape' && aiOpen) {
            e.preventDefault(); e.stopPropagation(); closeAI(); return;
          }
          if (activeTab === 'notes' && (e.metaKey || e.ctrlKey) && !(e.metaKey && e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'e') {
            e.preventDefault();
            e.stopPropagation();
            view.toggleReading();
            return;
          }
          if ((e.metaKey || e.ctrlKey) && !(e.metaKey && e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
            // As in Notes: save now instead of opening the browser's dialog.
            e.preventDefault();
            e.stopPropagation();
            onRetrySave();
            return;
          }
          if (isMobile) return;
          const typing = e.target.isContentEditable || Boolean(e.target.closest('input, textarea, select'));
          const toggleSize = e.key.toLowerCase() === 'm' || (!typing && e.shiftKey && e.key.toLowerCase() === 'd');
          if (toggleSize && (!typing || e.metaKey || e.ctrlKey || e.altKey)) {
            e.preventDefault();
            e.stopPropagation();
            onToggleMaximize(!isMaximized);

          } else if (e.key === 'Escape' && !isMaximized) {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="detail-drawer-header">
          <div className="detail-header-badges">
            {node.is_root ? (
              <span className="node-type-badge root">Project root</span>
            ) : (
              <span className="node-type-badge">Idea details</span>
            )}
            <span className={`save-indicator ${saveStatus}`} role="status">
              {saveStatus === 'saved' && <Check size={11} />}
              {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Not saved' : 'Changes saved'}
              {saveStatus === 'error' && <button type="button" onClick={onRetrySave}>Retry</button>}
            </span>
          </div>

          <div className="detail-header-actions">
            <button ref={moreTriggerRef} type="button" className="detail-more-trigger"
              aria-label="More idea actions" title="More idea actions" aria-expanded={moreOpen}
              aria-controls="detail-idea-actions" onClick={() => setMoreOpen((value) => !value)}>
              <MoreHorizontal size={18} aria-hidden="true" /><span>More</span>
            </button>
            {!isMobile && <button
              type="button"
              data-testid="detail-maximize-btn"
              className={`drawer-icon-btn ${isMaximized ? 'active' : ''}`}
              onClick={() => onToggleMaximize(!isMaximized)}
              title={
                isMaximized
                  ? 'Restore Detail Drawer Size (Shortcut: M or Shift+D)'
                  : 'Maximize Detail Modal for Reading (Shortcut: M or Shift+D)'
              }
              aria-label={isMaximized ? 'Restore detail view' : 'Maximize detail view'}
              aria-keyshortcuts="M Shift+D Control+M Meta+M Alt+M"
            >
              {isMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              <span className="btn-text-sm">
                {isMaximized ? 'Restore' : 'Maximize'}
              </span>
              <kbd className="kbd-mini">M</kbd>
            </button>}

            <button
              type="button"
              className="drawer-close-btn"
              ref={closeRef}
              onClick={onClose}
              title="Close Detail View (Esc or D)"
              aria-label="Close detail view"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {moreOpen && <div ref={moreRef} id="detail-idea-actions" className="detail-action-menu"
          role="group" aria-label="Idea actions" data-shortcut-scope="popover">
          <button type="button" className={`detail-menu-action ${node.is_starred ? 'starred' : ''}`}
            aria-label={node.is_starred ? 'Remove star' : 'Star this idea'} aria-pressed={Boolean(node.is_starred)}
            onClick={() => { onToggleStar(node.id); closeMore(); }}>
            <Star size={16} fill={node.is_starred ? 'currentColor' : 'none'} />{node.is_starred ? 'Remove star' : 'Star idea'}
          </button>
          <button type="button" className="detail-menu-action" onClick={() => onAddChildNode(node.id, 'New Idea', true)}>
            <Plus size={16} />Add child and write
          </button>
          {onOpenInNotes && <button type="button" className="detail-menu-action" onClick={onOpenInNotes}>
            <NotebookPen size={16} />Open in Notes
          </button>}
          {!node.is_root ? <button type="button" className="detail-menu-action danger" onClick={() => onDeleteNode(node.id)}>
            <Trash2 size={16} />Delete idea
          </button> : <p className="root-protected-hint">The project root is permanent.</p>}
        </div>}

        <NodeTitleField node={node} onUpdateNode={onUpdateNode} onFlushNode={onFlushNode} isMobile={isMobile} isMaximized={isMaximized} />

        <div className="detail-section-tabs" role="tablist" aria-label="Idea details">
          {DETAIL_TOOLS.map(({ id, label, icon: Icon }, index) => <button key={id} type="button" role="tab"
            id={`detail-tab-${id}`} aria-controls={id === 'notes' ? 'detail-notes-panel' : `detail-${id}-panel`}
            aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1} data-detail-tool={id}
            onClick={() => selectTab(id)} onKeyDown={(event) => {
              let next;
              if (event.key === 'ArrowRight') next = (index + 1) % DETAIL_TOOLS.length;
              if (event.key === 'ArrowLeft') next = (index + DETAIL_TOOLS.length - 1) % DETAIL_TOOLS.length;
              if (event.key === 'Home') next = 0;
              if (event.key === 'End') next = DETAIL_TOOLS.length - 1;
              if (next === undefined) return;
              event.preventDefault(); selectTab(DETAIL_TOOLS[next].id);
              document.getElementById(`detail-tab-${DETAIL_TOOLS[next].id}`)?.focus();
            }}>
            <Icon size={15} aria-hidden="true" /><span>{label}</span>
            {id === 'media' && (node.asset_ids?.length || 0) > 0 && <span className="detail-tab-count">{node.asset_ids.length}</span>}
            {id === 'connections' && totalLinksCount > 0 && <span className="detail-tab-count">{totalLinksCount}</span>}
          </button>)}
        </div>

        <div className="detail-editor-stage">
          <section id="detail-notes-panel" className="detail-notes-panel" role="tabpanel" aria-labelledby="detail-tab-notes" hidden={activeTab !== 'notes'}>
            <div className="detail-document-toolbar">
              <NoteModeSwitch mode={view.mode} onModeChange={view.setMode} />
              <div className="detail-note-actions">
                <InsertImageButton className="detail-image-button" uploading={images.uploading > 0} onFiles={images.insert} />
                <button type="button" className="detail-voice-button" aria-label="Add voice note" aria-haspopup="dialog"
                  onClick={() => setVoiceNodeId(node.id)}><Mic size={15} aria-hidden="true" /><span>Voice</span></button>
                <button ref={aiTriggerRef} type="button" className="detail-ai-button" aria-label="Generate with AI"
                  title="Generate or edit notes with AI" aria-expanded={aiOpen} aria-controls="detail-ai-generation"
                  onClick={() => setAiOpen((value) => !value)}><Wand2 size={15} aria-hidden="true" /><span>AI</span></button>
              </div>
            </div>
            {aiOpen && <section id="detail-ai-generation" className="detail-ai-generation" aria-label="Generate with AI">
              <NodeAIPrompt key={node.id} node={node} nodes={nodes} edges={edges} onCancel={closeAI} onSetUpAI={() => onSetUpAI('simple')}
                onGenerate={(description) => {
                  onUpdateNode(node.id, { description }, Symbol('node-ai'));
                  setAiOpen(false);
                  view.setMode('reading', { focus: false });
                  aiTriggerRef.current?.focus({ preventScroll: true });
                }} />
            </section>}
            <NoteBanners noteId={node.id} images={images} ai={inlineAI} onSetUpAI={() => onSetUpAI(inlineAILevel(userId))} />
            <div ref={bodyRef} className={`detail-drawer-body mode-${view.mode}`} data-note-scroller>
              <NotePane ref={view.paneRef} noteId={node.id} value={node.description || ''} view={view} editorRef={setNotesEditor}
                links={wikiLinks} mapId={node.map_id} onToggleTaskLine={noteActions.toggleTaskLine}
                hostClassName="detail-editor-host" readerClassName={`detail-markdown-box ${expandedLayout ? 'maximized' : ''}`}
                readerTestId="detail-markdown-view"
                wikiNotes={wikiNotes} excludeWikiId={node.id} onImageFiles={images.insert} ai={inlineAI.run}
                maxLength={MAX_IDEA_DESCRIPTION_LENGTH} label="Markdown notes" bottomPadding="24px" scrollTopOnFirstLine={false}
                testId="detail-note-editor" onChange={(description) => onUpdateNode(node.id, { description })}
                onBlur={() => onFlushNode(node.id)} />
            </div>
          </section>

          <section ref={toolsRef} id="detail-tools" className="detail-tools-panel" hidden={activeTab === 'notes'}>
            <div id="detail-task-panel" role="tabpanel" aria-labelledby="detail-tab-task" className="detail-tool-content" hidden={activeTab !== 'task'}>
              {activeTab === 'task' && <TaskPanel key={node.id} node={node} nodes={nodes} onUpdateNode={onUpdateNode} onOpenTasks={onOpenTasks} />}
            </div>
            <div id="detail-appearance-panel" role="tabpanel" aria-labelledby="detail-tab-appearance" className="detail-tool-content" hidden={activeTab !== 'appearance'}>
              {isModal && <button type="button" className="format-on-map" onClick={onFormatOnMap}>Format on the map</button>}
              {activeTab === 'appearance' && <FormatPanel key={node.id} nodes={[node]} allNodes={nodes} edges={edges} formatting={formatting} example />}
            </div>
            <div id="detail-media-panel" role="tabpanel" aria-labelledby="detail-tab-media" className="detail-tool-content" hidden={activeTab !== 'media'}>
              <NodeImages key={node.id} node={node} onUpdateNode={onUpdateNode} />
              <NodeAttachments key={`attachments-${node.id}`} node={node} onUpdateNode={onUpdateNode} focusRequest={attachmentFocus?.kind === 'image' ? null : attachmentFocus} />
            </div>
            <div id="detail-connections-panel" role="tabpanel" aria-labelledby="detail-tab-connections" className="detail-tool-content" hidden={activeTab !== 'connections'}>
              <NodeConnectionsPanel
                key={node.id}
                node={node}
                connections={connections}
                outgoingWikiLinks={outgoingWikiLinks}
                backlinks={backlinks}
                onAddChildNode={onAddChildNode}
                onCreateLinkedIdea={openWikiTarget}
                onFocusNode={onFocusNode}
                onUpdateEdge={onUpdateEdge}
                hiddenLinkCount={hiddenLinkCount}
                onDrawNoteLinks={() => onDrawNoteLinks(node.id)}
              />
            </div>
          </section>
        </div>
        {resizeLayout && <DetailPanelResizer layout={resizeLayout} panelRef={panelRef} panelId="node-detail-view"
          size={panelSize} onResize={onResizePanel} />}
      </aside>
      {voiceNodeId === node.id && <VoiceNoteDialog key={`${node.map_id}:${node.id}`}
        description={node.description || ''} onClose={() => setVoiceNodeId(null)}
        onConfigureTranscription={() => { setVoiceNodeId(null); onSetUpAI('voice'); }}
        onConfirm={(description) => {
          onUpdateNode(node.id, { description }, Symbol('voice-note'));
          selectTab('notes');
          view.setMode('live', { focus: false });
          setVoiceNodeId(null);
        }} />}
    </div>
  );
}
