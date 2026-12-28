// How well an idea's name answers a search, best first: the name itself, a name
// that starts with the text, a name that holds it, and only then a note that
// mentions it. query is lowercase.
export const IN_NOTE_ONLY = 3;

export function nameRank(label, query) {
  const name = label.trim().toLowerCase();
  if (name === query) return 0;
  const at = name.indexOf(query);
  return at === 0 ? 1 : at > 0 ? 2 : IN_NOTE_ONLY;
}
