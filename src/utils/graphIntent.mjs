import { childrenEdges, isHierarchy } from '../../shared/hierarchy.mjs';
import { brand } from '../../shared/branding.mjs';

const parentEdgeOf = (graph, payload) => graph.edges.find((edge) => edge.id === payload.edgeId && isHierarchy(edge));

// A create that the server refused stored nothing, so what changed since then
// may be what makes it valid: a shorter title, or another parent. Returns the
// create as the project has it now, or null when that is what was refused.
export function reviseGraphIntent(graph, intent) {
  const { kind, payload } = intent;
  const node = kind === 'createNode' && graph.nodes.find((entry) => entry.id === payload.id);
  if (!node) return null;
  const current = new Map(graph.nodes.map((entry) => [entry.id, entry]));
  const revised = { ...payload, ...node, parentNodeId: parentEdgeOf(graph, payload)?.source_node_id || null,
    ...(payload.restoreNodes ? { restoreNodes: payload.restoreNodes.map((entry) => current.get(entry.id) || entry) } : {}) };
  return JSON.stringify(revised) === JSON.stringify(payload) ? null : { ...intent, payload: revised };
}

// Serializable structural intents are shared by live writes and journal replay.
export async function executeGraphIntent(api, graph, mapId, intent) {
  const { kind, reuseVersion = false } = intent;
  if (kind === 'createNode') {
    // Send the idea as it was created, not as it is now: when a reply is lost,
    // the retry must be the same request. Later edits have their own saves.
    const { payload } = intent;
    const parent = parentEdgeOf(graph, payload);
    // A connection removed since is left out, so the server never shows it. The
    // server knows a repeated create by its operationId, not by its content;
    // creates that 1.1.26 left in the journal have none and are compared.
    const removed = payload.operationId && !parent;
    const parentNodeId = removed ? null : payload.parentNodeId || null;
    // Its place among its siblings follows the project while it stays there.
    const siblings = parentNodeId && parent?.source_node_id === parentNodeId ? childrenEdges(graph.edges, parentNodeId) : null;
    const index = siblings ? siblings.findIndex((edge) => edge.id === parent.id) : -1;
    const restored = new Set((payload.restoreEdges || []).map((edge) => edge.id));
    const present = new Set(graph.nodes.map((entry) => entry.id));
    return api.createNode(mapId, { ...payload, reuseVersion, parentNodeId,
      sort_order: siblings ? index : parentNodeId ? payload.sort_order ?? undefined : undefined,
      afterSiblingId: siblings ? siblings[index - 1]?.target_node_id || null : undefined,
      beforeSiblingId: siblings ? siblings[index + 1]?.target_node_id || null : undefined,
      restoreNodes: payload.restoreNodes?.filter((entry) => present.has(entry.id)),
      restoreEdges: graph.edges.filter((edge) => restored.has(edge.id)) });
  }
  if (kind === 'saveEdge') return api.createEdge(mapId, {
    ...(graph.edges.find((edge) => edge.id === intent.payload.id) || intent.payload), reuseVersion
  });
  if (kind === 'moveBranch') {
    const edge = graph.edges.find((edge) => edge.id === intent.edgeId);
    return edge ? api.createEdge(mapId, { ...edge, reuseVersion }) : api.deleteEdge(mapId, intent.edgeId, reuseVersion);
  }
  if (kind === 'moveBranches') {
    const current = new Map(graph.edges.map((edge) => [edge.id, edge]));
    return api.moveBranches(mapId, intent.moves.map(({ id, target_node_id }) => {
      const edge = current.get(id);
      return edge ? { id, target_node_id, source_node_id: edge.source_node_id, sort_order: edge.sort_order, created_at: edge.created_at }
        : { id, target_node_id, source_node_id: null };
    }), reuseVersion);
  }
  if (kind === 'deleteEdge') return api.deleteEdge(mapId, intent.edgeId, reuseVersion);
  if (kind === 'deleteNode') {
    try { return await api.deleteNode(mapId, intent.nodeId, { insideIds: intent.insideIds, reuseVersion }); }
    catch (error) { if (error.status !== 404 || !intent.allowMissing) throw error; }
    return;
  }
  throw new Error(`This pending operation needs a compatible version of ${brand.name}.`);
}
