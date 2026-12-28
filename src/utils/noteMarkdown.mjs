import { Tag, tags } from '@lezer/highlight';
import { GFM, parser as commonmark } from '@lezer/markdown';
import { LEADING_TAG } from './markdownSyntax.mjs';

// The Markdown notes are written in, beyond CommonMark and GitHub's tables,
// tasks, strikethrough and bare links: ==highlights==, [[wikilinks]] and
// ![[embeds]], #tags, %% comments %%, ^block-ids, $math$ and [^footnotes].
// The editor and the Reading renderer (markdown.jsx) parse with these same
// rules, so a mark means the same in every view. Callouts and front matter span
// blocks; livePreview.js and markdown.jsx find those with markdownSyntax.mjs.

export const highlightTag = Tag.define();
export const hashtagTag = Tag.define();

const punctuation = /[\p{P}\p{S}]/u;
const HighlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' };

// ==text==, delimited like ~~strikethrough~~.
const Highlight = {
  defineNodes: [
    { name: 'Highlight', style: { 'Highlight/...': highlightTag } },
    { name: 'HighlightMark', style: tags.processingInstruction }
  ],
  parseInline: [{
    name: 'Highlight',
    parse(cx, next, pos) {
      if (next !== 61 /* = */ || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
      const before = cx.slice(pos - 1, pos);
      const after = cx.slice(pos + 2, pos + 3);
      const spaceBefore = /\s|^$/.test(before);
      const spaceAfter = /\s|^$/.test(after);
      const punctuationBefore = punctuation.test(before);
      const punctuationAfter = punctuation.test(after);
      return cx.addDelimiter(HighlightDelimiter, pos, pos + 2,
        !spaceAfter && (!punctuationAfter || spaceBefore || punctuationBefore),
        !spaceBefore && (!punctuationBefore || spaceAfter || punctuationAfter));
    },
    after: 'Emphasis'
  }]
};

// [[Note#Heading|shown text]] and ![[file or note]] on one line. The text
// between the marks is read with parseWikiLink.
const WikiLink = {
  defineNodes: [
    { name: 'WikiLink', style: { 'WikiLink/...': tags.link } },
    { name: 'Embed', style: { 'Embed/...': tags.link } },
    { name: 'WikiLinkMark', style: tags.processingInstruction }
  ],
  parseInline: [{
    name: 'WikiLink',
    parse(cx, next, pos) {
      const open = next === 33 /* ! */ ? pos + 1 : pos;
      if (cx.char(open) !== 91 /* [ */ || cx.char(open + 1) !== 91) return -1;
      const inner = /^[^[\]\n]+\]\]/.exec(cx.slice(open + 2, cx.end));
      if (!inner || !inner[0].slice(0, -2).trim()) return -1;
      const close = open + inner[0].length;
      return cx.addElement(cx.elt(open > pos ? 'Embed' : 'WikiLink', pos, close + 2, [
        cx.elt('WikiLinkMark', pos, open + 2),
        cx.elt('WikiLinkMark', close, close + 2)
      ]));
    },
    before: 'Link'
  }]
};

// #tag after a space or at the start of a paragraph.
const Hashtag = {
  defineNodes: [{ name: 'Hashtag', style: hashtagTag }],
  parseInline: [{
    name: 'Hashtag',
    parse(cx, next, pos) {
      if (next !== 35 /* # */ || /\S/.test(cx.slice(pos - 1, pos))) return -1;
      const tag = LEADING_TAG.exec(cx.slice(pos, cx.end));
      return tag ? cx.addElement(cx.elt('Hashtag', pos, pos + tag[0].length)) : -1;
    }
  }]
};

// %% a comment %%, which reading hides; editing shows it muted. Named apart
// from CommonMark's Comment, which is an HTML comment.
const TextComment = {
  defineNodes: [{ name: 'TextComment', style: tags.comment }],
  parseInline: [{
    name: 'TextComment',
    parse(cx, next, pos) {
      if (next !== 37 /* % */ || cx.char(pos + 1) !== 37) return -1;
      const end = cx.slice(pos + 2, cx.end).indexOf('%%');
      return end < 0 ? -1 : cx.addElement(cx.elt('TextComment', pos, pos + end + 4));
    }
  }]
};

// ^block-id at the end of a line.
const BlockId = {
  defineNodes: [{ name: 'BlockId', style: tags.processingInstruction }],
  parseInline: [{
    name: 'BlockId',
    parse(cx, next, pos) {
      if (next !== 94 /* ^ */ || /\S/.test(cx.slice(pos - 1, pos))) return -1;
      const id = /^\^[A-Za-z0-9-]+(?=[ \t]*(?:\n|$))/.exec(cx.slice(pos, cx.end));
      return id ? cx.addElement(cx.elt('BlockId', pos, pos + id[0].length)) : -1;
    }
  }]
};

// $x^2$ and $$x^2$$ within a line. As in Obsidian and VS Code, the text touches
// its dollar signs and no digit follows them, so "$5 and $10" stays text.
const INLINE_MATH = /^(?:\$\$(?!\s)((?:\\[^]|[^\\$])+?)\$\$|\$(?![\s$])((?:\\[^]|[^\\$])*?(?:\\[^]|[^\\$\s]))\$(?![\d$]))/;
export function readInlineMath(source) {
  const match = INLINE_MATH.exec(source);
  return match && { length: match[0].length, tex: match[1] ?? match[2], display: match[1] !== undefined };
}

// The first line of a $$ block, which ends at the next line ending in $$.
export const MATH_BLOCK_OPEN = /^ {0,3}\$\$(?!.*\$\$.*\S)/;
export const closesMathBlock = (line) => /\$\$[ \t]*$/.test(line);

const MathSyntax = {
  defineNodes: [
    { name: 'MathBlock', block: true, style: tags.special(tags.monospace) },
    { name: 'InlineMath', style: tags.special(tags.monospace) }
  ],
  parseBlock: [{
    name: 'MathBlock',
    before: 'FencedCode',
    endLeaf: (_cx, line) => MATH_BLOCK_OPEN.test(line.text.slice(line.pos)),
    parse(cx, line) {
      const text = line.text.slice(line.pos);
      if (!MATH_BLOCK_OPEN.test(text)) return false;
      const from = cx.lineStart + line.pos;
      let to = cx.lineStart + line.text.length;
      let closed = closesMathBlock(text.trimStart().slice(2));
      const depth = cx.depth;
      while (!closed && cx.nextLine() && cx.depth >= depth) {
        to = cx.lineStart + line.text.length;
        closed = closesMathBlock(line.text);
      }
      if (closed) cx.nextLine();
      cx.addElement(cx.elt('MathBlock', from, to));
      return true;
    }
  }],
  parseInline: [{
    name: 'InlineMath',
    parse(cx, next, pos) {
      if (next !== 36 /* $ */) return -1;
      const math = readInlineMath(cx.slice(pos, cx.end));
      return math ? cx.addElement(cx.elt('InlineMath', pos, pos + math.length)) : -1;
    },
    after: 'Escape'
  }]
};

// [^id] and ^[an inline footnote], with "[^id]: text" where the note says so.
export const FOOTNOTE_DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*/;
const Footnotes = {
  defineNodes: [
    { name: 'FootnoteDefinition', block: true },
    { name: 'FootnoteReference', style: tags.link },
    { name: 'InlineFootnote', style: { 'InlineFootnote/...': tags.quote } },
    { name: 'FootnoteMark', style: tags.processingInstruction }
  ],
  parseBlock: [{
    name: 'FootnoteDefinition',
    before: 'LinkReference',
    endLeaf: (_cx, line) => FOOTNOTE_DEFINITION.test(line.text.slice(line.pos)),
    // The definition's first line; what follows it parses as ordinary text.
    parse(cx, line) {
      const mark = FOOTNOTE_DEFINITION.exec(line.text.slice(line.pos));
      if (!mark) return false;
      const from = cx.lineStart + line.pos;
      const text = from + mark[0].length;
      cx.addElement(cx.elt('FootnoteDefinition', from, cx.lineStart + line.text.length, [
        cx.elt('FootnoteMark', from, text),
        ...cx.parser.parseInline(line.text.slice(line.pos + mark[0].length), text)
      ]));
      cx.nextLine();
      return true;
    }
  }],
  parseInline: [{
    name: 'FootnoteReference',
    parse(cx, next, pos) {
      if (next === 91 /* [ */ && cx.char(pos + 1) === 94 /* ^ */) {
        const reference = /^\[\^[^\]\s]+\]/.exec(cx.slice(pos, cx.end));
        return reference ? cx.addElement(cx.elt('FootnoteReference', pos, pos + reference[0].length)) : -1;
      }
      if (next !== 94 || cx.char(pos + 1) !== 91) return -1;
      const note = /^\^\[[^\]\n]+\]/.exec(cx.slice(pos, cx.end));
      if (!note) return -1;
      const end = pos + note[0].length;
      return cx.addElement(cx.elt('InlineFootnote', pos, end, [
        cx.elt('FootnoteMark', pos, pos + 2),
        ...cx.parser.parseInline(cx.slice(pos + 2, end - 1), pos + 2),
        cx.elt('FootnoteMark', end - 1, end)
      ]));
    },
    before: 'Link'
  }]
};

export const noteSyntax = [Highlight, WikiLink, Hashtag, TextComment, BlockId, MathSyntax, Footnotes];

// What Reading parses inline text with.
export const noteParser = commonmark.configure([GFM, ...noteSyntax]);
