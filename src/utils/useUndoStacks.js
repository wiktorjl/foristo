import { useCallback, useRef, useState } from 'react';

const MAX_UNDO_ENTRIES = 40;

// Undo/redo handlers reserve an entry synchronously. State alone is too late:
// two key presses in one tick would otherwise capture the same action.
export default function useUndoStacks() {
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);

  const writeUndoStacks = useCallback((undo, redo) => {
    undoStackRef.current = undo;
    redoStackRef.current = redo;
    setUndoStack(undo);
    setRedoStack(redo);
  }, []);

  const pushUndoAction = useCallback((action) => {
    const prev = undoStackRef.current;
    const last = prev.at(-1);
    let next;
    if (action.group && last?.group === action.group && last.nodeId === action.nodeId && last.mapId === action.mapId) {
      const merged = { ...action, beforePatch: last.beforePatch };
      next = JSON.stringify(merged.beforePatch) === JSON.stringify(merged.afterPatch)
        ? prev.slice(0, -1) : [...prev.slice(0, -1), merged];
    } else {
      next = [...prev.slice(-(MAX_UNDO_ENTRIES - 1)), action];
    }
    writeUndoStacks(next, []);
  }, [writeUndoStacks]);

  // Forgets entries that can no longer be replayed, for example edits to a
  // project that was deleted, restored or reloaded from the server.
  const dropUndoEntries = useCallback((matches) => {
    const keep = (stack) => stack.flatMap((entry) => {
      if (matches(entry)) return [];
      const entries = entry.entries?.filter((item) => !matches(item));
      if (!entries || entries.length === entry.entries.length) return [entry];
      return entries.length ? [{ ...entry, entries }] : [];
    });
    writeUndoStacks(keep(undoStackRef.current), keep(redoStackRef.current));
  }, [writeUndoStacks]);

  return { undoStack, redoStack, undoStackRef, redoStackRef, writeUndoStacks, pushUndoAction, dropUndoEntries };
}
