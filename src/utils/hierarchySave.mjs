import { childrenEdges, compactSiblingOrders, isHierarchy, compareSiblings } from '../../shared/hierarchy.mjs';
import { mapRevision } from './mapRevision.mjs';
import { isRefused } from './nodeSaveQueue.mjs';

const emptyGraph = () => ({ nodes: [], edges: [] });
const changedParents = (before, after) => {
  const group = (edges) => {
    const groups = new Map();
    for (const edge of edges.filter(isHierarchy)) {
      if (!groups.has(edge.source_node_id)) groups.set(edge.source_node_id, []);
      groups.get(edge.source_node_id).push(edge);
    }
    return new Map([...groups].map(([id, siblings]) => [id, JSON.stringify(siblings.sort(compareSiblings))]));
  };
  const oldGroups = group(before);
  const newGroups = group(after);
  return [...new Set([...oldGroups.keys(), ...newGroups.keys()])].filter((id) => oldGroups.get(id) !== newGroups.get(id));
};

// Resources whose local state is unsaved intent: a raw write that is pending
// or failed owns them, so a server copy must never replace them.
function unsavedOwners(state) {
  const owners = new Map();
  for (const operation of state.operations.values()) {
    if (operation.committed) continue;
    for (const resource of operation.resources) owners.set(resource, [...(owners.get(resource) || []), operation]);
  }
  return owners;
}

// Unsaved writes that own a server child's edge, its node, or its local parent edge.
function ownersOf(owners, graph, edge) {
  const localParents = graph.edges.filter((item) => isHierarchy(item) && item.target_node_id === edge.target_node_id);
  return [`edge:${edge.id}`, `node:${edge.target_node_id}`, ...localParents.map((item) => `edge:${item.id}`)]
    .flatMap((resource) => owners.get(resource) || []);
}

// Copy branches another tab or device put under parentId into the intended
// graph, as the server has them: the edge, its descendants and any unknown
// nodes. Each adopted child follows the sibling that precedes it on the
// server; local order intent is otherwise kept. A node keeps one hierarchy
// parent, so the server's replaces a stale local one. Known nodes keep their
// local copy (it may carry unsaved content), and nothing an unsaved write
// owns is touched.
function adoptBranches(graph, snapshot, parentId, foreign, owners, acceptNode) {
  const serverEdges = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
  const serverNodes = new Map((snapshot.nodes || []).map((node) => [node.id, node]));
  const edges = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const order = childrenEdges(graph.edges, parentId).map((edge) => edge.id);
  const serverOrder = childrenEdges(snapshot.edges, parentId).map((edge) => edge.id);
  const foreignIds = new Set(foreign.map((edge) => edge.id));
  serverOrder.forEach((id, index) => {
    if (foreignIds.has(id)) order.splice(order.indexOf(serverOrder[index - 1]) + 1, 0, id);
  });
  const queue = [...foreign];
  const seen = new Set();
  for (let index = 0; index < queue.length; index++) {
    const edge = queue[index];
    if (seen.has(edge.id) || owners.has(`edge:${edge.id}`) || owners.has(`node:${edge.target_node_id}`)) continue;
    seen.add(edge.id);
    for (const other of [...edges.values()]) {
      if (other.id === edge.id || !isHierarchy(other) || other.target_node_id !== edge.target_node_id || owners.has(`edge:${other.id}`)) continue;
      if (serverEdges.has(other.id)) edges.set(other.id, serverEdges.get(other.id));
      else edges.delete(other.id);
    }
    edges.set(edge.id, edge);
    if (!nodes.has(edge.target_node_id) && serverNodes.has(edge.target_node_id)) {
      nodes.set(edge.target_node_id, acceptNode(serverNodes.get(edge.target_node_id)));
    }
    queue.push(...childrenEdges(snapshot.edges, edge.target_node_id));
  }
  const position = new Map(order.map((id, index) => [id, index]));
  return {
    nodes: [...nodes.values()],
    edges: compactSiblingOrders([...edges.values()].map((edge) =>
      isHierarchy(edge) && edge.source_node_id === parentId && position.has(edge.id) ? { ...edge, sort_order: position.get(edge.id) } : edge))
  };
}

// The server answers for at most 256 parents at a time, and the ids travel in
// the address. Deleting or restoring a large branch affects more than that.
const PARENTS_PER_READ = 100;
async function readParents(loadParents, mapId, parents) {
  const reads = [];
  for (let index = 0; index === 0 || index < parents.length; index += PARENTS_PER_READ) {
    reads.push(await loadParents(mapId, parents.slice(index, index + PARENTS_PER_READ), { shallow: true }));
  }
  const byId = (key) => [...new Map(reads.flatMap((read) => read[key] || []).map((row) => [row.id, row])).values()];
  return reads.length === 1 ? reads[0] : { ...reads.at(-1), nodes: byId('nodes'), edges: byId('edges'),
    orderVersions: Object.assign({}, ...reads.map((read) => read.orderVersions)) };
}

// Creates that must reach the server before this operation. A retried create
// repeats its original request, so a disconnect sent ahead of it would find
// nothing to remove, and the create would then bring the connection back.
function createsBefore(state, operation) {
  const creates = [];
  for (const earlier of state.operations.values()) {
    if (earlier === operation) break;
    if (!earlier.committed && earlier.intent?.kind === 'createNode'
      && earlier.resources.some((resource) => operation.resources.includes(resource))) creates.push(earlier.raw);
  }
  return creates;
}

// Intended graphs belong to maps, not mounted canvases or GET caches. Raw writes
// for the same entity are ordered; unrelated captures stay concurrent. A save
// finishes only after both its raw write and order reconciliation have settled.
const GRAPH_CHECKPOINT_DELAY_MS = 400;

// The server answered and stored nothing: refused content, or a project, parent
// or connection that no longer exists.
const storedNothing = (error) => isRefused(error) || error?.status === 404;

export function createHierarchySaveCoordinator({ loadGraph, loadParents, replay, reorder, revise = () => null, acceptNode = (node) => node,
  onGraphChange: graphChanged = () => {}, onSaveChange = () => {} }) {
  const maps = new Map();
  const listeners = new Set();
  let snapshot = { graphs: new Map() };
  let persist = null;
  let persistence = Promise.resolve();
  const records = () => [...maps].filter(([, state]) => state.operations.size).map(([mapId, state]) => ({
    id: mapId, mapId, graph: state.graph, version: state.version, revision: state.revision,
    parents: [...state.parents], operations: [...state.operations.values()].map((operation) => ({
      key: operation.key, resources: operation.resources, reads: operation.reads,
      parents: operation.parents, removal: operation.removal, reuseVersion: operation.reuseVersion,
      committed: operation.committed, intent: operation.intent
    }))
  }));
  // The journal holds the whole local graph, so writing it is proportional to the
  // project. Changes to the graph alone (typing into an idea that is still being
  // created) are batched; changes to what is pending write immediately, and
  // records() is what a page that is hidden or closed writes at once.
  let deferred = null;
  const checkpoint = () => {
    if (deferred) { clearTimeout(deferred); deferred = null; }
    if (!persist) return persistence;
    const writer = persist, saved = structuredClone(records());
    persistence = persistence.catch(() => {}).then(() => writer(saved));
    persistence.catch(() => {});
    return persistence;
  };
  const onGraphChange = (mapId) => {
    snapshot = { graphs: new Map([...maps].map(([id, state]) => [id, state.graph])) };
    graphChanged(mapId);
    if (!deferred && [...maps.values()].some((state) => state.operations.size)) {
      deferred = setTimeout(() => { deferred = null; checkpoint(); }, GRAPH_CHECKPOINT_DELAY_MS);
      deferred.unref?.();
    }
    for (const listener of listeners) listener();
  };
  let nextOperation = 0;
  const stateFor = (mapId) => {
    if (!maps.has(mapId)) maps.set(mapId, { graph: emptyGraph(), version: 0, revision: 0, generation: 0, drafts: new Set(), operations: new Map(), lanes: new Map(), parents: new Set(), tail: Promise.resolve() });
    return maps.get(mapId);
  };
  const notify = () => {
    checkpoint();
    onSaveChange(Object.fromEntries([...maps].flatMap(([mapId, state]) =>
      [...state.operations].map(([key, operation]) => [`${mapId}:${key}`, { mapId, status: operation.error ? 'error' : 'saving',
        ...(operation.failure && !operation.error ? { retrying: true } : {}),
        ...(operation.failure?.status ? { httpStatus: operation.failure.status, message: operation.failure.message } : {}) }]))));
  };
  const valid = (mapId, state, generation) => maps.get(mapId) === state && state.generation === generation;
  const active = (mapId, state, operation) => valid(mapId, state, operation.generation) && !operation.canceled;

  function observeVersion(map) {
    if (!map) return;
    const state = stateFor(map.id);
    if (mapRevision(map) < state.revision) return;
    state.version = map.version || 0;
    state.revision = mapRevision(map);
  }

  function receive(mapId, snapshot, generation = stateFor(mapId).generation) {
    const state = stateFor(mapId);
    if (generation !== state.generation || mapRevision(snapshot.map) < state.revision) return state.graph;
    observeVersion(snapshot.map);
    // A refresh can advance metadata, but cannot replace unsaved membership,
    // content or order, including background saves after switching maps.
    if (!state.operations.size && !state.drafts.size) {
      // Row order is not hierarchy order. Keep mounted idea targets stable
      // during attention refreshes, including a pointer click in progress.
      // Only advance the content revision when the corresponding row is accepted.
      const incoming = snapshot.nodes && new Map(snapshot.nodes.map((node) => [node.id, acceptNode(node)]));
      const nodes = incoming ? state.graph.nodes.flatMap((node) => {
        const next = incoming.get(node.id);
        incoming.delete(node.id);
        return next ? [next] : [];
      }).concat([...incoming.values()]) : state.graph.nodes;
      state.graph = { nodes, edges: snapshot.edges || state.graph.edges };
    }
    onGraphChange(mapId);
    return state.graph;
  }

  async function reconcile(mapId, state, operation) {
    const run = async () => {
      for (let attempt = 0; attempt < 12 && active(mapId, state, operation); attempt++) {
        let snapshot = loadParents ? await readParents(loadParents, mapId, [...state.parents]) : await loadGraph(mapId);
        if (!active(mapId, state, operation)) return;
        if (!loadParents && mapRevision(snapshot.map) < state.revision) continue;
        observeVersion(snapshot.map);
        let restart = false;
        for (const parentId of state.parents) {
          if (!loadParents && mapRevision(snapshot.map) < state.revision) { restart = true; break; }
          const siblings = childrenEdges(snapshot.edges, parentId);
          const present = new Set(siblings.map((edge) => edge.id));
          const desired = childrenEdges(state.graph.edges, parentId).map((edge) => edge.id).filter((id) => present.has(id));
          if (desired.length !== siblings.length) {
            // Await raw removal, not its full save (which itself reconciles).
            // A pending disconnect must not falsely complete this save or
            // deadlock the reconciliation queue.
            const removals = [...state.operations.values()].filter((item) => item.removal && item.rawPending);
            if (removals.length) {
              await Promise.allSettled(removals.map((item) => item.raw));
              restart = true;
              break;
            }
            // The server has children this tab does not intend here. One that
            // an unsaved local write owns (e.g. a failed removal) is local
            // intent: never resurrect it. Anything else was added or moved here
            // by another tab or device: adopt it so the save can converge.
            const desiredIds = new Set(desired);
            const foreign = siblings.filter((edge) => !desiredIds.has(edge.id));
            const owners = unsavedOwners(state);
            const blocking = foreign.flatMap((edge) => ownersOf(owners, state.graph, edge));
            if (blocking.some((item) => item.rawPending)) {
              await Promise.allSettled(blocking.map((item) => item.raw));
              restart = true;
              break;
            }
            if (blocking.length) throw new Error('A branch removal is not saved. Retry saving to finish syncing.');
            if (loadParents) {
              snapshot = await loadParents(mapId, [parentId], { shallow: false });
              if (!active(mapId, state, operation)) return;
              // Membership may change between the shallow and deep reads.
              const latest = childrenEdges(snapshot.edges, parentId);
              if (JSON.stringify(latest.map((edge) => edge.id)) !== JSON.stringify(siblings.map((edge) => edge.id))) { restart = true; break; }
            }
            state.graph = adoptBranches(state.graph, snapshot, parentId, foreign, owners, acceptNode);
            onGraphChange(mapId);
            restart = true;
            break;
          }
          if (desired.some((id, index) => id !== siblings[index].id)) {
            if (!active(mapId, state, operation)) return;
            try {
              const updated = await reorder(mapId, { parentNodeId: parentId, edgeIds: desired, expectedVersion: snapshot.map.version, ...(snapshot.orderVersions?.[parentId] ? { parentExpectedVersion: snapshot.orderVersions[parentId] } : {}), reuseVersion: operation.reuseVersion });
              if (!active(mapId, state, operation)) return;
              observeVersion(updated.map);
              if (loadParents) { restart = true; break; }
              snapshot = { ...snapshot, ...updated };
            } catch (error) {
              if (error.status === 409) { restart = true; break; }
              throw error;
            }
          }
          const latest = childrenEdges(state.graph.edges, parentId).map((edge) => edge.id).filter((id) => present.has(id));
          if (JSON.stringify(latest) !== JSON.stringify(desired)) { restart = true; break; }
        }
        if (restart) continue;
        if (!active(mapId, state, operation)) return;
        if (!loadParents && mapRevision(snapshot.map) < state.revision) continue;
        return;
      }
      if (active(mapId, state, operation)) throw new Error('Sibling order is still changing. Retry saving to finish syncing.');
    };
    const task = state.tail.catch(() => {}).then(run);
    state.tail = task;
    return task;
  }

  function attempt(mapId, state, operation) {
    if (operation.running) return operation.running;
    operation.error = null;
    if (!operation.committed) {
      const dependencies = [...new Set([...operation.resources, ...operation.reads].map((resource) => state.lanes.get(resource)).filter(Boolean))];
      const creates = createsBefore(state, operation);
      operation.rawPending = true;
      operation.raw = Promise.allSettled(dependencies).then(async () => {
        await Promise.all(creates);
        // A browser that cannot keep the journal must still reach the server.
        if (persist) await checkpoint().catch(() => {});
        if (!active(mapId, state, operation)) return;
        try { return await operation.write(operation.intent); }
        catch (error) {
          const intent = storedNothing(error) && operation.intent && active(mapId, state, operation) && revise(mapId, operation.intent);
          if (!intent) throw error;
          operation.intent = intent;
          if (persist) await checkpoint().catch(() => {});
          if (!active(mapId, state, operation)) return;
          return operation.write(intent);
        }
      }).then((result) => {
        if (active(mapId, state, operation)) {
          operation.committed = true;
          operation.result = result;
          observeVersion(result?.map);
        }
        return result;
      }).finally(() => {
        operation.rawPending = false;
        for (const resource of operation.resources) if (state.lanes.get(resource) === operation.raw) state.lanes.delete(resource);
      });
      for (const resource of operation.resources) state.lanes.set(resource, operation.raw);
    }
    const task = (async () => {
      try {
        await operation.raw;
        if (!active(mapId, state, operation)) return operation.result;
        await reconcile(mapId, state, operation);
        if (active(mapId, state, operation)) {
          state.operations.delete(operation.key);
          if (!state.operations.size) state.parents.clear();
        }
        return operation.result;
      } catch (error) {
        if (!active(mapId, state, operation)) return;
        operation.error = error;
        operation.failure = error;
        throw error;
      } finally {
        operation.running = null;
        notify();
      }
    })();
    operation.running = task;
    task.catch(() => {});
    notify();
    return task;
  }

  return {
    setPersistence(writer) { persist = writer; },
    checkpoint,
    records,
    async restore(saved) {
      for (const record of saved) {
        if (!record.mapId || !Array.isArray(record.operations)) continue;
        const state = stateFor(record.mapId);
        state.graph = { ...record.graph, nodes: record.graph.nodes.map(acceptNode) };
        state.version = record.version;
        state.revision = record.revision;
        state.parents = new Set(record.parents);
        for (const stored of record.operations) {
          const sequence = /^operation-(\d+)$/.exec(stored.key);
          if (sequence) nextOperation = Math.max(nextOperation, Number(sequence[1]));
          const operation = { ...stored, generation: state.generation,
            write: (intent) => replay(record.mapId, intent), raw: Promise.resolve() };
          state.operations.set(operation.key, operation);
        }
      }
      onGraphChange();
      notify();
      // Rebuild lanes in insertion order before dependent content writes run.
      const running = [...maps].flatMap(([mapId, state]) => [...state.operations.values()].map((operation) => attempt(mapId, state, operation)));
      await Promise.allSettled(running);
    },
    // Resolves once the server has the idea: a create that failed is tried again.
    async ensureNode(mapId, nodeId) {
      const state = maps.get(mapId);
      const creation = [...(state?.operations.values() || [])].find((operation) => !operation.committed
        && operation.intent?.kind === 'createNode' && operation.resources.includes(`node:${nodeId}`));
      if (creation && !creation.rawPending) attempt(mapId, state, creation);
      await (creation?.raw || state?.lanes.get(`node:${nodeId}`));
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => snapshot,
    graph: (mapId) => maps.get(mapId)?.graph,
    version: (mapId) => maps.get(mapId)?.version || 0,
    revision: (mapId) => maps.get(mapId)?.revision || 0,
    draft(mapId, nodeId, active) {
      const drafts = stateFor(mapId).drafts;
      if (active) drafts.add(nodeId);
      else drafts.delete(nodeId);
    },
    generation: (mapId) => stateFor(mapId).generation,
    observeVersion,
    receive,
    editNodes(mapId, update) {
      if (!mapId) return;
      const state = stateFor(mapId);
      state.graph = { ...state.graph, nodes: typeof update === 'function' ? update(state.graph.nodes) : update };
      onGraphChange(mapId);
    },
    editEdges(mapId, update) {
      if (!mapId) return;
      const state = stateFor(mapId);
      const edges = typeof update === 'function' ? update(state.graph.edges) : update;
      for (const parent of changedParents(state.graph.edges, edges)) state.parents.add(parent);
      state.graph = { ...state.graph, edges: compactSiblingOrders(edges) };
      onGraphChange(mapId);
    },
    run(mapId, { key = `operation-${++nextOperation}`, resources = [], reads = [], parents = [], removal = false, reuseVersion = false, intent, write }) {
      const state = stateFor(mapId);
      for (const parent of parents.filter(Boolean)) state.parents.add(parent);
      let operation = state.operations.get(key);
      if (!operation) {
        // Undo/redo supersedes older writes to the same complete entity set.
        // Keep their raw lanes so a held request still settles before its
        // compensation, but never retry the superseded intent later.
        const written = new Set(resources);
        for (const [oldKey, previous] of state.operations) {
          if (previous.resources.length && previous.resources.every((resource) => written.has(resource))) {
            previous.canceled = true;
            state.operations.delete(oldKey);
          }
        }
        operation = { key, resources, reads, parents, removal, reuseVersion, intent, write, generation: state.generation, committed: false };
        state.operations.set(key, operation);
      }
      return attempt(mapId, state, operation);
    },
    cancel(mapId, key) {
      const state = maps.get(mapId);
      const operation = state?.operations.get(key);
      if (operation) { operation.canceled = true; state.operations.delete(key); notify(); }
      // Entity lanes remain until raw settlement: a compensating delete or undo
      // cannot overtake a held create/delete request.
      return Boolean(operation);
    },
    retry(mapId, key) {
      const state = maps.get(mapId);
      const operation = state?.operations.get(key);
      return operation ? attempt(mapId, state, operation) : Promise.resolve();
    },
    async flushAll() {
      const retried = new Set();
      while (true) {
        const pending = [...maps].flatMap(([mapId, state]) => [...state.operations.values()].map((operation) => ({ mapId, state, operation })));
        if (!pending.length) return true;
        const tasks = pending.map(({ mapId, state, operation }) => {
          if (operation.error && !retried.has(operation)) {
            retried.add(operation);
            return attempt(mapId, state, operation);
          }
          return operation.running;
        }).filter(Boolean);
        if (!tasks.length) return false;
        await Promise.allSettled(tasks);
        if ([...maps.values()].some((state) => [...state.operations.values()].some((operation) => operation.error))) return false;
      }
    },
    hasPending: () => [...maps.values()].some((state) => state.operations.size),
    status(mapId) {
      const operations = [...maps].filter(([id]) => !mapId || id === mapId).flatMap(([, state]) => [...state.operations.values()]);
      return operations.some((operation) => operation.error) ? 'error' : operations.length ? 'saving' : 'saved';
    },
    // Every raw write reached the server and only unreconciled order intent is
    // local, so replacing the intended graph with the server's loses no saved
    // work. The UI offers this when Retry cannot converge.
    canResync(mapId) {
      const state = maps.get(mapId);
      return Boolean(state?.operations.size) && !state.drafts.size &&
        [...state.operations.values()].every((operation) => operation.committed && !operation.running);
    },
    reset(mapId, snapshot) {
      const old = maps.get(mapId);
      if (old) { old.generation++; for (const operation of old.operations.values()) operation.canceled = true; }
      maps.delete(mapId);
      stateFor(mapId).generation = old?.generation || 0;
      receive(mapId, snapshot);
      notify();
    },
    forget(mapId) {
      const state = maps.get(mapId);
      if (state) { state.generation++; maps.delete(mapId); }
      onGraphChange(mapId);
      notify();
    },
    clear() { maps.clear(); notify(); onGraphChange(); }
  };
}
