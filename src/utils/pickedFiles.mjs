// What the person chose or dropped to import: one File, or several together as
// { name, entries: [{ path, file }] }, with each file's path inside the folder.
const MAX_FILES = 20_000;
const SEVERAL = 'Imported notes';

/** From a file field. */
export function pickedFiles(list) {
  const files = [...(list ?? [])];
  if (!files.length) return null;
  const inFolder = Boolean(files[0].webkitRelativePath);
  if (files.length === 1 && !inFolder) return files[0];
  return { name: inFolder ? files[0].webkitRelativePath.split('/')[0] : SEVERAL,
    entries: files.slice(0, MAX_FILES).map((file) => ({ path: file.webkitRelativePath || file.name, file })) };
}

/** From a drop, which must be read right away: entries are gone after the event. */
export async function droppedFiles({ items, files }) {
  const roots = [...(items ?? [])].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.some((entry) => entry.isDirectory)) return pickedFiles(files);
  const entries = [];
  const waiting = [...roots];
  while (waiting.length && entries.length < MAX_FILES) {
    const entry = waiting.pop();
    if (entry.isFile) entries.push({ path: entry.fullPath.replace(/^\//, ''), file: await new Promise((resolve, reject) => { entry.file(resolve, reject); }) });
    else {
      // A directory is read in batches, the last of them empty.
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((resolve, reject) => { reader.readEntries(resolve, reject); });
        if (!batch.length) break;
        waiting.push(...batch);
      }
    }
  }
  return { name: roots.length === 1 ? roots[0].name : SEVERAL, entries };
}
