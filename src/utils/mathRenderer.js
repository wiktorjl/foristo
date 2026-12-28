import katex from 'katex';
import 'katex/dist/katex.min.css';

// Loaded with the first formula. KaTeX marks what it cannot read in place, and
// without trust it makes no links and loads nothing.
export const renderMath = (tex, display) => katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
