import { sliceText } from '../utils/sliceText.mjs';
import { foldText, noteText } from './workspaceModel.mjs';

// Finds ideas by the words in their names and notes. Words match anywhere, so
// "onboard" finds "onboarding", and languages written without spaces work too.
const MAX_TERMS = 24;
const MAX_COUNTED = 20;
const LABEL_WEIGHT = 4;
const PHRASE_BONUS = 3;

// The words of a query, without the punctuation around them. "C++" and "#tag"
// keep theirs, because it is part of what is being looked for.
export function searchTerms(query) {
  const words = foldText(query).split(/\s+/u).map((word) => word.replace(/^["'“”‘’«»„([{<.,;:!?]+|["'“”‘’«»)\]}>.,;:!?]+$/gu, ''));
  return [...new Set(words.filter(Boolean))].slice(0, MAX_TERMS);
}

function count(text, term) {
  let found = 0;
  for (let at = text.indexOf(term); at >= 0 && found < MAX_COUNTED; at = text.indexOf(term, at + term.length)) found++;
  return found;
}

// Ranks nodes by a query. Returns those that contain every word, or, when none
// does, those with any of the words. `match` says which it was.
export function searchNodes(nodes, query, { fields = ['label', 'note'], match: wanted } = {}) {
  const terms = searchTerms(query);
  if (!terms.length) return { match: 'none', results: [] };
  const phrase = foldText(query.trim());
  const inLabel = fields.includes('label');
  const inNote = fields.includes('note');
  const seenIn = terms.map(() => 0);
  let length = 0;
  const candidates = [];
  for (const node of nodes) {
    const label = inLabel ? foldText(node.label) : '';
    const note = inNote ? foldText(noteText(node)) : '';
    length += note.length;
    const counts = terms.map((term) => [count(label, term), count(note, term)]);
    let matched = 0;
    counts.forEach(([a, b], index) => { if (a || b) { matched++; seenIn[index]++; } });
    if (!matched) continue;
    const hasPhrase = terms.length > 1 && (label.includes(phrase) || note.includes(phrase));
    candidates.push({ node, label, noteLength: note.length, counts, matched, hasPhrase });
  }
  const all = candidates.filter((item) => item.matched === terms.length);
  const match = wanted === 'any' || !all.length ? 'any' : 'all';
  const average = Math.max(1, length / Math.max(1, nodes.length));
  // BM25: rare words count for more, repeats for less and less, and a long note
  // needs more matches than a short one.
  const weights = seenIn.map((seen) => Math.log(1 + (nodes.length - seen + 0.5) / (seen + 0.5)));
  const results = (match === 'all' ? all : candidates).map(({ node, label, noteLength, counts, hasPhrase }) => {
    let score = hasPhrase ? PHRASE_BONUS : 0;
    counts.forEach(([inName, inText], index) => {
      const uses = inName * LABEL_WEIGHT + inText / (0.25 + 0.75 * noteLength / average);
      score += weights[index] * (uses * 2.2) / (uses + 1.2);
    });
    if (label === phrase) score += PHRASE_BONUS;
    return { node, score };
  });
  return { match, results: results.sort((a, b) => b.score - a.score) };
}

// The part of a note around the first place it matches, or '' when only the
// idea's name does.
export function searchSnippet(node, query) {
  const text = noteText(node);
  const folded = foldText(text);
  const phrase = foldText(query.trim());
  let at = phrase ? folded.indexOf(phrase) : -1;
  if (at < 0) {
    // The longest word is usually the most telling one.
    for (const term of searchTerms(query).sort((a, b) => b.length - a.length)) {
      at = folded.indexOf(term);
      if (at >= 0) break;
    }
  }
  if (at < 0) return '';
  const start = Math.max(0, at - 80);
  const end = Math.min(text.length, at + 160);
  return `${start ? '…' : ''}${sliceText(text, start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}
