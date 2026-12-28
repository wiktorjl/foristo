// What the person should know about a finished import or export, such as files
// that are missing or text that was adjusted. A notice is a sentence with the
// affected items, of which a reply names as many as fit.
const { MAX_IDEA_LABEL_LENGTH, MAX_IDEA_DESCRIPTION_LENGTH } = require('../shared/ideaFields.mjs');
const { brand } = require('../shared/branding.mjs');

const HEADER_BYTES = 2000;

function quote(value, fallback = 'Untitled idea') {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim() || fallback;
  const characters = Array.from(text);
  return `“${characters.length > 60 ? `${characters.slice(0, 59).join('')}…` : text}”`;
}

const count = (number, one, many = `${one}s`) => `${number.toLocaleString('en-US')} ${number === 1 ? one : many}`;

function render(notices, limit = 20) {
  return notices.map(({ text, items = [], end = '' }) => {
    const named = items.slice(0, limit);
    const more = items.length - named.length;
    const list = named.length ? `: ${named.join(', ')}${more ? ` and ${more.toLocaleString('en-US')} more` : ''}` : '';
    return `${text}${list}.${end && ` ${end}`}`;
  });
}

// A download's notices travel in a header, which proxies limit to a few KiB.
// JSON escapes keep it ASCII.
function headerValue(notices) {
  for (let limit = 10; ; limit--) {
    const value = JSON.stringify(render(notices, limit)).replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
    if (value.length <= HEADER_BYTES || !limit) return value;
  }
}

// references: [{ name, idea }] for each place that uses a file the server no
// longer has.
function missingFromExport(references) {
  if (!references.length) return [];
  const one = references.length === 1;
  return [{ text: `${count(references.length, 'image or file', 'images or files')} could not be exported because ${one ? 'it is' : 'they are'} missing from ${brand.name}’s storage`,
    items: references.map(({ name, idea }) => `${quote(name, 'image')} in ${quote(idea)}`), end: 'Everything else is in the export.' }];
}

function missingFromImport(references) {
  if (!references.length) return [];
  const one = references.length === 1;
  return [{ text: `${count(references.length, 'image')} ${one ? 'is' : 'are'} not in this file, so the notes show a placeholder instead`,
    items: references.map(({ name, idea }) => `${quote(name, 'image')} in ${quote(idea)}`),
    end: `If the original project still shows them, export it again with an up-to-date ${brand.name}.` }];
}

function replacedCharacters(ideas) {
  if (!ideas.length) return [];
  return [{ text: `${count(ideas.length, 'idea contains', 'ideas contain')} invisible control characters that OPML cannot hold`,
    items: ideas.map((idea) => quote(idea.label)), end: `${brand.name} puts them back when it imports this file. Other apps show � in their place.` }];
}

// What an import had to change to fit an outline from another app.
function adjustedText({ longTitle, adjusted: { shortened, unnamed, continued, ignored } }) {
  const notices = [];
  if (longTitle) notices.push({ text: 'The project title was too long and was shortened', end: 'Its full text is at the top of the main idea’s notes.' });
  if (shortened.length) notices.push({ text: `${count(shortened.length, 'idea')} had more text than a title can hold (${MAX_IDEA_LABEL_LENGTH} characters), so the full text is at the top of the notes`,
    items: shortened.map((label) => quote(label)) });
  if (continued.length) notices.push({ text: `${count(continued.length, 'note')} longer than ${MAX_IDEA_DESCRIPTION_LENGTH.toLocaleString('en-US')} characters ${continued.length === 1 ? 'continues' : 'continue'} in a new idea below`,
    items: continued.map((label) => quote(label)) });
  if (unnamed.length) notices.push({ text: `${count(unnamed.length, 'idea')} had no text and ${unnamed.length === 1 ? 'is' : 'are'} named “Untitled idea”` });
  if (ignored.size) notices.push({ text: `${brand.name} has no place for these details from the other app and left them out`, items: [...ignored].map((name) => quote(name)) });
  return notices;
}

module.exports = { quote, count, render, headerValue, missingFromExport, missingFromImport, replacedCharacters, adjustedText };
