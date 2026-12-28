// Ideas cut in one tab may be pasted in another. The tab they were cut in has
// their project's pending saves and undo history, so it is the one that removes
// them, once the other tab has saved the copies.
const ANSWER_MS = 1500;
const REMOVAL_MS = 60_000;

/**
 * @param {string} name shared by the tabs of one account
 * @param {{remove: (id: string) => Promise<boolean> | null, spent: (id: string) => void}} owner
 *   remove returns null when this tab does not have that cut.
 */
export function openCutChannel(name, { remove, spent }, Channel = globalThis.BroadcastChannel) {
  const channel = Channel ? new Channel(name) : null;
  const waiting = new Map();
  const send = (message) => channel?.postMessage(message);
  if (channel) channel.onmessage = async ({ data }) => {
    if (typeof data?.id !== 'string') return;
    if (data.type === 'spent') spent(data.id);
    if (data.type === 'remove') {
      const removal = remove(data.id);
      if (!removal) return;
      send({ type: 'removing', id: data.id });
      send({ type: 'answer', id: data.id, removed: await removal.catch(() => false) });
    }
    if (data.type === 'removing') waiting.get(data.id)?.extend();
    if (data.type === 'answer') waiting.get(data.id)?.finish(data.removed === true);
  };
  return {
    // Tells the other tabs that this cut was pasted or cancelled.
    spend: (id) => send({ type: 'spent', id }),
    // Resolves with whether the originals were removed, or null when the tab
    // they were cut in does not answer.
    removeElsewhere: (id) => channel ? new Promise((resolve) => {
      let timer = setTimeout(() => finish(null), ANSWER_MS);
      const finish = (result) => { clearTimeout(timer); waiting.delete(id); resolve(result); };
      waiting.set(id, { finish, extend: () => { clearTimeout(timer); timer = setTimeout(() => finish(false), REMOVAL_MS); } });
      send({ type: 'remove', id });
    }) : Promise.resolve(null),
    close: () => channel?.close()
  };
}
