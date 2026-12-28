import { ideaDefaults, IDEA_UNDO_FIELDS } from '../../shared/ideaFields.mjs';

// Structured content shares the normal save queue and undo.
export function nodeContentUndo(node, patch) {
  const beforePatch = {};
  const afterPatch = {};
  const defaults = ideaDefaults();
  for (const key of IDEA_UNDO_FIELDS) {
    if (patch[key] === undefined) continue;
    const before = node[key] ?? defaults[key];
    if (JSON.stringify(before) === JSON.stringify(patch[key])) continue;
    beforePatch[key] = structuredClone(before);
    afterPatch[key] = structuredClone(patch[key]);
  }
  return Object.keys(afterPatch).length ? { beforePatch, afterPatch } : null;
}

// Undoing a deletion sends the idea, and any ideas deleted with it, in one
// request, which the server accepts up to 5 MB.
const MAX_RESTORE_BYTES = 4_500_000;
export const canRestoreIdeas = (nodes) => new TextEncoder().encode(JSON.stringify(nodes)).length <= MAX_RESTORE_BYTES;
