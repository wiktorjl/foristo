import { OPML_MAX_DEPTH, OPML_MAX_IDEAS } from '../../../shared/opml.mjs';
import { xmlParser } from './xmlTree.mjs';

// The titles in an OPML file, to show before it is imported. The server reads
// the file itself and has the last word on whether it is valid, so a file that
// cannot be shown here is still sent.

const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;

export async function opmlOutline(file, fallbackTitle) {
  if (file.size > MAX_PREVIEW_BYTES) return null;
  const parser = xmlParser('OPML file');
  const ideas = [];
  const path = [];
  let title = '';
  let inTitle = false;
  let hasProject = false;
  let elements = 0;
  parser.on('opentag', ({ name, attributes }) => {
    if (++elements > OPML_MAX_DEPTH) throw new Error('Too deep to show.');
    if (name === 'title') inTitle = true;
    if (name.endsWith(':project')) hasProject = true;
    if (name !== 'outline') return;
    if (ideas.length >= OPML_MAX_IDEAS) throw new Error('Too many ideas to show.');
    ideas.push({ label: (attributes.text || attributes.title || '').replace(/\s+/g, ' ').trim() || 'Untitled idea', depth: path.length });
    path.push(name);
  });
  parser.on('text', (text) => { if (inTitle) title += text; });
  parser.on('closetag', ({ name }) => {
    elements--;
    if (name === 'title') inTitle = false;
    if (name === 'outline') path.pop();
  });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (let start = 0; start < file.size; start += 1024 * 1024) {
      parser.write(decoder.decode(await file.slice(start, start + 1024 * 1024).arrayBuffer(), { stream: start + 1024 * 1024 < file.size }));
    }
    parser.close();
  } catch { return null; }
  if (!ideas.length) return null;
  title = title.trim() || ideas[0].label || fallbackTitle;
  // As the server does: several outlines side by side get a main idea.
  if (!hasProject && ideas.filter((idea) => !idea.depth).length > 1) {
    for (const idea of ideas) idea.depth++;
    ideas.unshift({ label: title, depth: 0 });
  }
  return { title, ideas };
}
