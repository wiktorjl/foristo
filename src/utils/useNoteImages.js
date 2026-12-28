import { useCallback, useRef, useState } from 'react';
import { api } from './api';
import { formatTurboAssetUrl } from './assetUrls';
import { randomId } from './randomId.mjs';

// Images pasted, dropped or picked in the open note: uploads them as files of
// the project and puts Markdown turbo-asset:// links at the cursor, or at the
// end of the note when it is being read or was left meanwhile.
export default function useNoteImages({ mapId, noteId, nodes, reading, editorRef, onUpdateNode }) {
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const latest = useRef(null);
  latest.current = { noteId, nodes, reading, onUpdateNode };
  const insert = useCallback(async (files) => {
    const list = [...(files || [])].filter(Boolean);
    const targetId = latest.current.noteId;
    if (!list.length || !targetId) return;
    setError('');
    setUploading((count) => count + list.length);
    const snippets = [];
    const errors = [];
    for (const file of list) {
      try {
        const { asset } = await api.uploadAsset(mapId, file, { uploadId: randomId('upload') });
        const text = (asset.name || file.name || 'image').replace(/\.[^.]+$/, '').replace(/[[\]|\r\n]+/g, ' ').trim() || 'image';
        snippets.push(`![${text}](${formatTurboAssetUrl(asset.id)})`);
      } catch (err) {
        errors.push(err?.message || `Could not upload ${file.name || 'image'}.`);
      } finally {
        setUploading((count) => Math.max(0, count - 1));
      }
    }
    if (snippets.length) {
      const text = snippets.join('\n\n');
      const now = latest.current;
      if (now.noteId === targetId && !now.reading && editorRef.current) editorRef.current.insertText(text);
      else {
        const current = now.nodes.find((node) => node.id === targetId)?.description || '';
        now.onUpdateNode(targetId, { description: `${current}${!current ? '' : current.endsWith('\n') ? '\n' : '\n\n'}${text}` });
      }
    }
    if (errors.length) setError(errors[0]);
  }, [mapId, editorRef]);
  return { insert, uploading, error, dismiss: useCallback(() => setError(''), []) };
}
