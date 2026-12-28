import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { HighlightStyle, Language, LanguageSupport, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { parseCode } from '@lezer/markdown';
import { tags } from '@lezer/highlight';
import { FilePlus, FileText } from 'lucide-react';
import { livePreview, noteLinks, noteMapId } from './livePreview';
import { hashtagTag, highlightTag, noteSyntax } from '../../utils/noteMarkdown.mjs';
import { codeHighlighter, fenceParser } from '../../utils/codeHighlight';
import { isSafeHref } from '../../utils/safeUrl.mjs';
import { aiCommandKeymap, aiCommandRunner, aiCommands, applyAIChanges } from './aiCommands';
import { planChatEdits } from '../../utils/noteAI.mjs';
import { searchWikiNotes } from '../../utils/noteTree.mjs';
import { imageFiles } from '../NodeImages';
import './MarkdownEditor.css';

// GitHub-flavoured Markdown with the notes' additions, parsed as Reading parses
// it (see noteMarkdown.mjs): without lang-markdown's own ~sub~, ^sup^ and
// :emoji:, which Reading, Obsidian and VS Code do not know. The languages of
// code fences load as they are used. It keeps lang-markdown's language data, so
// its keymap still applies.
const notesMarkdown = new Language(markdownLanguage.data, markdownLanguage.parser.configure([
  { remove: ['Subscript', 'Superscript', 'Emoji'] }, ...noteSyntax, parseCode({ codeParser: fenceParser })
]), [], 'markdown');

// Styling shared by both editing modes. Source mode shows every character; live
// preview hides the marks on lines the cursor is not on (see livePreview).
const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, class: 'cm-md-link-text' },
  { tag: tags.url, class: 'cm-md-url' },
  { tag: tags.monospace, class: 'cm-md-code' },
  { tag: tags.processingInstruction, class: 'cm-md-mark' },
  { tag: tags.quote, class: 'cm-md-quote-text' },
  { tag: tags.contentSeparator, class: 'cm-md-mark' },
  { tag: tags.labelName, class: 'cm-md-mark' },
  { tag: tags.atom, class: 'cm-md-mark' },
  { tag: tags.escape, class: 'cm-md-mark' },
  { tag: tags.comment, class: 'cm-md-comment' },
  { tag: highlightTag, class: 'cm-md-highlight' },
  { tag: hashtagTag, class: 'cm-md-tag' }
]);

function createEditorTheme(bottomPadding) {
  return EditorView.theme({
    // The editor grows with its text so the surrounding pane scrolls it; in
    // notes the scrollbar sits at the window edge, and in idea details the
    // drawer body scrolls smoothly.
    '&': { color: 'var(--text-primary)', backgroundColor: 'transparent' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'var(--ui-line-height, 1.65)' },
    '.cm-content': { caretColor: 'var(--accent-primary)', padding: `0 0 ${bottomPadding}` },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent-primary)', borderLeftWidth: '2px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--note-selection) !important'
    },
    '.cm-placeholder': { color: 'var(--text-muted)' }
  });
}

// Wrap or unwrap the selection with a Markdown mark such as ** or *.
function toggleWrap(mark) {
  return (view) => {
    const { state } = view;
    view.dispatch(state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - mark.length, range.from);
      const after = state.sliceDoc(range.to, range.to + mark.length);
      if (before === mark && after === mark) {
        return {
          changes: [{ from: range.from - mark.length, to: range.from }, { from: range.to, to: range.to + mark.length }],
          range: EditorSelection.range(range.from - mark.length, range.to - mark.length)
        };
      }
      return {
        changes: [{ from: range.from, insert: mark }, { from: range.to, insert: mark }],
        range: EditorSelection.range(range.from + mark.length, range.to + mark.length)
      };
    }), { userEvent: 'input.format', scrollIntoView: true });
    return true;
  };
}

// Typing a mark or an opening bracket over selected text puts it around the
// text, as in Obsidian and VS Code; typing it again makes * into **.
const SURROUND = { '*': '*', _: '_', '~': '~', '=': '=', '`': '`', $: '$', '[': ']', '(': ')', '"': '"' };
const surroundSelection = EditorView.inputHandler.of((view, _from, _to, text) => {
  const close = Object.hasOwn(SURROUND, text) ? SURROUND[text] : null;
  const { state } = view;
  if (!close || state.selection.ranges.some((range) => range.empty)) return false;
  view.dispatch(state.changeByRange((range) => ({
    changes: [{ from: range.from, insert: text }, { from: range.to, insert: close }],
    range: EditorSelection.range(range.anchor + 1, range.head + 1)
  })), { userEvent: 'input.type', scrollIntoView: true });
  return true;
});

// Pasting a web address over selected text on a line makes the text a link.
function pasteLink(view, clipboard) {
  const address = clipboard?.getData('text/plain').trim() || '';
  const { from, to, empty } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  if (empty || !/^https?:\/\/[^\s<>]+$/i.test(address) || !isSafeHref(address) || /\n|^https?:/i.test(text)) return false;
  for (let node = syntaxTree(view.state).resolveInner(from, 1); node; node = node.parent) {
    if (/^(?:FencedCode|CodeBlock|InlineCode|Link|Image|WikiLink|MathBlock|InlineMath)$/.test(node.name)) return false;
  }
  const insert = `[${text}](${/[()]/.test(address) ? `<${address}>` : address})`;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.paste', scrollIntoView: true });
  return true;
}

function inIndentableBlock(state) {
  const { from, to } = state.selection.main;
  const startLine = state.doc.lineAt(from);
  const endLine = state.doc.lineAt(to);
  if (startLine.number !== endLine.number) return true;
  if (/^\s*(?:[-*+]|\d+[.)])(?:\s|$)/.test(startLine.text)) return true;
  for (let cur = syntaxTree(state).resolveInner(from, -1); cur; cur = cur.parent) {
    if (cur.name === 'FencedCode' || cur.name === 'CodeBlock' || cur.name === 'ListItem') return true;
  }
  return false;
}

const listIndentKeymap = [
  { key: 'Tab', run: (view) => (inIndentableBlock(view.state) ? indentMore(view) : false) },
  { key: 'Shift-Tab', run: (view) => (inIndentableBlock(view.state) ? indentLess(view) : false) }
];

const formattingKeymap = [
  { key: 'Mod-b', run: toggleWrap('**') },
  { key: 'Mod-i', run: toggleWrap('*') },
  { key: 'Mod-Shift-x', run: toggleWrap('~~') },
  { key: 'Mod-Shift-c', run: toggleWrap('`') }
];

// Marks text that changed outside the editor, which already has it.
const outsideChange = Annotation.define();

// The one replacement that turns one text into another.
function textChange(before, after) {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from += 1;
  let end = 0;
  while (end < shorter - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

const modeExtension = (mode) => mode === 'live'
  ? livePreview()
  : EditorView.editorAttributes.of({ class: 'cm-source-mode' });

function applyFocus(view, position) {
  view.focus();
  if (position === 'end') view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
  if (position === 'start') view.dispatch({ selection: { anchor: 0 } });
}

// Detects an open "[[query" immediately before a collapsed cursor outside code.
function detectWikiTrigger(state) {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const pos = sel.head;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx < 0) return null;
  const query = before.slice(openIdx + 2);
  if (query.includes(']]') || query.includes('[') || query.includes(']') || query.includes('|') || query.includes('#')) return null;
  const node = syntaxTree(state).resolveInner(pos, -1);
  for (let cur = node; cur; cur = cur.parent) {
    if (cur.name === 'InlineCode' || cur.name === 'FencedCode' || cur.name === 'CodeBlock') return null;
  }
  return { from: line.from + openIdx, to: pos, query };
}

// value is the note's text. The editor reports every change it makes through
// onChange; a value it did not report was changed elsewhere (on the map, by
// undo, or on another device) and is put in place around the cursor.
// links (see noteLinks) lets wikilinks open notes and tags search them; ai
// (see aiCommandRunner) runs "@ai" instruction lines.
const MarkdownEditor = forwardRef(function MarkdownEditor({
  value,
  mode,
  onChange,
  onBlur = null,
  onImageFiles = null,
  label,
  placeholder = '',
  links = null,
  ai = null,
  mapId = null,
  wikiNotes = null,
  excludeWikiId = null,
  maxLength = null,
  bottomPadding = '40vh',
  scrollTopOnFirstLine = true,
  testId = 'note-editor'
}, ref) {
  const hostRef = useRef(null);
  const menuRef = useRef(null);
  const viewRef = useRef(null);
  const modeRef = useRef(new Compartment());
  const linksRef = useRef(new Compartment());
  const mapIdRef = useRef(new Compartment());
  const aiRef = useRef(new Compartment());
  const chatRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const pendingFocusRef = useRef(null);
  const onImageFilesRef = useRef(onImageFiles);
  onImageFilesRef.current = onImageFiles;
  const wikiNotesRef = useRef(wikiNotes);
  wikiNotesRef.current = wikiNotes;

  const [wikiMenu, setWikiMenu] = useState(null);
  const [wikiIndex, setWikiIndex] = useState(0);
  const wikiMenuRef = useRef(null);
  wikiMenuRef.current = wikiMenu;
  const wikiIndexRef = useRef(0);
  wikiIndexRef.current = wikiIndex;

  const wikiOptions = useMemo(() => {
    if (!wikiMenu || !wikiNotes) return [];
    const matches = searchWikiNotes(wikiNotes, wikiMenu.query, excludeWikiId, 10);
    const trimmed = wikiMenu.query.trim();
    const lowered = trimmed.toLowerCase();
    const hasExact = trimmed && matches.some((item) => item.title.trim().toLowerCase() === lowered);
    if (trimmed && !hasExact) {
      return [...matches, { id: `__create__:${trimmed}`, title: trimmed, create: true }];
    }
    return matches;
  }, [wikiMenu, wikiNotes, excludeWikiId]);

  const wikiOptionsRef = useRef(wikiOptions);
  wikiOptionsRef.current = wikiOptions;

  const applyWikiOption = useCallback((option) => {
    const view = viewRef.current;
    const menu = wikiMenuRef.current;
    if (!view || !menu || !option) return false;
    const insertion = `[[${option.title}]]`;
    const afterClose = view.state.sliceDoc(menu.to, menu.to + 2) === ']]' ? menu.to + 2 : menu.to;
    view.dispatch({
      changes: { from: menu.from, to: afterClose, insert: insertion },
      selection: { anchor: menu.from + insertion.length },
      scrollIntoView: true,
      userEvent: 'input.complete'
    });
    setWikiMenu(null);
    setWikiIndex(0);
    view.focus();
    return true;
  }, []);
  const applyWikiOptionRef = useRef(applyWikiOption);
  applyWikiOptionRef.current = applyWikiOption;

  // Focus before moving the selection. Dispatching while another element has
  // focus makes CodeMirror queue a blur notice that lands after focus returns,
  // and live preview would then render the cursor's line as if unfocused.
  useImperativeHandle(ref, () => ({
    focus: (position) => {
      const view = viewRef.current;
      if (!view) {
        pendingFocusRef.current = position || 'keep';
        return;
      }
      applyFocus(view, position);
    },
    // Put the cursor at the end of a 0-based line and scroll it to the top.
    revealLine: (line) => {
      const view = viewRef.current;
      if (!view) return;
      const target = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(0, line) + 1));
      view.focus();
      view.dispatch({ selection: { anchor: target.to }, effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 24 }) });
    },
    // Put the cursor at the end of a 0-based line that is already in view.
    focusLine: (line) => {
      const view = viewRef.current;
      if (!view) return;
      const target = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(0, line) + 1));
      view.focus();
      view.dispatch({ selection: { anchor: target.to } });
    },
    // The 0-based line at a height on the screen, and the reverse: scroll a line
    // to the top without moving the cursor.
    lineAtHeight: (y) => {
      const view = viewRef.current;
      return view ? view.state.doc.lineAt(view.lineBlockAtHeight(Math.max(0, y - view.documentTop)).from).number - 1 : 0;
    },
    scrollToLine: (line, moveCursor = false) => {
      const view = viewRef.current;
      if (!view) return;
      const target = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(0, line) + 1));
      view.requestMeasure();
      view.dispatch({ ...(moveCursor ? { selection: { anchor: target.to } } : {}), effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 0 }) });
    },
    getSelection: () => {
      const view = viewRef.current;
      if (!view) return null;
      const main = view.state.selection.main;
      return { anchor: main.anchor, head: main.head, from: main.from, to: main.to };
    },
    setSelection: (anchor, head = anchor) => {
      const view = viewRef.current;
      if (!view) return;
      const len = view.state.doc.length;
      const clampedAnchor = Math.max(0, Math.min(len, anchor));
      const clampedHead = Math.max(0, Math.min(len, head));
      view.dispatch({ selection: { anchor: clampedAnchor, head: clampedHead } });
    },
    insertText: (text) => {
      const view = viewRef.current;
      if (!view) return false;
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        scrollIntoView: true,
        userEvent: 'input.paste'
      });
      view.focus();
      return true;
    },
    chatContext: () => {
      const state = viewRef.current.state;
      const { from, to } = state.selection.main;
      const context = { doc: state.doc.toString(), from, selection: state.sliceDoc(from, to),
        release: () => { if (chatRef.current === context) chatRef.current = null; } };
      chatRef.current = context;
      return context;
    },
    // Applies AI edits (see planChatEdits) as one undoable, highlighted change, or
    // throws. Returns undo(), which reverts them while nothing else changed.
    applyAIEdits: (edits, context) => {
      const view = viewRef.current;
      if (!view) throw new Error('The note is not open for editing.');
      const before = view.state.doc;
      const set = applyAIChanges(view, planChatEdits(before.toString(), edits, context));
      const after = view.state.doc;
      return {
        changed: !set.empty,
        canUndo: () => viewRef.current === view && view.state.doc.eq(after),
        undo: () => {
          if (viewRef.current !== view || !view.state.doc.eq(after)) return false;
          applyAIChanges(view, set.invert(before));
          return true;
        }
      };
    },
    view: () => viewRef.current
  }), []);

  // Another note remounts the editor (see key).
  useLayoutEffect(() => {
    const wikiKeymap = Prec.highest(keymap.of([
      {
        key: 'ArrowDown',
        run: () => {
          const opts = wikiOptionsRef.current;
          if (!wikiMenuRef.current || !opts.length) return false;
          setWikiIndex((current) => (current + 1) % opts.length);
          return true;
        }
      },
      {
        key: 'ArrowUp',
        run: () => {
          const opts = wikiOptionsRef.current;
          if (!wikiMenuRef.current || !opts.length) return false;
          setWikiIndex((current) => (current - 1 + opts.length) % opts.length);
          return true;
        }
      },
      {
        key: 'Enter',
        run: () => {
          const opts = wikiOptionsRef.current;
          if (!wikiMenuRef.current || !opts.length) return false;
          const idx = Math.min(wikiIndexRef.current, opts.length - 1);
          return applyWikiOptionRef.current(opts[idx]);
        }
      },
      {
        key: 'Tab',
        run: () => {
          const opts = wikiOptionsRef.current;
          if (!wikiMenuRef.current || !opts.length) return false;
          const idx = Math.min(wikiIndexRef.current, opts.length - 1);
          return applyWikiOptionRef.current(opts[idx]);
        }
      },
      {
        key: 'Escape',
        run: () => {
          if (!wikiMenuRef.current) return false;
          setWikiMenu(null);
          setWikiIndex(0);
          return true;
        }
      }
    ]));

    const lengthFilter = maxLength
      ? EditorState.changeFilter.of((tr) => tr.newDoc.length <= maxLength)
      : [];

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          wikiKeymap,
          keymap.of([
            ...aiCommandKeymap,
            ...formattingKeymap,
            ...markdownKeymap,
            ...defaultKeymap.filter((binding) => binding.key !== 'Ctrl-m'),
            ...historyKeymap,
            ...listIndentKeymap
          ]),
          new LanguageSupport(notesMarkdown),
          syntaxHighlighting(markdownHighlight),
          syntaxHighlighting(codeHighlighter),
          surroundSelection,
          EditorView.lineWrapping,
          placeholderText(placeholder),
          createEditorTheme(bottomPadding),
          lengthFilter,
          EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'true', autocapitalize: 'sentences' }),
          modeRef.current.of(modeExtension(mode)),
          linksRef.current.of(noteLinks.of(links)),
          mapIdRef.current.of(noteMapId.of(mapId)),
          aiCommands(),
          aiRef.current.of(aiCommandRunner.of(ai)),
          EditorView.domEventHandlers({
            paste(event, target) {
              const files = onImageFilesRef.current ? imageFiles(event.clipboardData) : [];
              if (!files.length) {
                if (!pasteLink(target, event.clipboardData)) return false;
                event.preventDefault();
                return true;
              }
              event.preventDefault();
              event.stopPropagation();
              onImageFilesRef.current(files);
              return true;
            },
            drop(event) {
              if (!onImageFilesRef.current) return false;
              const files = imageFiles(event.dataTransfer);
              if (!files.length) return false;
              event.preventDefault();
              event.stopPropagation();
              onImageFilesRef.current(files);
              return true;
            },
            blur(event) {
              if (menuRef.current?.contains(event.relatedTarget)) return false;
              setWikiMenu(null);
              onBlurRef.current?.();
              return false;
            }
          }),
          EditorView.updateListener.of((update) => {
            const isOutside = update.transactions.some((transaction) => transaction.annotation(outsideChange));
            if (update.docChanged) {
              const chat = chatRef.current;
              if (chat) chat.mapping = chat.mapping?.composeDesc(update.changes.desc) ?? update.changes.desc;
              if (!isOutside) onChangeRef.current?.(update.state.doc.toString());
            }
            if ((update.docChanged || update.selectionSet || update.focusChanged) && !isOutside) {
              if (wikiNotesRef.current && update.view.hasFocus) {
                const trigger = detectWikiTrigger(update.state);
                if (trigger) {
                  const coords = update.view.coordsAtPos(trigger.to);
                  setWikiMenu((prev) => {
                    if (!prev || prev.query !== trigger.query) setWikiIndex(0);
                    return coords ? { ...trigger, coords } : prev;
                  });
                } else if (wikiMenuRef.current) {
                  setWikiMenu(null);
                }
              } else if (wikiMenuRef.current) {
                setWikiMenu(null);
              }
            }
            // Whatever scrolls the editor also holds what sits above it (the
            // note title), so reaching the first line scrolls that into view
            // too. This runs after CodeMirror's own scroll in the same frame.
            if (scrollTopOnFirstLine && update.selectionSet && update.view.hasFocus && update.state.doc.lineAt(update.state.selection.main.head).number === 1) {
              requestAnimationFrame(() => {
                for (let node = update.view.dom.parentElement; node; node = node.parentElement) {
                  if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
                    node.scrollTop = 0;
                    break;
                  }
                }
              });
            }
          })
        ]
      })
    });
    viewRef.current = view;
    if (pendingFocusRef.current) {
      const position = pendingFocusRef.current;
      pendingFocusRef.current = null;
      applyFocus(view, position === 'keep' ? undefined : position);
    }
    return () => { view.destroy(); viewRef.current = null; };
    // Remounted by key for each note; later prop changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const before = view.state.doc.toString();
    const after = value.replace(/\r\n?/g, '\n');
    if (before === after) return;
    view.dispatch({ changes: textChange(before, after), annotations: [outsideChange.of(true), Transaction.addToHistory.of(false)] });
  }, [value]);

  // Before NotePane, which puts the text back in place, reads the layout.
  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: modeRef.current.reconfigure(modeExtension(mode)) });
  }, [mode]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.facet(noteLinks) !== links) view.dispatch({ effects: linksRef.current.reconfigure(noteLinks.of(links)) });
  }, [links]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.facet(noteMapId) !== mapId) view.dispatch({ effects: mapIdRef.current.reconfigure(noteMapId.of(mapId)) });
  }, [mapId]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.facet(aiCommandRunner) !== ai) view.dispatch({ effects: aiRef.current.reconfigure(aiCommandRunner.of(ai)) });
  }, [ai]);

  // Keep the active caret scrolled into view across viewport/keyboard resizes
  // and font loads, without interrupting an active IME composition.
  useEffect(() => {
    let frame = null;
    let composing = false;
    let deferredWhileComposing = false;
    const ensureCaretVisible = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const view = viewRef.current;
        if (!view || !view.hasFocus) return;
        if (composing || view.composing) {
          deferredWhileComposing = true;
          return;
        }
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) });
      });
    };
    const host = hostRef.current;
    const view = viewRef.current;
    const origRequestMeasure = view ? view.requestMeasure : null;
    if (view && origRequestMeasure) {
      view.requestMeasure = (request) => {
        // Defer layout-triggered CodeMirror re-measurements while an IME
        // composition is active so scroll-anchor adjustments cannot shift
        // or cancel the active composition.
        if (composing && !request) {
          deferredWhileComposing = true;
          return;
        }
        return origRequestMeasure.call(view, request);
      };
    }
    const findScrollParent = (node) => {
      for (let cur = node?.parentElement; cur; cur = cur.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(cur).overflowY)) return cur;
      }
      return null;
    };
    const onCompositionStart = () => {
      composing = true;
      cancelAnimationFrame(frame);
    };
    const onCompositionEnd = () => {
      composing = false;
      if (deferredWhileComposing) {
        deferredWhileComposing = false;
        if (view && origRequestMeasure) origRequestMeasure.call(view);
        ensureCaretVisible();
      }
    };
    // Observe the outer scroll container rather than the auto-growing editor
    // host so typing or tab switches do not trigger spurious caret scrolls.
    const scrollParent = findScrollParent(host);
    let lastSize = scrollParent
      ? { width: scrollParent.clientWidth, height: scrollParent.clientHeight }
      : { width: 0, height: 0 };
    const observer = scrollParent ? new ResizeObserver(() => {
      const width = scrollParent.clientWidth;
      const height = scrollParent.clientHeight;
      const wasHidden = lastSize.width === 0 || lastSize.height === 0;
      const isHidden = width === 0 || height === 0;
      const unchanged = width === lastSize.width && height === lastSize.height;
      lastSize = { width, height };
      if (wasHidden || isHidden || unchanged) return;
      ensureCaretVisible();
    }) : null;
    if (observer && scrollParent) observer.observe(scrollParent);
    host?.addEventListener('compositionstart', onCompositionStart, true);
    host?.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('resize', ensureCaretVisible);
    window.visualViewport?.addEventListener('resize', ensureCaretVisible);
    document.fonts?.addEventListener('loadingdone', ensureCaretVisible);
    return () => {
      if (view && origRequestMeasure) view.requestMeasure = origRequestMeasure;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      host?.removeEventListener('compositionstart', onCompositionStart, true);
      host?.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('resize', ensureCaretVisible);
      window.visualViewport?.removeEventListener('resize', ensureCaretVisible);
      document.fonts?.removeEventListener('loadingdone', ensureCaretVisible);
    };
  }, []);

  const popoverStyle = useMemo(() => {
    if (!wikiMenu?.coords) return null;
    const width = 290;
    const height = 256;
    const left = Math.max(12, Math.min(wikiMenu.coords.left, window.innerWidth - width - 12));
    const below = wikiMenu.coords.bottom + 6;
    const fitsBelow = below + height <= window.innerHeight - 12;
    const top = fitsBelow ? below : Math.max(12, wikiMenu.coords.top - height - 6);
    return { left: `${left}px`, top: `${top}px` };
  }, [wikiMenu]);

  const activeWikiIndex = Math.min(wikiIndex, Math.max(0, wikiOptions.length - 1));

  return <div className="notes-editor-wrap">
    <div ref={hostRef} className={`notes-editor notes-editor-${mode}`} data-testid={testId} />
    {wikiMenu && popoverStyle && <div ref={menuRef} className="wiki-autocomplete" role="listbox"
      aria-label="Link to a note or idea" style={popoverStyle} data-shortcut-scope="popover">
      {wikiOptions.length > 0 ? wikiOptions.map((option, idx) => (
        <button key={option.id} type="button" role="option"
          aria-selected={idx === activeWikiIndex}
          className="wiki-autocomplete-option"
          onMouseDown={(event) => {
            event.preventDefault();
            applyWikiOption(option);
          }}>
          {option.create ? <FilePlus size={14} aria-hidden="true" />
            : <FileText size={14} aria-hidden="true" />}
          <span className="wiki-autocomplete-label">
            {option.create ? `Create note “${option.title}”` : option.title}
          </span>
          <span className="wiki-autocomplete-kind">
            {option.create ? 'New note' : 'Note'}
          </span>
        </button>
      )) : <div className="wiki-autocomplete-empty">No matching notes or ideas</div>}
    </div>}
  </div>;
});

export default MarkdownEditor;
