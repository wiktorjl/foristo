// Sends idea saves that start together as one request. Formatting two hundred
// ideas is then one write and one history version, not two hundred. Each save
// still settles on its own, so conflicts, refusals and retries stay per idea.
export const MAX_BATCH = 200;
const MAX_BATCH_BYTES = 2_000_000;

export function createSaveBatcher({ single, many, schedule = (run) => setTimeout(run, 0) }) {
  let waiting = [];
  const settle = async (mapId, items) => {
    if (items.length === 1) {
      const [{ nodeId, payload, resolve, reject }] = items;
      return single(mapId, nodeId, payload).then(resolve, reject);
    }
    try {
      const { results, map } = await many(mapId, items.map(({ nodeId, payload }) => ({ ...payload, id: nodeId })));
      items.forEach(({ resolve, reject }, index) => {
        const result = results[index];
        if (result?.error) reject(Object.assign(new Error(result.error), { status: result.status, code: result.code, node: result.node, map }));
        else resolve({ ...result, map });
      });
    } catch (error) { for (const { reject } of items) reject(error); }
  };
  const send = () => {
    const items = waiting;
    waiting = [];
    // One request holds one project, and one kind of history step.
    const groups = new Map();
    for (const item of items) {
      const key = JSON.stringify([item.mapId, item.payload.reuseVersion === true]);
      const open = groups.get(key)?.at(-1);
      if (open && open.items.length < MAX_BATCH && open.bytes + item.bytes <= MAX_BATCH_BYTES) { open.items.push(item); open.bytes += item.bytes; }
      else groups.set(key, [...(groups.get(key) || []), { items: [item], bytes: item.bytes }]);
    }
    for (const batches of groups.values()) for (const batch of batches) settle(batch.items[0].mapId, batch.items);
  };
  return (mapId, nodeId, payload) => {
    // Typing keeps its own requests: they carry whole notes, join one version
    // per writing session, and may have to outlive the page.
    if (payload.editingGroup !== undefined) return single(mapId, nodeId, payload);
    return new Promise((resolve, reject) => {
      if (!waiting.length) schedule(send);
      waiting.push({ mapId, nodeId, payload, resolve, reject, bytes: JSON.stringify(payload).length });
    });
  };
}
