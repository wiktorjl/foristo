import { useCallback, useRef } from 'react';
import { LayoutTemplate, Save } from 'lucide-react';
import { usedFiles, withFiles } from '../../shared/ideaFiles.mjs';
import { api } from './api';
import { readBranches } from './ideaBranches.mjs';
import { lostFiles, templateBranches, templateProject } from './templateGraphs.mjs';

// Making projects and branches from templates, and saving them as templates.
// The dialogs themselves are lazy; `graph` is a template's { rootIds, nodes, edges }.
export default function useTemplateActions({ workspace, persistence, ui, dialogs, camera, bulkActions, mapController, nodes, edges, showToast }) {
  const { currentMap, currentMapIdRef, selectedNodeId, selectedNodeIds, focusWorkspace } = workspace;
  const { hierarchySaveRef, prepareVersionHistory } = persistence;
  const { showThumbnails } = ui;
  const { setTemplateDialog } = dialogs;
  const { centerOnWorldPoint } = camera;
  const { insertIdeas } = bulkActions;
  const { handleCreateMap } = mapController;
  // Trying again after a lost reply sends the same project, so it is not made twice.
  const attemptRef = useRef(null);

  const createFromTemplate = async (graph, title) => {
    if (attemptRef.current?.graph !== graph || attemptRef.current.project.title !== title) {
      attemptRef.current = { graph, project: templateProject(graph, title) };
    }
    if (!await handleCreateMap(attemptRef.current.project)) return false;
    attemptRef.current = null;
    // Once the dialog has closed and returned focus to where it was opened.
    setTimeout(focusWorkspace, 0);
    return true;
  };

  // Copies the template's files into the project first, so that the ideas can
  // refer to them. Throws, for the dialog to show, when that fails.
  const insertTemplate = async (graph, { mapId, parentId, name }) => {
    const destination = () => {
      const current = hierarchySaveRef.current.graph(mapId);
      if (currentMapIdRef.current === mapId && current?.nodes.some((node) => node.id === parentId)) return current;
      throw new Error('The idea you chose is no longer there. Select another one and try again.');
    };
    destination();
    const files = [...usedFiles(graph.nodes)];
    const { assets, missing } = files.length ? await api.copyAssets(mapId, { templateId: graph.templateId }, files) : { assets: {}, missing: [] };
    // Without a name it is not the template's any more, rather than damaged.
    if (missing.some((file) => !file.name)) throw new Error('This template changed in another tab. Close the templates, open them again and choose it once more.');
    const { nodes: existing, edges: connections } = destination();
    const branches = templateBranches({ ...graph, nodes: graph.nodes.map((node) => withFiles(node, assets)) }, { mapId, parentId, nodes: existing, edges: connections, showThumbnails });
    if (!insertIdeas(branches, { message: `Inserted “${name}”${lostFiles(missing.map((file) => file.name))}` })) return;
    const first = branches.nodes.find((node) => node.id === branches.rootIds[0]);
    centerOnWorldPoint(first.x, first.y);
    setTimeout(focusWorkspace, 0);
  };

  // Saves pending edits first, so the template holds everything shown.
  const saveTemplate = async ({ replaceId, id, ...payload }) => {
    await prepareVersionHistory();
    const { template, missingFiles = [] } = replaceId ? await api.updateTemplate(replaceId, payload) : await api.createTemplate({ id, ...payload });
    showToast(`${replaceId ? `Replaced the template “${template.name}”` : `Saved “${template.name}” to your templates`}${lostFiles(missingFiles)}`);
  };

  const openGallery = useCallback(() => setTemplateDialog({ mode: 'create' }), [setTemplateDialog]);
  const node = nodes.find((item) => item.id === selectedNodeId);
  const several = selectedNodeIds.length > 1;
  const branchActions = !currentMap || !node ? [] : [
    ...(several ? [] : [{ id: 'insert-template', label: 'Insert template…', icon: LayoutTemplate,
      onSelect: () => setTemplateDialog({ mode: 'insert', mapId: currentMap.id, parentId: node.id, parentLabel: node.label }) }]),
    { id: 'save-branch-template', label: several ? 'Save branches as template…' : 'Save branch as template…', icon: Save,
      onSelect: () => setTemplateDialog({ mode: 'save', map: currentMap,
        nodeIds: readBranches(nodes, edges, selectedNodeIds).rootIds, name: node.label }) }
  ];
  const saveProject = () => setTemplateDialog({ mode: 'save', map: currentMap, name: currentMap.title });
  const paletteActions = [
    { id: 'new-from-template', label: 'New project from a template…', icon: LayoutTemplate, onSelect: openGallery },
    ...branchActions,
    ...(currentMap ? [{ id: 'save-project-template', label: 'Save project as template…', icon: Save, onSelect: saveProject }] : [])
  ];
  return { createFromTemplate, insertTemplate, saveTemplate, openGallery, saveProject, branchActions, paletteActions };
}
