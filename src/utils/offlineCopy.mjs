// What this browser keeps so the app can open without a connection: who is
// signed in, the list of projects, and each project opened here, as last shown.
// Unsaved edits are not its concern; the pending-edit journal has those.
//
// The copy belongs to one session. Every read and write compares the session's
// token (stored as a digest), so another account never sees it, and signing out
// deletes it.
const DATABASE = 'turbo-offline';
const STORE = 'copies';
/** Projects kept, most recently opened first. */
export const KEPT_PROJECTS = 20;

const scope = () => new URL('.', document.baseURI).href;

/** Whether the app can open offline here: it needs a service worker, and so HTTPS or localhost. */
export const offlineSupported = () => /^https?:$/.test(location.protocol) && window.isSecureContext
  && 'serviceWorker' in navigator && 'indexedDB' in window && Boolean(crypto.subtle);

async function digest(token) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const openDatabase = () => new Promise((resolve, reject) => {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'key' });
  opening.onsuccess = () => resolve(opening.result);
  opening.onerror = () => reject(opening.error);
});

// Runs change(store, done) in one transaction and resolves with what it passed
// to done. Only IndexedDB callbacks may continue it, so nothing is awaited.
function transact(db, mode, change) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let result = null;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
    change(transaction.objectStore(STORE), (value) => { result = value; });
  });
}

const removeScope = (store) => store.delete(IDBKeyRange.bound(`${scope()}|`, `${scope()}|\uffff`));

/** Deletes everything kept for this installation. */
export async function clearOfflineCopy() {
  const db = await openDatabase();
  try { await transact(db, 'readwrite', removeScope); } finally { db.close(); }
}

/** The copy of the session with this token. */
export async function openOfflineCopy(token) {
  const owner = await digest(token);
  const db = await openDatabase();
  const key = (name) => `${scope()}|${name}`;
  // The account, once begin or readSession has found it. Rows name it too.
  let userId = null;
  // When each project this page has kept was opened, as the session's row says.
  const listed = new Map();
  // Writes a row without reading first, and commits: a page that is closing gets
  // no further callback.
  const putNow = (row) => transact(db, 'readwrite', (store) => {
    store.put({ ...row, userId });
    store.transaction.commit?.();
  });
  const withSession = (mode, change) => transact(db, mode, (store, done) => {
    const reading = store.get(key('session'));
    reading.onsuccess = () => { if (reading.result?.owner === owner) change(store, reading.result, done); };
  });

  return {
    /** Starts the copy, or continues this account's. The server has just confirmed the session. */
    begin: (user, allowSignups) => transact(db, 'readwrite', (store) => {
      userId = user.id;
      const reading = store.get(key('session'));
      reading.onsuccess = () => {
        const saved = reading.result;
        const same = saved?.user.id === user.id;
        if (!same) removeScope(store);
        store.put({ key: key('session'), owner, user, allowSignups, projects: same ? saved.projects : {} });
      };
    }),
    /** { user, allowSignups, maps, projects }, where projects are the ids of those kept, or null. */
    readSession: () => withSession('readonly', (store, session, done) => {
      const reading = store.get(key('maps'));
      userId = session.user.id;
      reading.onsuccess = () => done({ user: session.user, allowSignups: session.allowSignups,
        maps: reading.result?.userId === userId ? reading.result.maps : [], projects: Object.keys(session.projects) });
    }),
    /** A kept project as { map, nodes, edges }, or null. */
    readProject: (mapId) => withSession('readonly', (store, session, done) => {
      const reading = store.get(key(`map|${mapId}`));
      reading.onsuccess = () => done(reading.result?.userId === session.user.id ? reading.result.graph : null);
    }),
    /** Keeps the list of projects, and drops the copies of those no longer in it. closing: the page is going away. */
    saveMaps(maps, { closing = false } = {}) {
      if (closing && userId) return putNow({ key: key('maps'), maps });
      return withSession('readwrite', (store, session) => {
        store.put({ key: key('maps'), userId, maps });
        const present = new Set(maps.map((map) => map.id));
        const removed = Object.keys(session.projects).filter((id) => !present.has(id));
        if (!removed.length) return;
        for (const id of removed) { listed.delete(id); delete session.projects[id]; store.delete(key(`map|${id}`)); }
        store.put(session);
      });
    },
    /** Keeps a project. openedAt is when it was opened, which decides what is dropped first. */
    saveProject(graph, openedAt, { closing = false } = {}) {
      const { id } = graph.map;
      if (closing && listed.get(id) === openedAt) return putNow({ key: key(`map|${id}`), graph });
      return withSession('readwrite', (store, session) => {
        store.put({ key: key(`map|${id}`), userId, graph });
        listed.set(id, openedAt);
        if (session.projects[id] === openedAt) return;
        session.projects[id] = openedAt;
        const oldest = Object.entries(session.projects).sort(([, a], [, b]) => b - a).slice(KEPT_PROJECTS);
        for (const [old] of oldest) { listed.delete(old); delete session.projects[old]; store.delete(key(`map|${old}`)); }
        store.put(session);
      });
    },
    close: () => db.close()
  };
}
