import { useCallback, useRef, useState } from 'react';
import { copiedFormat, formatPatch } from './ideaAppearance.mjs';

const plural = (count) => count === 1 ? 'idea' : 'ideas';

// Formatting of any number of ideas. A change (see formatPatch) becomes one undo
// step and one version. While a color is being dragged it is only previewed on
// the map; commitPreview then makes it a change.
export default function useFormatting({ workspace, bulkActions, nodes, theme, showToast }) {
  const { selectedNodeId, selectedNodeIds } = workspace;
  const { updateIdeas } = bulkActions;
  const [copied, setCopied] = useState(null);
  const [preview, setPreview] = useState(null);
  const previewRef = useRef(null);
  const show = useCallback((next) => { previewRef.current = next; setPreview(next); }, []);

  const apply = useCallback((ids, change, message) => {
    updateIdeas(ids, (node) => formatPatch(node, change), message || (ids.length > 1 ? `Formatted ${ids.length} ideas` : ''));
  }, [updateIdeas]);
  const commitPreview = useCallback(() => {
    const pending = previewRef.current;
    if (!pending) return;
    show(null);
    apply([...pending.ids], pending.change);
  }, [apply, show]);
  const previewFormat = useCallback((ids, change) => show({ ids: new Set(ids), change }), [show]);
  const format = useCallback((ids, change, message) => { commitPreview(); apply(ids, change, message); }, [commitPreview, apply]);
  const withPreview = useCallback((list) => preview
    ? list.map((node) => preview.ids.has(node.id) ? { ...node, ...formatPatch(node, preview.change) } : node) : list, [preview]);

  const copyStyle = (id = selectedNodeId) => {
    const node = nodes.find((item) => item.id === id);
    if (!node) return;
    setCopied(copiedFormat(node));
    showToast(`Copied the style of “${node.label}”`);
  };
  const pasteStyle = (ids = selectedNodeIds) => {
    if (!copied) showToast('Copy the style of an idea first.');
    else if (ids.length) format(ids, copied, `Pasted the style to ${ids.length} ${plural(ids.length)}`);
  };

  return { tokens: theme.tokens, canPaste: Boolean(copied), format, previewFormat, commitPreview, withPreview, copyStyle, pasteStyle };
}
