/**
 * The rows of the browser's offline copy, read without the app's code. Empty
 * while the app has not made it yet; looking must not create it.
 * @param {import('playwright-core').Page} page
 */
export const keptRows = (page) => page.evaluate(async () => {
  const db = await new Promise((resolve) => {
    const opening = indexedDB.open('turbo-offline', 1);
    opening.onupgradeneeded = () => opening.transaction.abort();
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => resolve(null);
  });
  if (!db) return [];
  try {
    return await new Promise((resolve) => {
      const reading = db.transaction('copies').objectStore('copies').getAll();
      reading.onsuccess = () => resolve(reading.result);
    });
  } finally { db.close(); }
});
