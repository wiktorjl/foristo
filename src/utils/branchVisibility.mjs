import { isHierarchy } from '../../shared/hierarchy.mjs';

// View state follows hierarchy only. Keep the full graph intact for editing,
// branch movement, saving and history, and derive a separate render graph.
export function branchVisibility(nodes, edges, collapsed, focusedNodeId = null) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const children = new Map();
  const parents = new Map();
  for (const edge of edges) {
    if (!isHierarchy(edge) || !nodeIds.has(edge.source_node_id) || !nodeIds.has(edge.target_node_id)) continue;
    parents.set(edge.target_node_id, edge.source_node_id);
    if (!children.has(edge.source_node_id)) children.set(edge.source_node_id, []);
    children.get(edge.source_node_id).push(edge.target_node_id);
  }
  const depths = new Map();
  const visibleIds = new Set();
  const queue = nodes.filter((node) => !parents.has(node.id)).map((node) => node.id);
  for (const id of queue) { depths.set(id, 0); visibleIds.add(id); }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const child of children.get(id) || []) {
      if (depths.has(child)) continue;
      depths.set(child, depths.get(id) + 1);
      if (visibleIds.has(id) && !collapsed.has(id)) visibleIds.add(child);
      queue.push(child);
    }
  }
  const descendantCounts = new Map();
  for (let i = queue.length - 1; i >= 0; i--) {
    const id = queue[i];
    descendantCounts.set(id, (children.get(id) || []).reduce((sum, child) => sum + 1 + (descendantCounts.get(child) || 0), 0));
  }
  const focusRootId = nodeIds.has(focusedNodeId) ? focusedNodeId : null;
  const scopeIds = focusRootId ? new Set([focusRootId]) : nodeIds;
  if (focusRootId) {
    const focusedQueue = [focusRootId];
    visibleIds.clear();
    visibleIds.add(focusRootId);
    for (let i = 0; i < focusedQueue.length; i++) {
      const id = focusedQueue[i];
      for (const child of children.get(id) || []) {
        if (scopeIds.has(child)) continue;
        scopeIds.add(child);
        focusedQueue.push(child);
        if (visibleIds.has(id) && !collapsed.has(id)) visibleIds.add(child);
      }
    }
  }
  const viewDepths = new Map([...scopeIds].map((id) => [id, depths.get(id) - (focusRootId ? depths.get(focusRootId) : 0)]));
  const scopeBranchIds = new Set([...children.keys()].filter((id) => scopeIds.has(id)));
  return {
    nodes: nodes.filter((node) => visibleIds.has(node.id)),
    edges: edges.filter((edge) => visibleIds.has(edge.source_node_id) && visibleIds.has(edge.target_node_id)),
    visibleIds, parents, depths, viewDepths, descendantCounts, focusRootId, scopeIds, scopeBranchIds,
    externalEdges: focusRootId ? edges.filter((edge) =>
      nodeIds.has(edge.source_node_id) && nodeIds.has(edge.target_node_id) &&
      scopeIds.has(edge.source_node_id) !== scopeIds.has(edge.target_node_id)) : [],
    branchIds: new Set(children.keys()),
    levelCount: [...viewDepths.values()].reduce((max, depth) => Math.max(max, depth + 1), 1)
  };
}

export function focusBreadcrumbs(nodes, parents, focusRootId) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const path = [];
  const seen = new Set();
  let id = focusRootId;
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    path.push(byId.get(id));
    id = parents.get(id);
  }
  return path.reverse();
}

export function nearestVisibleAncestor(nodeId, parents, visibleIds) {
  const seen = new Set();
  while (nodeId && !visibleIds.has(nodeId) && !seen.has(nodeId)) {
    seen.add(nodeId);
    nodeId = parents.get(nodeId);
  }
  return visibleIds.has(nodeId) ? nodeId : null;
}

export function revealAncestors(collapsed, nodeId, parents) {
  const next = new Set(collapsed);
  const seen = new Set();
  while (nodeId && !seen.has(nodeId)) {
    seen.add(nodeId);
    next.delete(nodeId);
    nodeId = parents.get(nodeId);
  }
  return next;
}

export function collapseAtLevel(depths, branchIds, levels) {
  return new Set([...branchIds].filter((id) => depths.get(id) === levels - 1));
}

export const branchPreferenceKey = (accountId, mapId) =>
  accountId && mapId ? `turbo_branches:${JSON.stringify([accountId, mapId])}` : null;

export function readBranchPreference(storage, key) {
  try {
    const value = JSON.parse(storage.getItem(key));
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []);
  } catch { return new Set(); }
}
