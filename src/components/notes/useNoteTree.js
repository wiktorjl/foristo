import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readPreference, writePreference } from '../../utils/preferences.mjs';
import { buildNoteTree, isCurrentNoteTree, notePath } from '../../utils/noteTree.mjs';

// The project's ideas as the sidebar's folder tree, and which of its rows are
// open. An open folder shows the notes inside it, an open note its headings;
// showsHeadings also holds the folders showing their own headings. Open rows
// are remembered per account (ids are unique across projects), apart from the
// branches collapsed on the mind map. The root starts open, so for it the
// remembered id means closed.
export default function useNoteTree({ userId, nodes, edges, rootId }) {
  const expandedKey = `turbo_note_folders_open:${userId}`;
  const treeRef = useRef(null);
  if (!isCurrentNoteTree(treeRef.current, nodes, edges, rootId)) treeRef.current = buildNoteTree(nodes, edges, rootId);
  const tree = treeRef.current;

  const [toggled, setToggled] = useState(() => {
    try { return new Set(JSON.parse(readPreference(expandedKey, '[]'))); } catch { return new Set(); }
  });
  useEffect(() => { writePreference(expandedKey, JSON.stringify([...toggled])); }, [toggled, expandedKey]);
  const expanded = useMemo(() => {
    const open = new Set(toggled);
    if (toggled.has(rootId)) open.delete(rootId); else open.add(rootId);
    return open;
  }, [toggled, rootId]);
  const [folderHeadings, setFolderHeadings] = useState(() => new Set());

  const flip = (id) => (current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };
  const toggleExpanded = useCallback((id) => setToggled(flip(id)), []);
  const toggleHeadings = useCallback((id) => {
    if (treeRef.current.childrenById.has(id)) setFolderHeadings(flip(id));
    else setToggled(flip(id));
  }, []);

  // Opens the folders a note is in.
  const reveal = useCallback((id) => {
    const folders = notePath(treeRef.current, id).map((note) => note.id);
    setToggled((current) => {
      const next = new Set(current);
      for (const folder of folders) if (folder === rootId) next.delete(folder); else next.add(folder);
      return next.size === current.size && [...next].every((item) => current.has(item)) ? current : next;
    });
  }, [rootId]);

  return { tree, expanded, folderHeadings, toggleExpanded, toggleHeadings, reveal };
}
