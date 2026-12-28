import { useEffect, useRef } from 'react';
import { browserStorage } from './preferences.mjs';
import { noteDraftRecovery, readNoteDrafts, removeNoteDraft } from './noteLocalData.mjs';

// Notes were stored apart from ideas before 1.1.21. Text typed into one that
// had not reached the server when the app was updated is still in this browser:
// when its project opens, save it to the idea that replaced the note, or as a
// new idea when that one is gone. A draft is forgotten only once the server or
// this browser's journal of unsaved edits has it.
export default function useNoteDraftRecovery({ workspace, persistence, addIdea, showToast }) {
  const { user, currentMap, currentMapIdRef } = workspace;
  const { accountEpochRef, hierarchySaveRef, nodeSaveQueueRef, journalRef, structuralJournalRef } = persistence;
  const addIdeaRef = useRef(addIdea);
  addIdeaRef.current = addIdea;
  const runningRef = useRef(new Set());
  const accountId = user?.id;
  const mapId = currentMap?.id;
  const rootId = currentMap?.root_node_id;

  useEffect(() => {
    const running = runningRef.current;
    if (!accountId || !mapId || running.has(mapId)) return;
    const storage = browserStorage();
    const epoch = accountEpochRef.current;
    const isOpen = () => accountEpochRef.current === epoch && currentMapIdRef.current === mapId;
    const journaled = async (journal, checkpoint) => {
      if (!journal) return false;
      try { await checkpoint(); return true; } catch { return false; }
    };
    const recover = async () => {
      const edited = new Set();
      let recovered = 0;
      for (const draft of readNoteDrafts(storage, accountId)) {
        if (!isOpen()) return;
        const id = draft.noteId;
        const queue = nodeSaveQueueRef.current;
        const step = noteDraftRecovery(draft, { mapId, rootId, nodes: hierarchySaveRef.current.graph(mapId)?.nodes || [],
          taken: edited.has(id) || queue.hasNode(id) });
        if (!step) continue;
        let safe = true;
        if (step.patch) {
          edited.add(id);
          hierarchySaveRef.current.editNodes(mapId, (rows) => rows.map((node) => node.id === id ? { ...node, ...step.patch } : node));
          queue.enqueue(mapId, id, step.patch, { expectedRevision: step.expectedRevision });
          safe = await queue.flushNode(id) || await journaled(journalRef.current, queue.checkpoint);
        } else if (step.create) {
          const { parentId, label, description } = step.create;
          safe = Boolean(await addIdeaRef.current(parentId, label, false, { description }))
            || await journaled(structuralJournalRef.current, hierarchySaveRef.current.checkpoint);
        }
        if (accountEpochRef.current !== epoch) return;
        if (safe) removeNoteDraft(storage, accountId, draft);
        if (step.patch || step.create) recovered += 1;
      }
      if (recovered && isOpen()) showToast(recovered === 1 ? 'Recovered an unsaved note from this browser.'
        : `Recovered ${recovered} unsaved notes from this browser.`);
    };
    running.add(mapId);
    recover().finally(() => running.delete(mapId));
  }, [accountId, mapId, rootId, showToast, accountEpochRef, currentMapIdRef, hierarchySaveRef, nodeSaveQueueRef, journalRef, structuralJournalRef]);
}
