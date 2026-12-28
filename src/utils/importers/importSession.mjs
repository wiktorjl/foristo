/**
 * Opens a chosen file in a worker, so a large map does not freeze the page.
 * close() stops whatever is running; its promises then never settle.
 */
export function createImportSession() {
  const waiting = new Map();
  let worker = null;
  let local = null;
  let ready = false;
  let next = 0;

  // Browsers without module workers convert in the page.
  const runHere = async (id, { file, choice, limits }) => {
    const { resolve, reject } = waiting.get(id);
    try {
      if (file) {
        const { openDocument } = await import('./openDocument.mjs');
        local = await openDocument(file);
      }
      resolve(file ? local : await local.build(choice, limits));
    } catch (error) { reject(error); }
  };
  const start = () => {
    worker = new Worker(new URL('./importWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.ready) { ready = true; return; }
      const { resolve, reject } = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
      else resolve(data.result);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      worker = null;
      const calls = [...waiting];
      if (!ready) for (const [id, { request }] of calls) runHere(id, request);
      else for (const [, { reject }] of calls) reject(new Error('This file needs more memory than your browser has available. Split it into smaller files.'));
    };
  };
  const call = (request) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, { resolve, reject, request });
    if (local) runHere(id, request);
    else worker.postMessage({ id, ...request });
  });
  return {
    /** @returns what openDocument tells about the file, without build. */
    open(file) { start(); return call({ file }); },
    build: (choice, limits) => call({ choice, limits }),
    close() { worker?.terminate(); waiting.clear(); }
  };
}
