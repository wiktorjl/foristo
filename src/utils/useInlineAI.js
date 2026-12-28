import { useCallback, useRef, useState } from 'react';
import { api } from './api';
import { inlineCommandRequest, readAIResponse, readsWholeNote } from './noteAI.mjs';

// Runs an "@ai" line of the open note (see aiCommands). notice is about the
// last one: { noteId, text, setup }.
export default function useInlineAI({ noteId, title, level }) {
  const [notice, setNotice] = useState(null);
  const latest = useRef(null);
  latest.current = { noteId, title, level };
  const run = useCallback(async ({ doc, lineFrom, lineTo, signal }) => {
    const note = latest.current;
    setNotice(null);
    const request = inlineCommandRequest({ doc, lineFrom, lineTo, title: note.title ?? '', level: note.level });
    try {
      const reply = readAIResponse(await api.requestAI(request, { signal }));
      if (!readsWholeNote(request, doc)) setNotice({ noteId: note.noteId, text: 'This note is long. AI read only the part around your instruction.' });
      return reply;
    } catch (error) {
      if (error.code === 'AI_SETUP') setNotice({ noteId: note.noteId, text: 'Choose a model and add its key before asking AI.', setup: true });
      throw error;
    }
  }, []);
  return { run, notice, dismiss: useCallback(() => setNotice(null), []) };
}
