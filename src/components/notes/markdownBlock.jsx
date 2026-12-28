import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { MarkdownRenderer, renderInlineMarkdown } from '../../utils/markdown.jsx';

// Draws React content into an element outside React's tree, for Live
// preview's widgets. Returns a function that removes it again.
function mount(element, content) {
  const root = createRoot(element);
  let mounted = true;
  // CodeMirror can draw widgets while React commits (the editor starts in an
  // effect), when React cannot render synchronously. A microtask still renders
  // before the browser paints and before CodeMirror measures the widget.
  queueMicrotask(() => {
    if (mounted) flushSync(() => root.render(content));
  });
  return () => {
    mounted = false;
    // Nor can a root unmount while React renders, as when the editor closes.
    queueMicrotask(() => root.unmount());
  };
}

// Live preview's rendered blocks (tables, callouts, properties) and embeds
// come from the Reading view's renderer, so both modes look the same.
export const mountMarkdown = (element, props) => mount(element, <MarkdownRenderer {...props} />);
export const mountInlineMarkdown = (element, text, links) => mount(element, <>{renderInlineMarkdown(text, 'live', { links })}</>);
