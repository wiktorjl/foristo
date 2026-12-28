import { OPML_NAMESPACE, xml, xmlJson } from '../../../shared/opml.mjs';

// A project (see topics.mjs) as the OPML file the app itself exports, so that it
// goes through the same import, with its limits, checks and safe retries.

// A multiple of 3 bytes, so that only the last piece of a file has padding.
const PIECE_BYTES = 3 * 256 * 1024;
const ideaId = (index) => `idea-${index}`;

function base64(bytes) {
  let binary = '';
  // Spreading more at once can exceed the number of arguments a call may have.
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** The document as a Blob. It is built in pieces, which the browser may keep on disk. */
export async function opmlDocument(project, positions) {
  const parts = [];
  let text = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0" xmlns:turbo="${OPML_NAMESPACE}">\n<head>\n<title>${xml(project.title)}</title>\n`;
  const write = (value) => {
    text += value;
    if (text.length > 1024 * 1024) { parts.push(new Blob([text])); text = ''; }
  };
  const metadata = { title: project.title, root_node_id: ideaId(0), last_edited_node_id: ideaId(0),
    cross_links: project.links.map((link) => ({ source_node_id: ideaId(link.source), target_node_id: ideaId(link.target), label: link.label })) };
  write(`<turbo:project version="1">${xmlJson(metadata)}</turbo:project>\n<turbo:assets>\n`);
  for (const file of project.files) {
    write(`<turbo:asset id="${file.id}" name="${xml(file.name)}" encoding="base64">`);
    for (let start = 0; start < file.content.size; start += PIECE_BYTES) {
      write(base64(new Uint8Array(await file.content.slice(start, start + PIECE_BYTES).arrayBuffer())));
    }
    write('</turbo:asset>\n');
  }
  write('</turbo:assets>\n</head>\n<body>\n');
  let open = 0;
  project.ideas.forEach((idea, index) => {
    for (; open > idea.depth; open--) write('</outline>\n');
    const { groups = [], ...data } = idea.data;
    const stored = { ...data, ...positions[index], groups: groups.map((group) => ({ ...group, node_ids: group.node_ids.map(ideaId) })) };
    write(`<outline text="${xml(idea.label)}" _note="${xml(idea.description)}" turbo:id="${ideaId(index)}" turbo:data="${xmlJson(stored)}">\n`);
    open++;
  });
  for (; open > 0; open--) write('</outline>\n');
  write('</body>\n</opml>\n');
  return new Blob([...parts, text], { type: 'text/x-opml' });
}
