import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { revealAncestors } from './branchVisibility.mjs';
import { worldViewport } from './viewport.mjs';

// The map as AI tools see and control it: what is selected, open and on screen,
// and the same view changes the map's own controls make. Nothing here changes
// the project. Requests outlive a render, so both read the latest state.
export default function useAICanvas({ workspace, ui, camera, focus }) {
  const { selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches, workspaceRef } = workspace;
  const { routingStyle, setRoutingStyle, showThumbnails, toggleThumbnails, starredOnlyFilter, setStarredOnlyFilter, notesOpen, handleWorkspaceViewChange } = ui;
  const { cameraStore, fitMapOverview } = camera;
  const { visibility } = focus;
  const latest = useRef(null);
  latest.current = { selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches, workspaceRef, routingStyle, setRoutingStyle, showThumbnails, toggleThumbnails,
    starredOnlyFilter, setStarredOnlyFilter, notesOpen, handleWorkspaceViewChange, cameraStore, visibility };

  // The camera moves once the map shows what it is to frame.
  const [framing, setFraming] = useState(null);
  useEffect(() => {
    if (!framing || notesOpen) return;
    setFraming(null);
    const chosen = framing.ids && visibility.nodes.filter((node) => framing.ids.has(node.id));
    fitMapOverview(chosen?.length ? chosen : visibility.nodes);
  }, [framing, notesOpen, visibility, fitMapOverview]);

  const describe = useCallback(() => {
    const now = latest.current;
    const rect = now.workspaceRef.current?.getBoundingClientRect();
    const view = now.cameraStore.getSnapshot();
    return { selectedIds: now.selectedNodeIds, collapsedIds: [...now.collapsedBranches].filter((id) => now.visibility.branchIds.has(id)),
      area: rect && !now.notesOpen ? worldViewport(view, rect, 0) : undefined, zoom: Math.round(view.zoom * 100) / 100,
      lines: now.routingStyle, images: now.showThumbnails, starredOnly: now.starredOnlyFilter };
  }, []);

  const setView = useCallback(({ selectIds, show, expandIds = [], collapseIds = [], expandAll, lines, images, starredOnly }) => {
    const now = latest.current;
    const { parents, branchIds } = now.visibility;
    if (now.notesOpen) now.handleWorkspaceViewChange('mindmap');
    if (lines) now.setRoutingStyle(lines);
    if (images !== undefined && images !== now.showThumbnails) now.toggleThumbnails();
    if (starredOnly !== undefined) now.setStarredOnlyFilter(starredOnly);
    if (expandAll || expandIds.length || collapseIds.length || selectIds) {
      now.setCollapsedBranches((current) => {
        const open = new Set(expandAll ? [] : current);
        for (const id of expandIds) open.delete(id);
        for (const id of collapseIds) if (branchIds.has(id)) open.add(id);
        // What is selected has to be visible, also when a branch above it closes.
        return (selectIds || []).reduce((set, id) => revealAncestors(set, parents.get(id), parents), open);
      });
    }
    if (selectIds) now.setSelection(selectIds);
    if (show || selectIds) setFraming({ ids: show === 'all' ? null : new Set(selectIds) });
  }, []);

  return useMemo(() => ({ describe, setView }), [describe, setView]);
}
