import { useEffect, useRef } from 'react';
import { createWorkspaceCommands } from './workspaceCommands.mjs';
import { hasKeyboardScope } from './keyboardScope.mjs';
import { isComposing } from './composition.mjs';

// Renders own command dispatch; this hook owns the global key listener and the
// scope rules that prevent canvas shortcuts from stealing input or dialog keys.
// Find (Ctrl/⌘+K) and the project switcher (B) belong to the top bar, so they
// work in every view; the rest are the map's and stay out of notes' way.
const TOP_BAR_COMMANDS = new Set(['finder', 'projects']);

export default function useKeyboardShortcuts({
  enabled = true, workspace, ui, dialogs, camera, focus, graphActions, selection, history, formatting, clipboard, nodes, openProjects, toggleBranch
}) {
  const { user, currentMap, selectedNodeId, setSelectedNodeId, containerRef, workspaceRef } = workspace;
  const {
    detailNodeId, setDetailNodeId, editingNodeId, setEditingNodeId, isDetailMaximized, setIsDetailMaximized,
    formatPanelOpen, setFormatPanelOpen
  } = ui;
  const { pendingDeleteNodeId, cmdPaletteOpen, setCmdPaletteOpen } = dialogs;
  const { fitMapOverview } = camera;
  const { visibility, navigateByArrowKey, handleJumpToLastEdited, handleCenterRoot } = focus;
  const { handleAddChildNode, handleAddSiblingNode } = graphActions;
  const { handleUndo, handleRedo } = history;

  const commands = createWorkspaceCommands({
    hasDetails: () => Boolean(detailNodeId), hasSelection: () => Boolean(selectedNodeId),
    finder: () => setCmdPaletteOpen((value) => !value),
    projects: openProjects,
    undo: handleUndo, redo: handleRedo,
    // While an idea's new parent or link is being chosen, arrows only choose it.
    navigate: (key, extend) => navigateByArrowKey(key, extend && !hasKeyboardScope('interaction')),
    selectAll: selection.selectAll,
    copyStyle: () => formatting.copyStyle(), pasteStyle: () => formatting.pasteStyle(),
    collapse: () => { if (visibility.branchIds.has(selectedNodeId)) toggleBranch(selectedNodeId); },
    lastEdited: handleJumpToLastEdited, fit: () => fitMapOverview(), root: handleCenterRoot,
    child: () => {
      const id = selectedNodeId || currentMap?.last_edited_node_id || currentMap?.root_node_id;
      if (id) handleAddChildNode(id, 'New Idea', true);
    },
    sibling: ({ shiftKey }) => {
      const node = nodes.find((node) => node.id === selectedNodeId);
      if (node?.is_root) handleAddChildNode(node.id, 'New Idea', true);
      else if (node) handleAddSiblingNode(node.id, { before: shiftKey });
    },
    rename: () => { if (selectedNodeId) setEditingNodeId(selectedNodeId); },
    maximize: () => {
      const id = detailNodeId || selectedNodeId || currentMap?.last_edited_node_id || currentMap?.root_node_id;
      if (!id) return;
      if (!detailNodeId) { setSelectedNodeId(id); setDetailNodeId(id); setIsDetailMaximized(true); }
      else setIsDetailMaximized((value) => !value);
    },
    details: () => {
      const id = selectedNodeId || currentMap?.last_edited_node_id || currentMap?.root_node_id;
      if (id) { setSelectedNodeId(id); setDetailNodeId((current) => current === id ? null : id); }
    },
    star: selection.toggleStar,
    remove: selection.requestDelete,
    duplicate: clipboard.duplicate,
    close: () => { if (formatPanelOpen) setFormatPanelOpen(false); else if (clipboard.cancelCut() || selection.collapse()) return; else if (isDetailMaximized) setIsDetailMaximized(false); else setDetailNodeId(null); }
  });
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  useEffect(() => {
    if (!user) return undefined;
    const only = enabled ? null : TOP_BAR_COMMANDS;
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || isComposing(event) || pendingDeleteNodeId) return;
      if (hasKeyboardScope('modal') || hasKeyboardScope('popover')) {
        if (cmdPaletteOpen && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault(); setCmdPaletteOpen(false);
        }
        return;
      }
      const registry = commandsRef.current;
      if (registry.dispatch('global', event, only)) return;
      const active = document.activeElement;
      const tag = active?.tagName?.toLowerCase();
      const editable = tag === 'textarea' || tag === 'select' || active?.isContentEditable ||
        (tag === 'input' && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes((active.type || '').toLowerCase()));
      if (editingNodeId || editable) return;
      // Connection/reparent dragging owns Enter and Escape, but arrow keys
      // still move the selection that chooses the connection target.
      if (hasKeyboardScope('interaction') && !event.key.startsWith('Arrow')) return;
      if (registry.dispatch('workspace', event, only)) return;
      if (only) return;
      if (active !== containerRef.current) return;
      if (active.dataset.connecting === 'true' && ['Enter', 'Escape'].includes(event.key)) return;
      if (event.key === 'Escape' && workspaceRef.current?.hasAttribute('data-detail-resizing')) return;
      if (!cmdPaletteOpen) registry.dispatch('canvas', event);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [user, enabled, pendingDeleteNodeId, cmdPaletteOpen, editingNodeId, setCmdPaletteOpen, containerRef, workspaceRef]);
}
