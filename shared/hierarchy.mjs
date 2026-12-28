// Content rules shared by migration, API validation, and canvas operations.
export const isHierarchy = (edge) => edge.kind === 'hierarchy';
const compareText = (a, b) => String(a || '') < String(b || '') ? -1 : String(a || '') > String(b || '') ? 1 : 0;
export const compareCreated = (a, b) => compareText(a.created_at, b.created_at) || compareText(a.id, b.id);
export const compareSiblings = (a, b) => a.sort_order - b.sort_order || compareCreated(a, b);

export function childrenEdges(edges, parentId) {
  return edges.filter((edge) => isHierarchy(edge) && edge.source_node_id === parentId).sort(compareSiblings);
}

// Each idea's children, unordered: an index for walking many branches.
export function childIndex(edges) {
  const children = new Map();
  for (const edge of edges.filter(isHierarchy)) {
    if (!children.has(edge.source_node_id)) children.set(edge.source_node_id, []);
    children.get(edge.source_node_id).push(edge.target_node_id);
  }
  return children;
}

export const descendants = (edges, nodeId) => branchIds(childIndex(edges), [nodeId]);

// The given ideas and everything below them, each once.
export function branchIds(children, ids) {
  const found = new Set(ids);
  const queue = [...found];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]) || []) {
      if (!found.has(child)) { found.add(child); queue.push(child); }
    }
  }
  return [...found];
}

export function forestRoots(nodes, edges, rootId) {
  const targets = new Set(edges.filter(isHierarchy).map((edge) => edge.target_node_id));
  return nodes.filter((node) => !targets.has(node.id)).sort((a, b) =>
    a.id === rootId ? -1 : b.id === rootId ? 1 : compareCreated(a, b));
}

// Only graphs with missing structural metadata are migrated. Traverse from the
// map root first, then disconnected sources, then the oldest remaining node of
// each cyclic component. Breadth-first, oldest-edge-first wins a parent claim.
// Neither edge direction/identity nor node data/positions are changed.
export function migrateHierarchy(nodes, edges, rootId) {
  if (edges.every((edge) => edge.kind === 'hierarchy' || edge.kind === 'cross_link')) return edges.map((edge) => ({ ...edge }));
  const result = edges.map((edge) => ({ ...edge, kind: 'cross_link', sort_order: null }));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const outgoing = new Map();
  const incoming = new Set();
  for (const edge of result.slice().sort(compareCreated)) {
    if (!nodeIds.has(edge.source_node_id) || !nodeIds.has(edge.target_node_id)) continue;
    if (!outgoing.has(edge.source_node_id)) outgoing.set(edge.source_node_id, []);
    outgoing.get(edge.source_node_id).push(edge);
    incoming.add(edge.target_node_id);
  }
  const orderedNodes = nodes.slice().sort(compareCreated);
  const seeds = [rootId, ...orderedNodes.filter((node) => !incoming.has(node.id)).map((node) => node.id), ...orderedNodes.map((node) => node.id)];
  const visited = new Set();
  for (const seed of seeds) {
    if (!nodeIds.has(seed) || visited.has(seed)) continue;
    visited.add(seed);
    const queue = [seed];
    for (let i = 0; i < queue.length; i++) {
      let order = 0;
      for (const edge of outgoing.get(queue[i]) || []) {
        if (visited.has(edge.target_node_id) || edge.target_node_id === rootId) continue;
        edge.kind = 'hierarchy';
        edge.sort_order = order++;
        visited.add(edge.target_node_id);
        queue.push(edge.target_node_id);
      }
    }
  }
  return result;
}

export function validateHierarchy(nodes, edges, rootId) {
  const ids = new Set(nodes.map((node) => node.id));
  const parents = new Map();
  const orders = new Set();
  for (const edge of edges) {
    if (!ids.has(edge.source_node_id) || !ids.has(edge.target_node_id)) throw new Error('Connections must reference nodes in this map.');
    if (!['hierarchy', 'cross_link'].includes(edge.kind)) throw new Error('Connection kind must be hierarchy or cross_link.');
    if (!isHierarchy(edge)) {
      if (edge.sort_order !== null) throw new Error('Cross-links cannot have sibling order.');
      continue;
    }
    if (edge.target_node_id === rootId) throw new Error('The map root cannot have a hierarchy parent.');
    if (!Number.isSafeInteger(edge.sort_order) || edge.sort_order < 0) throw new Error('Sibling order must be a nonnegative safe integer.');
    if (parents.has(edge.target_node_id)) throw new Error('A node can have only one hierarchy parent.');
    const key = JSON.stringify([edge.source_node_id, edge.sort_order]);
    if (orders.has(key)) throw new Error('Sibling orders must be unique within a branch.');
    orders.add(key);
    parents.set(edge.target_node_id, edge.source_node_id);
  }
  const done = new Set();
  for (const id of ids) {
    const path = new Set();
    let cursor = id;
    while (parents.has(cursor) && !done.has(cursor)) {
      if (path.has(cursor)) throw new Error('Hierarchy connections cannot create a cycle.');
      path.add(cursor);
      cursor = parents.get(cursor);
    }
    for (const visited of path) done.add(visited);
  }
}

// Insert at an explicit sibling index, or append. Return all changed sibling
// orders so clients can make the same optimistic change as the API.
export function insertHierarchyEdge(edges, edge, requestedOrder) {
  const rest = edges.filter((item) => item.id !== edge.id);
  if (!isHierarchy(edge)) return [...rest, { ...edge, sort_order: null }];
  const siblings = childrenEdges(rest, edge.source_node_id);
  const index = requestedOrder === undefined ? siblings.length : Math.min(requestedOrder, siblings.length);
  siblings.splice(index, 0, edge);
  const orders = new Map(siblings.map((item, i) => [item.id, i]));
  return [...rest, edge].map((item) => orders.has(item.id) ? { ...item, sort_order: orders.get(item.id) } : item);
}

export function compactSiblingOrders(edges) {
  const groups = new Map();
  for (const edge of edges.filter(isHierarchy)) {
    if (!groups.has(edge.source_node_id)) groups.set(edge.source_node_id, []);
    groups.get(edge.source_node_id).push(edge);
  }
  const orders = new Map();
  for (const siblings of groups.values()) siblings.sort(compareSiblings).forEach((edge, index) => orders.set(edge.id, index));
  return edges.map((edge) => isHierarchy(edge) ? { ...edge, sort_order: orders.get(edge.id) } : edge);
}

// Topmost ideas that one request may move.
export const MAX_BRANCH_MOVES = 2000;

/**
 * Puts several branches in their places at once. Each edge of `placed` ends up
 * at its sort_order among its new siblings; the ideas already there keep their
 * order. `removedIds` are connections to drop, which leaves separate branches.
 * @param {any[]} edges @param {any[]} placed @param {string[]} [removedIds]
 */
export function placeHierarchyEdges(edges, placed, removedIds = []) {
  const moved = new Set([...placed.map((edge) => edge.id), ...removedIds]);
  const rest = edges.filter((edge) => !moved.has(edge.id));
  const siblings = new Map(placed.map((edge) => [edge.source_node_id, /** @type {any[]} */ ([])]));
  for (const edge of rest) if (isHierarchy(edge)) siblings.get(edge.source_node_id)?.push(edge);
  for (const list of siblings.values()) list.sort(compareSiblings);
  for (const edge of placed.slice().sort(compareSiblings)) {
    const list = siblings.get(edge.source_node_id);
    list.splice(Math.min(edge.sort_order, list.length), 0, edge);
  }
  const orders = new Map([...siblings.values()].flatMap((list) => list.map((edge, index) => /** @type {[string, number]} */ ([edge.id, index]))));
  return compactSiblingOrders([...rest, ...placed].map((edge) => orders.has(edge.id) ? { ...edge, sort_order: orders.get(edge.id) } : edge));
}
