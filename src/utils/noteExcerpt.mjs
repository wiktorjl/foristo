const PLAIN_LENGTH = 120;

// The start of a note as plain text or, when the match of query lies further
// in, the text around it.
export function noteExcerpt(value, query = '') {
  const at = query ? value.toLowerCase().indexOf(query) : -1;
  if (at > PLAIN_LENGTH - query.length) {
    const start = Math.max(0, at - 50);
    return `…${value.slice(start, start + PLAIN_LENGTH + 50).replace(/\s+/g, ' ').trim().slice(0, PLAIN_LENGTH)}`;
  }
  return value.slice(0, 2000)
    .replace(/^\s*(```|~~~)[^\n]*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)/gm, '')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`|\*([^*]+)\*/g, (_, code, emphasis) => code || emphasis)
    .replace(/\s+/g, ' ').trim().slice(0, PLAIN_LENGTH);
}
