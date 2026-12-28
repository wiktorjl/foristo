import { useRef } from 'react';
import { findWikiLinks } from './noteTree.mjs';

// The links object of the open note (see livePreview's noteLinks). A new object
// redraws the whole note and closes the callouts opened in it, so it stays the
// same until a [[link]] in the note starts or stops finding its idea. open must
// keep its identity.
export default function useNoteLinks(content, resolveNote, open) {
  const current = useRef(null);
  if (current.current?.resolveNote !== resolveNote) {
    const previous = current.current;
    const same = previous && findWikiLinks(content).every(({ target }) =>
      !target || Boolean(previous.resolveNote(target)) === Boolean(resolveNote(target)));
    const next = same ? previous : { links: { resolve: (target) => Boolean(next.resolveNote(target)), open } };
    next.resolveNote = resolveNote;
    current.current = next;
  }
  return current.current.links;
}
