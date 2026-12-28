// What an import from another app leaves out or changes, counted by kind with
// the ideas concerned, so the preview can say it before anything is imported.

import { brand } from '../../../shared/branding.mjs';

const EXAMPLES = 8;
const number = (count) => count.toLocaleString('en-US');
const many = (one, more = `${one}s`) => (count) => `${number(count)} ${count === 1 ? one : more}`;
const ideas = many('idea');
const files = many('file or image', 'files and images');
const are = (count) => (count === 1 ? 'is' : 'are');
const they = (count) => (count === 1 ? 'it' : 'they');

// omitted: content or formatting that will be missing. changed: kept, but in
// another form or place.
const KINDS = {
  'encrypted': ['omitted', (n) => `${many('password-protected branch', 'password-protected branches')(n)} cannot be read, so only the title is imported`],
  'file-missing': ['omitted', (n) => `${files(n)} ${are(n)} not inside this file`],
  'file-large': ['omitted', (n) => `${files(n)} ${are(n)} larger than this server accepts`],
  'file-type': ['omitted', (n) => `${files(n)} ${are(n)} of a type this server does not accept`],
  'file-empty': ['omitted', (n) => `${files(n)} ${are(n)} empty`],
  'file-many': ['omitted', (n) => `${files(n)} ${are(n)} beyond the number a project or an idea can hold`],
  'file-storage': ['omitted', (n) => `${files(n)} ${n === 1 ? 'does' : 'do'} not fit in the storage left in your account`],
  'file-unused': ['omitted', (n) => `${files(n)} that no note uses`],
  'marker': ['omitted', (n) => `${many('icon or marker', 'icons and markers')(n)} ${n === 1 ? 'has' : 'have'} no equal in ${brand.name}`],
  'link-target': ['omitted', (n) => `${many('connection')(n)} ${n === 1 ? 'leads' : 'lead'} to something that is not part of this import`],
  'link-self': ['omitted', (n) => `${many('connection')(n)} from an idea to itself`],
  'connection-style': ['omitted', (n) => `Colors, arrows and line styles of ${many('connection')(n)}`],
  'title-style': ['omitted', (n) => `Fonts, sizes and text styles in the titles of ${ideas(n)}`],
  'note-style': ['omitted', (n) => `Text colors, fonts and underlining in the notes of ${ideas(n)}`],
  'map-style': ['omitted', (n) => `${many('map structure')(n)} that ${brand.name} does not draw, so ideas are arranged as a mind map`],
  'content': ['omitted', (n) => `${many('kind')(n)} of details from the other app that ${brand.name} has no place for`],
  'group': ['omitted', (n) => `${many('boundary or summary', 'boundaries and summaries')(n)} with too many ideas for ${brand.name}, or none`],
  'shape': ['changed', (n) => `${ideas(n)} ${n === 1 ? 'has a shape' : 'have shapes'} that ${brand.name} does not draw, and ${n === 1 ? 'gets' : 'get'} the closest one`],
  'text-color': ['changed', (n) => `${ideas(n)} with black or white text and no background ${n === 1 ? 'follows' : 'follow'} your theme instead, so ${they(n)} ${n === 1 ? 'stays' : 'stay'} readable`],
  'floating': ['changed', (n) => `${many('floating idea')(n)} will be attached to the main idea`],
  'callout': ['changed', (n) => `${many('callout')(n)} will become ${n === 1 ? 'an idea' : 'ideas'} below the one ${they(n)} ${n === 1 ? 'belongs' : 'belong'} to`],
  'summary': ['changed', (n) => `${many('summary with content of its own', 'summaries with content of their own')(n)} will also become ${n === 1 ? 'an idea' : 'ideas'}`],
  'group-connection': ['changed', (n) => `${many('connection')(n)} to a boundary or summary will lead to its first idea`],
  'clone': ['changed', (n) => `${many('mirrored idea')(n)} will become ${n === 1 ? 'a separate copy' : 'separate copies'} linked to the original`],
  'details': ['changed', (n) => `Labels, progress, dates, attributes and other details of ${ideas(n)} will be listed in ${n === 1 ? 'its' : 'their'} notes`],
  'comments': ['changed', (n) => `Comments on ${ideas(n)} will be added to ${n === 1 ? 'its' : 'their'} notes`],
  'formula': ['changed', (n) => `${many('formula or equation', 'formulas and equations')(n)} will be kept as plain text`],
  'file-link': ['changed', (n) => `${many('link')(n)} to files on the original computer or in other apps will be kept as text in the notes`],
  'picture-link': ['changed', (n) => `${many('image')(n)} stored outside this file will be kept as ${n === 1 ? 'an address' : 'addresses'} only`],
  'link-label': ['changed', (n) => `${many('connection label')(n)} longer than ${brand.name} allows ${are(n)} shortened, with the full text in the notes`],
  'group-label': ['changed', (n) => `${many('boundary or summary label', 'boundary and summary labels')(n)} longer than ${brand.name} allows ${are(n)} shortened, with the full text in the notes`],
  'unnamed': ['changed', (n) => `${ideas(n)} had no text and will be named “Untitled idea” or “Image”`],
  'shortened': ['changed', (n) => `${ideas(n)} had more text than a title can hold, so the full text opens the notes`],
  'continued': ['changed', (n) => `${many('note')(n)} beyond the length limit will continue in a new idea below`],
  'characters': ['changed', () => `This file is not in UTF-8. ${brand.name} read it as Windows text, so check letters with accents`],
  'same-name': ['changed', (n) => `${many('note name')(n)} ${n === 1 ? 'is' : 'are'} used more than once, so links to ${n === 1 ? 'it' : 'them'} lead to the first note`],
  'footnotes': ['changed', (n) => `${many('footnote')(n)} will be kept as plain text in the notes`]
};

export const quote = (value) => {
  const characters = Array.from(String(value ?? '').replace(/\s+/g, ' ').trim());
  return `“${characters.length > 60 ? `${characters.slice(0, 59).join('')}…` : characters.join('') || 'Untitled idea'}”`;
};

export function createReport() {
  const found = new Map();
  return {
    // idea: the title of the idea concerned; name: what it is about, such as a file.
    add(kind, idea, name) {
      const entry = found.get(kind) ?? { count: 0, items: [], names: null };
      found.set(kind, entry);
      // Details are counted by their name, however many ideas have them.
      if (kind === 'content') {
        entry.names ??= new Set();
        if (entry.names.has(name)) return;
        entry.names.add(name);
      }
      entry.count++;
      if (entry.items.length < EXAMPLES && (idea !== undefined || name !== undefined)) {
        const item = kind === 'content' || idea === undefined ? quote(name) : name === undefined ? quote(idea) : `${quote(name)} in ${quote(idea)}`;
        if (!entry.items.includes(item)) entry.items.push(item);
      }
    },
    /** @returns {{kind: string, type: 'omitted' | 'changed', count: number, text: string, items: string[]}[]} */
    notices: () => Object.entries(KINDS).filter(([kind]) => found.has(kind)).map(([kind, [type, text]]) => {
      const { count, items } = found.get(kind);
      return { kind, type, count, text: text(count), items };
    })
  };
}
