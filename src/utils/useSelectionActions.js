import { useEffect } from 'react';
import { getNodeDimensions } from './edgeRouter';
import { layoutCurrentView } from './visibleLayout.mjs';
import { arrangeIdeas } from './arrangeIdeas.mjs';
import { relatedIdeas } from './ideaSelection.mjs';
import { descendants } from '../../shared/hierarchy.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';

const ideaCount = (count) => `${count} ${count === 1 ? 'idea' : 'ideas'}`;

// Choosing several ideas, and what the keyboard, the selection toolbar and the
// idea menu do with them. Changes to the ideas themselves are in useBulkActions.
export default function useSelectionActions({ workspace, ui, dialogs, focus, graphActions, bulkActions, nodes, edges, showToast }) {
  const { currentMap, selectedNodeId, setSelectedNodeId, selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches, focusWorkspace } = workspace;
  const { selectMode, setSelectMode, showThumbnails, workspaceView } = ui;
  const { setPendingDeleteIds, setMovingIds } = dialogs;
  const { visibility } = focus;
  const { handleToggleStar, handleDeleteNode, handleCommitMovedNodes } = graphActions;
  const { updateIdeas, deleteIdeas, moveIdeas } = bulkActions;
  const rootId = currentMap?.root_node_id;
  const several = selectedNodeIds.length > 1;

  useEffect(() => {
    setSelectMode(false);
    setMovingIds(null);
    setPendingDeleteIds(null);
  }, [currentMap?.id, workspaceView, setSelectMode, setMovingIds, setPendingDeleteIds]);

  const place = (positions, message) => {
    if (!positions.size) { showToast('These ideas are already arranged that way.'); return; }
    const before = new Map(nodes.filter((node) => positions.has(node.id)).map(({ id, x, y }) => [id, { x, y }]));
    showToast(message, true);
    handleCommitMovedNodes([...positions.keys()], before, positions);
  };

  return {
    several,
    selectAll: () => {
      if (visibility.nodes.length) setSelection(visibility.nodes.map((node) => node.id), selectedNodeId || visibility.nodes[0].id);
    },
    // relation: 'branch', 'children' or 'siblings'. Collapsed branches in the
    // way are expanded, so that everything selected can be seen.
    selectRelated: (relation) => {
      const ids = relatedIdeas(edges, selectedNodeIds, relation);
      if (!ids.length) return;
      const chosen = new Set(ids);
      const hiding = new Set(ids.filter((id) => !visibility.visibleIds.has(id)).map((id) => visibility.parents.get(id)));
      if (hiding.size) {
        const expanded = [...collapsedBranches].filter((id) => hiding.has(id));
        setCollapsedBranches((current) => new Set([...current].filter((id) => !hiding.has(id))));
        showToast(`Expanded ${expanded.length} collapsed ${expanded.length === 1 ? 'branch' : 'branches'} to select everything inside.`);
      }
      setSelection(ids, chosen.has(selectedNodeId) ? selectedNodeId : ids[0]);
    },
    // Starts from nothing: a project opens with an idea selected that nobody
    // chose, and it must not end up among the ideas to move or delete.
    startSelectMode: () => {
      setSelectMode(true);
      if (!several) setSelectedNodeId(null);
    },
    // Back to one idea. Returns whether there was anything to leave.
    collapse: () => {
      if (!several && !selectMode) return false;
      setSelectMode(false);
      setSelectedNodeId(selectedNodeId || rootId || null);
      return true;
    },
    toggleStar: () => {
      if (!several) { if (selectedNodeId) handleToggleStar(selectedNodeId); return; }
      focusWorkspace();
      const chosen = new Set(selectedNodeIds);
      const starred = nodes.every((node) => !chosen.has(node.id) || node.is_starred);
      updateIdeas(selectedNodeIds, () => ({ is_starred: starred ? 0 : 1 }), `${starred ? 'Removed the star from' : 'Starred'} ${ideaCount(selectedNodeIds.length)}`);
    },
    // The map takes focus before a dialog opens, so that closing it returns
    // there: Undo and the other shortcuts work at once, and the toolbar button
    // may be gone by then.
    requestDelete: () => {
      focusWorkspace();
      if (several) setPendingDeleteIds(selectedNodeIds);
      else if (selectedNodeId) handleDeleteNode(selectedNodeId);
    },
    confirmDelete: (ids, options) => {
      setPendingDeleteIds(null);
      deleteIdeas(ids, options);
    },
    requestMove: () => {
      focusWorkspace();
      setMovingIds(selectedNodeIds.filter((id) => id !== rootId));
    },
    moveInto: (ids, parentId) => {
      setMovingIds(null);
      moveIdeas(ids, parentId);
    },
    arrange: (how) => place(arrangeIdeas(nodes, edges, selectedNodeIds, how, (node) => getNodeDimensions(node, showThumbnails)),
      `${['horizontal', 'vertical'].includes(how) ? 'Spaced out' : 'Aligned'} ${ideaCount(selectedNodeIds.length)}`),
    // Whether any selected idea has ideas below it.
    hasBranches: selectedNodeIds.some((id) => visibility.branchIds.has(id)),
    tidy: (ids = selectedNodeIds) => {
      const branches = topmostIdeas(edges, ids).filter((id) => visibility.branchIds.has(id));
      const arranged = branches.reduce((rows, id) =>
        layoutCurrentView(rows, edges, new Set(descendants(edges, id)), 'bilateral', id, showThumbnails), nodes);
      const before = new Map(nodes.map((node) => [node.id, node]));
      place(new Map(arranged.filter((node) => node.x !== before.get(node.id).x || node.y !== before.get(node.id).y).map(({ id, x, y }) => [id, { x, y }])),
        `Tidied ${branches.length} ${branches.length === 1 ? 'branch' : 'branches'}`);
    }
  };
}
