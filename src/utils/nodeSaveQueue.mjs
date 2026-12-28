// The server read these requests, refused them and stored nothing: sending the
// same content again cannot succeed until the content, or a limit, changes.
export const isRefused = (error) => [400, 413, 422].includes(error?.status);

// Failures that can pass on their own: no answer, or a server that is busy.
export const isPassingFailure = (state) => state?.status === 'error' && !state.conflict
  && (!state.httpStatus || state.httpStatus >= 500 || [408, 429].includes(state.httpStatus));

// Fields that are only valid together are saved together.
const FIELD_GROUPS = [['images', 'asset_ids', 'attachment_labels']];
const groupOf = (field) => FIELD_GROUPS.find((group) => group.includes(field)) || [field];
const pick = (patch, fields) => Object.fromEntries(Object.entries(patch).filter(([field]) => fields.includes(field)));

// Merge edits and serialize each idea's writes. A failed batch whose outcome is
// unknown remains immutable: retry it before sending edits made while it was in
// flight. A refused batch returns to the editable patch, and its fields are then
// sent one group at a time, so one bad field never holds back the others or a
// later correction of itself.
export function createNodeSaveQueue({ save, ready, onChange, onSaved = () => {}, delay = 180,
  textDelay = () => delay, maxWait = Infinity, prepare, capture, preserveFailed = false, describe = () => ({}) }) {
  const entries = new Map();
  let persist = null;
  let persistence = Promise.resolve();
  const snapshot = () => [...entries].map(([id, entry]) => ({ id, mapId: entry.mapId,
    patch: entry.patch, options: entry.options, batch: entry.batch, ...describe(id) }));
  let issued = 0;
  const checkpoint = ({ coalesce = false } = {}) => {
    if (!persist) return persistence;
    const writer = persist;
    // Start in the same event turn as the edit. WebKit can discard a write
    // started on pagehide. If storage falls behind, write the latest snapshot.
    // Capture before sign-out can detach the writer and clear the queue.
    const records = snapshot();
    const turn = ++issued;
    persistence = persistence.catch(() => {}).then(() => {
      if (!coalesce || turn === issued) return writer(structuredClone(records));
    });
    persistence.catch(() => {});
    return persistence;
  };
  // Saves that start together share one journal write and go on together, so
  // that saveBatch.mjs can send them as one request.
  let journaling = null;
  const journaled = () => journaling ||= new Promise((resolve) => { setTimeout(resolve, 0); }).then(() => {
    journaling = null;
    return checkpoint();
  }).catch(() => {});
  const notify = () => {
    onChange(Object.fromEntries([...entries].map(([id, entry]) => {
      const error = entry.error || entry.refusal;
      // While a failed save is tried again, its state still says what failed.
      const failure = error || entry.failure;
      return [id, {
        mapId: entry.mapId, status: error ? 'error' : 'saving',
        ...(failure?.status ? { httpStatus: failure.status, message: failure.message } : {}),
        ...(error?.code === 'NODE_REVISION_CONFLICT' ? { conflict: error.node, message: error.message } : {}),
        ...(failure && !error ? { retrying: true } : {}),
        ...(entry.refused.size ? { refused: [...entry.refused] } : {})
      }];
    })));
  };
  const changed = () => { checkpoint(); notify(); };
  const newEntry = (mapId, values) => ({ mapId, patch: {}, options: {}, batch: null, error: null, running: null,
    failure: null, timer: null, together: null, startedAt: null, separately: false, held: new Set(), refused: new Set(), refusal: null, ...values });
  const stopTimer = (entry) => { clearTimeout(entry.timer); entry.timer = null; };
  // refused and refusal are what the notices show; held is what waits.
  const settleRefused = (entry, fields) => {
    for (const field of fields) entry.refused.delete(field);
    if (!entry.refused.size) entry.refusal = null;
  };
  // The part of the patch to send next: all of it, or one group after a refusal.
  const sendable = (entry) => {
    const fields = Object.keys(entry.patch).filter((field) => !entry.held.has(field));
    return pick(entry.patch, entry.separately && fields.length ? groupOf(fields[0]).filter((field) => fields.includes(field)) : fields);
  };

  // drain sends everything now, including fields refused before. A timed save
  // leaves edits made while it was in flight to the timer they started.
  async function flush(id, drain = true) {
    const entry = entries.get(id);
    if (!entry) return;
    stopTimer(entry);
    if (entry.running) {
      await entry.running;
      if (entries.get(id) === entry && !entry.error) return flush(id, drain);
      return;
    }
    // A conflict requires an explicit decision, not the generic Retry button.
    if (entry.error?.code === 'NODE_REVISION_CONFLICT') return;
    if (drain) entry.held.clear();
    await send(id, entry, drain);
  }

  async function send(id, entry, drain) {
    if (!entry.batch && !Object.keys(sendable(entry)).length) return;
    entry.error = null;
    entry.running = (async () => {
      let sent = false;
      try {
        if (ready) await ready(entry.mapId, id);
        if (entries.get(id) !== entry) return;
        if (!entry.batch) {
          const patch = sendable(entry);
          const options = prepare ? prepare(entry.mapId, id, patch, entry.options) : entry.options;
          entry.patch = pick(entry.patch, Object.keys(entry.patch).filter((field) => !Object.hasOwn(patch, field)));
          entry.batch = { patch, options };
          entry.startedAt = null;
        }
        const batch = entry.batch;
        // A browser that cannot keep the journal must still reach the server.
        if (persist) await journaled();
        if (entries.get(id) !== entry) return;
        sent = true;
        const result = await save(entry.mapId, id, batch.patch, batch.options);
        if (entries.get(id) !== entry) return;
        entry.batch = null;
        entry.failure = null;
        settleRefused(entry, Object.keys(batch.patch));
        // Later keystrokes were made on top of this batch, even if a replay
        // returns a newer canonical row written by another device.
        const revision = result?.acknowledgedRevision ?? result?.node?.content_revision;
        if (Number.isSafeInteger(revision)) entry.options.expectedRevision = revision;
        if (!Object.keys(entry.patch).length) entries.delete(id);
        // An entry kept only for a refused field starts its next edit afresh.
        else if (!Object.keys(sendable(entry)).length) entry.options = { expectedRevision: entry.options.expectedRevision };
        if (result === undefined) onSaved(entry.mapId, id, batch.patch);
        else onSaved(entry.mapId, id, batch.patch, result);
      } catch (error) {
        if (entries.get(id) !== entry) return;
        const refused = sent && isRefused(error);
        if (entry.batch && (refused || !preserveFailed)) {
          const { patch, options } = entry.batch;
          const newer = Object.keys(entry.patch);
          entry.patch = { ...patch, ...entry.patch };
          if (options.expectedRevision !== undefined) entry.options.expectedRevision ??= options.expectedRevision;
          entry.batch = null;
          if (refused) {
            // Alone in its batch, this group is what the server refuses, unless
            // it was edited again meanwhile. Otherwise find it by sending each.
            const fields = Object.keys(patch);
            const alone = fields.every((field) => groupOf(fields[0]).includes(field));
            if (alone && !fields.some((field) => newer.includes(field))) {
              for (const field of fields) { entry.held.add(field); entry.refused.add(field); }
              entry.refusal = error;
            }
            entry.separately = true;
            entry.failure = null;
            return;
          }
        }
        entry.error = error;
        entry.failure = error;
      } finally {
        entry.running = null;
        changed();
      }
    })();
    notify();
    await entry.running;
    if (entries.get(id) === entry && !entry.error && (drain || entry.separately || !entry.timer)) {
      stopTimer(entry);
      await send(id, entry, drain);
    }
  }

  // Adds an edit to an idea's entry and starts its timer. Entries last edited
  // together are saved together. Returns whether the save states changed.
  function add(mapId, id, patch, options, together = null) {
    let entry = entries.get(id);
    const created = !entry;
    if (!entry) {
      entry = newEntry(mapId, { options: capture ? capture(mapId, id, patch, options) : {} });
      entries.set(id, entry);
    }
    stopTimer(entry);
    const corrected = Object.keys(patch).some((field) => entry.held.has(field));
    if (corrected) { entry.held.clear(); settleRefused(entry, Object.keys(patch)); }
    entry.patch = { ...entry.patch, ...patch };
    entry.options = { ...entry.options, ...options };
    entry.startedAt ??= Date.now();
    const textOnly = Object.keys(patch).every((key) => key === 'label' || key === 'description');
    const wait = Math.max(0, Math.min(textOnly ? textDelay(entry.patch) : delay, maxWait - (Date.now() - entry.startedAt)));
    entry.together = together;
    entry.timer = setTimeout(() => {
      if (!together) flush(id, false);
      else for (const [other, { together: group }] of [...entries]) if (group === together) flush(other, false);
    }, wait);
    return created || corrected;
  }

  return {
    enqueue(mapId, id, patch, options = {}) {
      // Save states report only presence and errors, which another edit to a
      // queued idea does not change; skip re-rendering every subscriber.
      if (add(mapId, id, patch, options)) changed();
      else checkpoint({ coalesce: true });
    },
    // The same for edits made to several ideas at once: [{ id, patch }].
    enqueueMany(mapId, edits, options = {}) {
      const together = {};
      if (edits.filter(({ id, patch }) => add(mapId, id, patch, options, together)).length) changed();
      else checkpoint({ coalesce: true });
    },
    overlay(node) {
      const entry = entries.get(node.id);
      return entry ? { ...node, ...entry.batch?.patch, ...entry.patch } : node;
    },
    resolve(id, keepMine) {
      const entry = entries.get(id);
      if (!entry?.error?.node) return;
      const server = entry.error.node;
      stopTimer(entry);
      if (!keepMine) entries.delete(id);
      else {
        entry.patch = { ...entry.batch?.patch, ...entry.patch };
        entry.options = { ...entry.options, expectedRevision: server.content_revision };
        entry.batch = null;
        entry.error = null;
      }
      changed();
      return server;
    },
    async flushAll() {
      await Promise.all([...entries.keys()].map((id) => flush(id)));
      return entries.size === 0;
    },
    async flushNode(id) { await flush(id); return !entries.has(id); },
    hasPending: () => entries.size > 0,
    status(mapId) {
      const pending = [...entries.values()].filter((entry) => !mapId || entry.mapId === mapId);
      return pending.some((entry) => entry.error || entry.refusal) ? 'error' : pending.length ? 'saving' : 'saved';
    },
    hasNode: (id) => entries.has(id),
    snapshot,
    checkpoint,
    setPersistence(writer) { persist = writer; },
    restore(records) {
      for (const record of records) {
        if (!record?.id || !record.mapId || entries.has(record.id)) continue;
        entries.set(record.id, newEntry(record.mapId, { patch: record.patch || {}, options: record.options || {},
          batch: record.batch || null, startedAt: Date.now() }));
      }
      notify();
    },
    // Gives up the fields the server refuses; the idea's other edits still save.
    discardRefused(id) {
      const entry = entries.get(id);
      if (!entry?.refused.size) return;
      entry.patch = pick(entry.patch, Object.keys(entry.patch).filter((field) => !entry.refused.has(field)));
      settleRefused(entry, [...entry.refused]);
      if (!entry.batch && !entry.running && !Object.keys(entry.patch).length) entries.delete(id);
      changed();
    },
    discard(id) {
      const entry = entries.get(id);
      clearTimeout(entry?.timer);
      entries.delete(id);
      changed();
      return entry?.running;
    },
    clear() {
      for (const entry of entries.values()) clearTimeout(entry.timer);
      entries.clear();
      changed();
    }
  };
}
