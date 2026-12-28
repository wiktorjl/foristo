import { LanguageDescription, ParseContext } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight';

// Colours for fenced code, by the language named after its fence. The editor
// and Reading share them. Each language's grammar loads when it is first used.

export const codeHighlighter = tagHighlighter([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword], class: 'md-code-keyword' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.attributeValue], class: 'md-code-string' },
  { tag: [tags.lineComment, tags.blockComment, tags.docComment], class: 'md-code-comment' },
  { tag: [tags.number, tags.bool, tags.null], class: 'md-code-number' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], class: 'md-code-function' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], class: 'md-code-type' },
  { tag: [tags.propertyName, tags.attributeName, tags.definition(tags.propertyName)], class: 'md-code-property' },
  { tag: tags.inserted, class: 'md-code-inserted' },
  { tag: tags.deleted, class: 'md-code-deleted' }
]);

export function findCodeLanguage(info) {
  const name = /^[^\s{,]+/.exec(String(info || '').trim())?.[0];
  return name ? LanguageDescription.matchLanguageName(languages, name, false) : null;
}

// The parser for a fence in the editor, which shows it plain until it loads.
export function fenceParser(info) {
  const language = findCodeLanguage(info);
  if (!language) return null;
  return language.support ? language.support.language.parser : ParseContext.getSkippingParser(language.load());
}

// Longer code is shown without colours rather than holding up the page.
const MAX_LENGTH = 100_000;

// The code as [text, className] pieces, or null when its language is unknown.
export async function highlightPieces(code, info) {
  const language = code.length <= MAX_LENGTH ? findCodeLanguage(info) : null;
  if (!language) return null;
  const { language: { parser } } = await language.load();
  const pieces = [];
  highlightCode(code, parser.parse(code), codeHighlighter,
    (text, className) => pieces.push([text, className]), () => pieces.push(['\n', '']));
  return pieces;
}
