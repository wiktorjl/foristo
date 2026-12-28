import { childrenEdges } from '../../shared/hierarchy.mjs';
import { ideaDefaults } from '../../shared/ideaFields.mjs';
import { usedFiles } from '../../shared/ideaFiles.mjs';
import { templateContent, templateGraph } from '../../shared/templates.mjs';
import { computeAutoLayout } from './edgeRouter.js';
import { copyBranches, outlineBranches, placeBranches } from './ideaBranches.mjs';
import { clientId } from './randomId.mjs';

/** A built-in template's outline as the graph a saved template has. */
export function outlineGraph(outline) {
  const { nodes, edges, rootIds } = outlineBranches([outline], { mapId: null });
  const root = nodes.find((node) => node.id === rootIds[0]);
  root.is_root = 1;
  const placed = computeAutoLayout(nodes, edges);
  return templateGraph(templateContent({ nodes: placed, edges, rootIds }));
}

/**
 * A new project made from a template, as api.createMap takes it. The title
 * replaces the label of the template's root; several branches get a new root
 * with the title above them. A template with files is named, so the server
 * copies them.
 */
export function templateProject(graph, title) {
  const id = clientId('map');
  const source = graph.templateId && usedFiles(graph.nodes).size ? { templateId: graph.templateId } : {};
  const main = graph.nodes.find((node) => node.is_root) || (graph.rootIds.length === 1 && graph.nodes.find((node) => node.id === graph.rootIds[0]));
  if (main) {
    const { nodes, edges, ids } = copyBranches(graph, { mapId: id });
    const rootNodeId = ids.get(main.id);
    return { ...source, id, rootNodeId, title, rootLabel: title, edges,
      nodes: nodes.map((node) => node.id === rootNodeId ? { ...node, label: title, is_root: 1 } : node) };
  }
  const now = new Date();
  const root = { ...ideaDefaults(), id: clientId('node'), map_id: id, label: title, is_root: 1, color: 'indigo',
    created_at: now.toISOString(), updated_at: now.toISOString() };
  const { nodes, edges } = copyBranches(graph, { mapId: id, parentId: root.id, now: new Date(now.getTime() + 1) });
  return { ...source, id, rootNodeId: root.id, title, rootLabel: title, edges, nodes: computeAutoLayout([root, ...nodes], edges) };
}

/** A template's branches, placed below an idea of the open project after its children. */
export function templateBranches(graph, { mapId, parentId, nodes, edges, showThumbnails }) {
  const copy = copyBranches(graph, { mapId, parentId, order: childrenEdges(edges, parentId).length });
  return { ...copy, nodes: placeBranches(nodes, copy, { parentId, edges, showThumbnails }) };
}

/** The end of a sentence about files that could not be copied. @param {string[]} names */
export const lostFiles = (names) => names.length
  ? `, without ${names.length === 1 ? 'a file that no longer exists' : `${names.length} files that no longer exist`}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}` : '';
