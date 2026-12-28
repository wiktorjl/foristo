import { randomId } from './randomId.mjs';

const DATABASE = 'turbo-pending-edits';
const STORE = 'drafts';
const ownerKey = 'turbo_draft_owner';
const newId = randomId;

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Each tab owns a journal. Web Locks prevent another live tab from replaying it;
// an abandoned journal can be adopted after a tab or browser has been discarded.
export async function openPendingEditJournal(accountId, { kind = 'content' } = {}) {
  const scope = `${new URL('.', document.baseURI).href}|${accountId}|${kind}`;
  let owner;
  try { owner = sessionStorage.getItem(ownerKey); } catch (_) {}
  owner ||= newId();
  let release;
  const lockName = (id) => `turbo-drafts:${scope}:${id}`;
  const acquire = async (id) => {
    if (!navigator.locks) return true;
    return new Promise((resolve, reject) => {
      navigator.locks.request(lockName(id), { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        if (lock) return new Promise((done) => { release = done; });
      }).catch(reject);
    });
  };
  if (!(await acquire(owner))) {
    owner = newId();
    await acquire(owner);
  }
  try { sessionStorage.setItem(ownerKey, owner); } catch (_) {}
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'key' });
  let db;
  try { db = await requestValue(opening); } catch (error) { release?.(); throw error; }
  const key = `${scope}|${owner}`;
  const deletedKey = `${new URL('.', document.baseURI).href}|${accountId}|deleted`;
  const transact = (change) => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Could not preserve pending edits.'));
    change(transaction.objectStore(STORE), (value) => { result = value; });
  });
  let deleted = false;
  let tail = Promise.resolve();
  // IndexedDB orders writes to this store by transaction creation. Queue the
  // put and commit now: WebKit can drop a write waiting for a read callback
  // when the tab closes. A deletion marker always wins, even in a live tab.
  const save = (records) => {
    tail = transact((store) => {
      if (!records.length || deleted) store.delete(key);
      else {
        const marker = store.get(deletedKey);
        marker.onsuccess = () => { deleted = Boolean(marker.result); };
        store.put({ key, scope, owner, records, updatedAt: Date.now() });
      }
      store.transaction.commit?.();
    }).then(() => {
      if (deleted && records.length) return transact((store) => store.delete(key));
    });
    return tail;
  };
  let retained = [];
  return {
    // merge(older, newer) combines two tabs' records of one id. Without it the
    // second is kept apart, for text a person has to choose between.
    async restore({ merge } = {}) {
      const records = await requestValue(db.transaction(STORE).objectStore(STORE).getAll());
      const own = records.find((row) => row.key === key);
      // Clean up drafts left by older tabs after an account was deleted.
      const prefixes = records.filter((row) => row.tombstone).map((row) => row.key.slice(0, -'deleted'.length));
      const leftover = records.filter((row) => !row.tombstone && prefixes.some((prefix) => row.key.startsWith(prefix)));
      if (leftover.length) await transact((store) => { for (const row of leftover) store.delete(row.key); });
      deleted = records.some((row) => row.key === deletedKey);
      if (deleted) return [];
      let restored = own?.records || [];
      let updatedAt = own?.updatedAt || 0;
      for (const row of records.filter((row) => row.scope === scope && row.key !== key)) {
        const adopt = async () => {
          const ids = new Set(restored.map((record) => record.id));
          // Keep a second draft of the same idea for a later recovery rather
          // than silently overwriting either tab's text.
          if (merge) {
            const theirs = new Map(row.records.map((record) => [record.id, record]));
            restored = restored.map((record) => {
              const other = theirs.get(record.id);
              if (!other) return record;
              return row.updatedAt > updatedAt ? merge(record, other) : merge(other, record);
            });
            updatedAt = Math.max(updatedAt, row.updatedAt);
            row.records = row.records.filter((record) => !ids.has(record.id));
          } else if (row.records.some((record) => ids.has(record.id))) {
            retained.push(...row.records.map((record) => ({ key: row.key, record })));
            return;
          }
          restored = [...restored, ...row.records];
          await transact((store) => {
            store.put({ key, scope, owner, records: restored, updatedAt: Date.now() });
            store.delete(row.key);
          });
        };
        if (navigator.locks) await navigator.locks.request(lockName(row.owner), { ifAvailable: true }, (lock) => lock && adopt());
        else if (Date.now() - row.updatedAt > 60_000) await adopt();
      }
      return restored;
    },
    retained: () => retained,
    async discardRetained(key, id) {
      await transact((store) => {
        const reading = store.get(key);
        reading.onsuccess = () => {
          const row = reading.result;
          if (!row || row.scope !== scope) return;
          row.records = row.records.filter((record) => record.id !== id);
          if (row.records.length) store.put(row);
          else store.delete(key);
        };
      });
      retained = retained.filter((draft) => draft.key !== key || draft.record.id !== id);
    },
    save,
    saveNow(records) { save(records).catch(() => {}); },
    async close() { await tail.catch(() => {}); db.close(); release?.(); }
  };
}

export async function deletePendingEditJournals(accountId) {
  const prefix = `${new URL('.', document.baseURI).href}|${accountId}|`;
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'key' });
  const db = await requestValue(opening);
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      transaction.oncomplete = resolve;
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
      const listing = store.getAll();
      listing.onsuccess = () => {
        for (const row of listing.result) if (row.key.startsWith(prefix)) store.delete(row.key);
        // Live tabs cannot recreate drafts for an explicitly deleted account.
        store.put({ key: `${prefix}deleted`, tombstone: true });
      };
    });
  } finally { db.close(); }
}
