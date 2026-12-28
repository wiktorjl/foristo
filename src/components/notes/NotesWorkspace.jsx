import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { writeLastNote } from '../../utils/noteLocalData.mjs';
import { isMobileLayout } from '../../utils/responsiveLayout.mjs';
import useMobileLayout from '../../utils/useMobileLayout';
import useStableCallbacks from '../../utils/useStableCallbacks';
import useThrottledValue from '../../utils/useThrottledValue';
import { browserStorage, readPreference, writePreference } from '../../utils/preferences.mjs';
import { hasKeyboardScope } from '../../utils/keyboardScope.mjs';
import { findNoteBacklinks, newNoteParent, noteHeadings, noteLinkResolver, notePath, noteSaveStatus } from '../../utils/noteTree.mjs';
import useNoteTree from './useNoteTree';
import NotesSidebar from './NotesSidebar';
import NoteToolbar from './NoteToolbar';
import NoteView from './NoteView';
import MoveNoteDialog from './MoveNoteDialog';
import NoteAIPanel from './NoteAIPanel';
import NoteBanners from './NoteBanners';
import VoiceNoteDialog from '../VoiceNoteDialog';
import useInlineAI from '../../utils/useInlineAI';
import useNoteImages from '../../utils/useNoteImages';
import useNoteViewMode from '../../utils/useNoteViewMode';
import { findHeading } from '../../utils/markdownSyntax.mjs';
import { AI_LEVELS, applyChanges, planChatEdits } from '../../utils/noteAI.mjs';
import { MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import './NotesWorkspace.css';
import { isComposing } from '../../utils/composition.mjs';

// How far the note list, search and word count may trail what is typed.
const SETTLE_MS = 300;
const isPrimary = (event) => (event.metaKey || event.ctrlKey) && !(event.metaKey && event.ctrlKey);
const sameEntries = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.has(key) && b.get(key) === value);
const isEditing = (element) => Boolean(element?.isContentEditable || element?.closest?.('input, textarea, select'));

// The last value equal to this one, so what depends on it keeps its identity.
function useSame(value, isSame) {
  const ref = useRef(value);
  if (!isSame(ref.current, value)) ref.current = value;
  return ref.current;
}

// The project as notes: every idea is a Markdown note titled with its name and
// holding its description, and the mind map's branches are the folders. It
// reads and edits the same ideas as the map, through the same
// saves, undo and version history, and the open note is the selected idea. The
// workspace remounts when the project changes; the open folders are remembered
// per account and the last open note per project.
export default function NotesWorkspace({ user, map, uiSettings, nodes, edges, selectedNodeId, nodeSaveStates, structuralSaveStates, onSelect, onCreateNote, onUpdateNode,
  onFlushNode, onRetrySaving, onMoveNote, onDeleteNote, onShowOnMap, onUndo, onRedo, onSetUpAI }) {
  const mapId = map.id;
  const rootId = map.root_node_id;
  const mobile = useMobileLayout();
  const aiPanelKey = `turbo_note_ai_panel:${user.id}`;
  const aiLevelKey = `turbo_note_ai_level:${user.id}`;
  const { tree, expanded, folderHeadings, toggleExpanded, toggleHeadings, reveal } = useNoteTree({ userId: user.id, nodes, edges, rootId });
  const settledNodes = useThrottledValue(nodes, SETTLE_MS);

  const activeNode = nodes.find((node) => node.id === selectedNodeId) || nodes.find((node) => node.id === rootId) || nodes[0] || null;
  const activeId = activeNode?.id ?? null;
  const active = activeNode && { id: activeId, title: activeNode.label, content: activeNode.description || '', updated_at: activeNode.updated_at };
  // For callbacks that outlive a render.
  const latestRef = useRef(null);
  latestRef.current = { active, nodes, tree };

  const view = useNoteViewMode(activeNode, uiSettings);
  const { mode } = view;
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [moving, setMoving] = useState(null);
  const [voiceNoteId, setVoiceNoteId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => !isMobileLayout());
  // The AI chat beside the note: remembered open or closed on wider screens,
  // where it fits beside the note; phones open it on request only.
  const [aiOpen, setAiOpenState] = useState(() => !isMobileLayout() && readPreference(aiPanelKey, 'false') === 'true');
  const setAiOpen = useCallback((value) => {
    setAiOpenState(value);
    if (!isMobileLayout()) writePreference(aiPanelKey, value);
  }, [aiPanelKey]);
  const [aiLevel, setAiLevelState] = useState(() => {
    const saved = readPreference(aiLevelKey, 'simple');
    return AI_LEVELS.some((entry) => entry.id === saved) ? saved : 'simple';
  });
  const inlineAI = useInlineAI({ noteId: activeId, title: activeNode?.label, level: aiLevel });
  const setAiLevel = useCallback((value) => { setAiLevelState(value); writePreference(aiLevelKey, value); }, [aiLevelKey]);
  // Each note's conversation, kept while the notes workspace is open.
  const threadsRef = useRef(new Map());
  const editorRef = useRef(null);
  const images = useNoteImages({ mapId, noteId: activeId, nodes, reading: mode === 'reading', editorRef, onUpdateNode });
  const titleRef = useRef(null);
  const focusTitleRef = useRef(false);
  const readerRef = useRef(null);
  // A heading picked in the sidebar, shown once its note is open.
  const pendingHeadingRef = useRef(null);
  const [, setHeadingRequest] = useState(0);
  // The editor loads after the workspace; a heading may be waiting for it.
  const setEditor = useCallback((editor) => {
    editorRef.current = editor;
    if (editor && pendingHeadingRef.current) setHeadingRequest((value) => value + 1);
  }, []);

  // Notes open through the shared selection, whoever changes it: the list, a
  // link, Find, undo or Lena. Save the one being left, and show and remember
  // the one being opened.
  const previousIdRef = useRef(null);
  useEffect(() => {
    const previous = previousIdRef.current;
    previousIdRef.current = activeId;
    if (previous && previous !== activeId) {
      onFlushNode(previous);
      if (isMobileLayout()) setSidebarOpen(false);
    }
    if (!activeId) return;
    if (activeId !== selectedNodeId) onSelect(activeId);
    writeLastNote(browserStorage(), user.id, mapId, activeId);
    reveal(activeId);
    // Runs when another note opens, not when these callbacks change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
  // A moved note stays in view.
  const parentId = tree.parentById.get(activeId);
  useEffect(() => { if (parentId) reveal(activeId); }, [activeId, parentId, reveal]);

  const editTitle = (label) => onUpdateNode(activeId, { label });
  const editContent = useStableCallbacks({ run: (description) => onUpdateNode(activeId, { description }) }).run;

  const openNote = (id) => {
    if (pendingHeadingRef.current?.noteId !== id) pendingHeadingRef.current = null;
    if (isMobileLayout()) setSidebarOpen(false);
    if (id !== activeId) onSelect(id);
  };
  const revealHeading = (noteId, line) => {
    pendingHeadingRef.current = { noteId, line };
    openNote(noteId);
    setHeadingRequest((value) => value + 1);
  };
  // Creating clears the search, so the new note shows in the tree.
  const createNote = (parent = newNoteParent(tree, activeId), title = 'Untitled') => {
    setQuery('');
    focusTitleRef.current = title === 'Untitled';
    if (isMobileLayout()) setSidebarOpen(false);
    onCreateNote(parent, title);
  };
  // title is null when renaming was cancelled.
  const finishRename = (id, title) => {
    setRenaming(null);
    if (title && title !== tree.noteById.get(id)?.title) onUpdateNode(id, { label: title }, Symbol('note-rename'));
  };

  // Wikilinks and #tags in the open note (see livePreview's noteLinks). A link
  // opens the note with that title, at its heading if it names one, and as in
  // Obsidian creates the note when there is none yet; a tag searches the notes
  // for it. links changes only with the notes' titles, so typing does not
  // redraw the note's rendered blocks.
  const resolveNote = useMemo(() => noteLinkResolver(tree.notes.map((note) => [note.id, note.title])), [tree]);
  const linkActions = useStableCallbacks({
    openLink: (link) => {
      const id = link.target ? resolveNote(link.target) : activeId;
      if (!id) { createNote(undefined, link.target.split('/').pop().trim().slice(0, MAX_IDEA_LABEL_LENGTH) || 'Untitled'); return; }
      const target = link.heading && findHeading(noteHeadings(nodes.find((node) => node.id === id)?.description), link.heading);
      if (target) revealHeading(id, target.line);
      else if (id !== activeId) openNote(id);
    },
    findTag: (tag) => {
      setQuery(tag);
      setSidebarOpen(true);
    }
  });
  const links = useMemo(() => ({
    resolve: (target) => Boolean(resolveNote(target)),
    open: linkActions.openLink,
    findTag: linkActions.findTag
  }), [resolveNote, linkActions]);

  const backlinks = useMemo(
    () => (activeId ? findNoteBacklinks(activeId, settledNodes, resolveNote) : []),
    [activeId, settledNodes, resolveNote]
  );

  // Global keys while the notes workspace is showing. The editor and fields
  // keep their own undo; elsewhere it is the project's, as on the map.
  const keys = useStableCallbacks({
    keydown: (event) => {
      if (event.defaultPrevented || isComposing(event) || event.altKey || !isPrimary(event)) return;
      if (hasKeyboardScope('modal') || hasKeyboardScope('popover')) return;
      const key = event.key.toLowerCase();
      if (key === 'e' && !event.shiftKey && activeId) {
        event.preventDefault();
        if (!event.repeat) view.toggleReading();
      } else if (key === 's' && !event.shiftKey) {
        // Notes save on their own; Ctrl+S just saves now instead of opening the browser's dialog.
        event.preventDefault();
        onRetrySaving();
      } else if ((key === 'z' || key === 'y') && !isEditing(document.activeElement)) {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) onRedo(); else onUndo();
      }
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', keys.keydown);
    return () => window.removeEventListener('keydown', keys.keydown);
  }, [keys]);

  // Escape closes the mobile notes list overlay when no dialog or rename is active.
  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !isMobileLayout()) return;
      if (hasKeyboardScope('modal') || hasKeyboardScope('popover') || renaming) return;
      event.preventDefault();
      setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen, renaming]);

  // The open note's text and selection, for the AI chat.
  // Reading shows no selection, so none is sent.
  const aiContext = useCallback(() => mode !== 'reading' && editorRef.current?.view() ? editorRef.current.chatContext()
    : { doc: latestRef.current.active?.content ?? '', selection: '' }, [mode]);

  // Applies the chat's edits to the open note, through the editor (one undoable
  // step, also in Reading) or to the saved text while the editor loads.
  const applyAIEdits = useStableCallbacks({
    run: (edits, context) => {
      if (editorRef.current?.view()) return editorRef.current.applyAIEdits(edits, context);
      const id = activeId;
      const contentOf = () => latestRef.current.nodes.find((node) => node.id === id)?.description ?? '';
      const before = contentOf();
      const after = applyChanges(before, planChatEdits(before, edits, context));
      if (after !== before) onUpdateNode(id, { description: after });
      const canUndo = () => !editorRef.current?.view() && contentOf() === after;
      return {
        changed: after !== before,
        canUndo,
        undo: () => { if (!canUndo()) return false; onUpdateNode(id, { description: before }); return true; }
      };
    }
  }).run;
  const saveThread = useCallback((messages) => {
    const id = latestRef.current.active?.id;
    if (id) threadsRef.current.set(id, messages);
  }, []);

  // Show a heading picked in the sidebar once its note is on screen.
  useEffect(() => {
    const pending = pendingHeadingRef.current;
    if (!pending || activeId !== pending.noteId) return;
    if (view.paneRef.current?.revealLine(pending.line)) pendingHeadingRef.current = null;
  });

  useLayoutEffect(() => {
    if (!activeId || !focusTitleRef.current) return;
    focusTitleRef.current = false;
    titleRef.current?.focus();
    titleRef.current?.select();
  }, [activeId]);

  // Saving is the project's: these only report it for the open note.
  const creationState = (id) => structuralSaveStates[`${mapId}:create:${id}`];
  const unsavedIds = useSame(new Set(Object.keys(nodeSaveStates)), (a, b) => a.size === b.size && [...a].every((id) => b.has(id)));

  // The text of the notes showing their headings in the list.
  const headingText = useSame(useMemo(() => new Map(settledNodes
    .filter((node) => tree.childrenById.has(node.id) ? folderHeadings.has(node.id) : expanded.has(node.id))
    .map((node) => [node.id, node.description || ''])), [settledNodes, tree, expanded, folderHeadings]), sameEntries);

  const treeActions = useStableCallbacks({
    onOpen: openNote, onRevealHeading: revealHeading, onToggle: toggleExpanded, onToggleHeadings: toggleHeadings,
    onCreateNote: createNote, onRename: setRenaming, onRenamed: finishRename, onMove: setMoving, onMoveInto: onMoveNote,
    onShowOnMap, onDelete: onDeleteNote
  });

  if (!active) return <div className="workspace-loading" role="status">Opening notes…</div>;
  const settledContent = settledNodes.find((node) => node.id === activeId)?.description ?? active.content;
  return <div className={`notes-workspace${sidebarOpen ? ' sidebar-open' : ''}`}>
    <NotesSidebar projectTitle={map.title} hidden={!sidebarOpen} nodes={settledNodes} query={query} onQuery={setQuery}
      onHide={() => setSidebarOpen(false)} tree={tree} expanded={expanded} headingText={headingText} activeId={activeId}
      unsavedIds={unsavedIds} renaming={renaming} {...treeActions} />

    {sidebarOpen && <div className="notes-sidebar-backdrop" aria-hidden="true" onClick={() => setSidebarOpen(false)} />}
    <section className="notes-main" aria-label="Note" inert={mobile && aiOpen}>
      <NoteToolbar note={active} path={notePath(tree, activeId)} isRoot={activeId === rootId}
        status={noteSaveStatus(nodeSaveStates[activeId], creationState(activeId))} mode={mode} onModeChange={view.setMode}
        sidebarOpen={sidebarOpen} onShowSidebar={() => { if (isMobileLayout()) setAiOpen(false); setSidebarOpen(true); }}
        onOpen={openNote} onShowOnMap={onShowOnMap} onMove={setMoving} onDelete={onDeleteNote}
        onInsertImages={images.insert} uploadingImages={images.uploading > 0} onVoice={() => setVoiceNoteId(activeId)}
        aiOpen={aiOpen} onToggleAI={() => {
          // Phones show one overlay at a time.
          if (!aiOpen && isMobileLayout()) setSidebarOpen(false);
          setAiOpen(!aiOpen);
        }} />
      <NoteBanners noteId={activeId} images={images} ai={inlineAI} onSetUpAI={() => onSetUpAI(aiLevel)} />
      <NoteView note={active} mapId={mapId} view={view} settledContent={settledContent} editorRef={setEditor} titleRef={titleRef}
        readerRef={readerRef} links={links} wikiNotes={tree.notes} backlinks={backlinks} onOpenBacklink={openNote}
        onImageFiles={images.insert} ai={inlineAI.run} onEditTitle={editTitle} onEditContent={editContent} />
    </section>
    {aiOpen && <NoteAIPanel key={activeId} mobile={mobile} noteTitle={active.title} thread={threadsRef.current.get(activeId) ?? []}
      onThread={saveThread} level={aiLevel} onLevel={setAiLevel} context={aiContext} applyEdits={applyAIEdits}
      onClose={() => { setAiOpen(false); requestAnimationFrame(() => (mode === 'reading' ? readerRef.current : editorRef.current)?.focus()); }} onSetUpAI={(slot) => onSetUpAI?.(slot)} />}

    {voiceNoteId === activeId && <VoiceNoteDialog key={activeId} description={active.content} onClose={() => setVoiceNoteId(null)}
      onConfigureTranscription={() => { setVoiceNoteId(null); onSetUpAI('voice'); }}
      onConfirm={(description) => {
        onUpdateNode(activeId, { description }, Symbol('voice-note'));
        view.setMode('live', { focus: false });
        setVoiceNoteId(null);
      }} />}
    {moving && tree.noteById.has(moving) && <MoveNoteDialog noteId={moving} tree={tree} onMove={onMoveNote} onClose={() => setMoving(null)} />}
  </div>;
}
