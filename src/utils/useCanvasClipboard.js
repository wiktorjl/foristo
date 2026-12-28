import { useEffect, useRef } from 'react';
import { imageFiles } from '../components/NodeImages';
import { hasKeyboardScope } from './keyboardScope.mjs';

const isEditable = (element) => Boolean(element?.closest?.('input, textarea, select, [contenteditable="true"]'));

// Copy, cut and paste on the map, from the keyboard or the browser's own menu.
// The listeners are on the document because Firefox sends these events to the
// body when no text is selected. Text fields, dialogs and selected text keep
// their native behavior. onCopy and onCut return whether they used the event.
export default function useCanvasClipboard(containerRef, { onCopy, onCut, onPaste, onFiles }) {
  const handlersRef = useRef(null);
  handlersRef.current = { onCopy, onCut, onPaste, onFiles };
  useEffect(() => {
    // Opening a project leaves the focus in the top bar, and pasting there is
    // what people do next.
    const onMap = (event) => {
      const container = containerRef.current;
      return Boolean(container) && !event.defaultPrevented && [event.target, document.activeElement]
        .some((element) => container.contains(element) || element?.closest?.('.turbo-header'));
    };
    const forIdeas = (event) => onMap(event) && !isEditable(event.target) && !isEditable(document.activeElement)
      && !hasKeyboardScope('modal') && !hasKeyboardScope('popover');
    const take = (name) => (event) => {
      if (!forIdeas(event)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && containerRef.current.contains(selection.anchorNode) && selection.toString().trim()) return;
      if (handlersRef.current[name](event.clipboardData)) event.preventDefault();
    };
    const paste = (event) => {
      if (!onMap(event)) return;
      const data = event.clipboardData;
      const text = data.getData('text/plain');
      const files = imageFiles(data);
      // Word processors add a picture of the text they copy.
      if (files.length && !([...data.types].includes('text/rtf') && text.trim())) {
        if (handlersRef.current.onFiles(files)) event.preventDefault();
      } else if (forIdeas(event)) {
        event.preventDefault();
        containerRef.current.focus({ preventScroll: true });
        handlersRef.current.onPaste({ text, html: data.getData('text/html') });
      }
    };
    const listeners = { copy: take('onCopy'), cut: take('onCut'), paste };
    for (const [name, listener] of Object.entries(listeners)) document.addEventListener(name, listener);
    return () => { for (const [name, listener] of Object.entries(listeners)) document.removeEventListener(name, listener); };
  }, [containerRef]);
}
