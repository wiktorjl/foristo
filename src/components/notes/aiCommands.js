import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { Annotation, Facet, MapMode, StateEffect, StateField, Transaction } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { findAICommand, planCommand } from '../../utils/noteAI.mjs';

// "@ai …" lines in the notes editor. A line that starts with @ai is an
// instruction: Enter at its end (or its Run button, or Mod-Enter) sends it with
// the note, and the reply replaces the line and edits the note in place as one
// undoable change, briefly highlighted. Commands run one at a time; the user
// can keep writing while they do. Nothing runs without the user asking.

// What runs a command: execute({ doc, lineFrom, lineTo, query, signal })
// resolves to { insert, edits, summary } (see noteAI.mjs). Null turns running off.
export const aiCommandRunner = Facet.define({ combine: (values) => values[0] ?? null });

// Marks transactions made by AI, so callers can tell them apart.
export const aiEdit = Annotation.define();

const addJob = StateEffect.define();
const updateJob = StateEffect.define();
const removeJob = StateEffect.define();

// Jobs keep the start of their line as the note changes around them; a job
// whose line is deleted disappears (and its request is cancelled).
const aiJobs = StateField.define({
  create: () => [],
  update(jobs, transaction) {
    let next = jobs;
    if (transaction.docChanged) {
      next = next.flatMap((job) => {
        const pos = transaction.changes.mapPos(job.pos, -1, MapMode.TrackDel);
        return pos === null ? [] : [{ ...job, pos: transaction.state.doc.lineAt(pos).from }];
      });
    }
    for (const effect of transaction.effects) {
      if (effect.is(addJob)) next = [...next.filter((job) => job.id !== effect.value.id), effect.value];
      else if (effect.is(updateJob)) next = next.map((job) => job.id === effect.value.id ? { ...job, ...effect.value } : job);
      else if (effect.is(removeJob)) next = next.filter((job) => job.id !== effect.value);
    }
    return next;
  }
});

// Text the AI just wrote, highlighted for a moment.
const flash = StateEffect.define();
const clearFlash = StateEffect.define();
const flashMark = Decoration.mark({ class: 'cm-ai-flash' });
const aiFlash = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(flash)) next = Decoration.set(effect.value.filter(([from, to]) => to > from).map(([from, to]) => flashMark.range(from, to)), true);
      else if (effect.is(clearFlash)) next = Decoration.none;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field)
});

let nextJobId = 1;

const CODE = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText']);

// The instruction on a line (see findAICommand), unless its "@ai" is code.
function commandOn(state, line) {
  const command = findAICommand(line.text);
  if (!command) return null;
  for (let node = syntaxTree(state).resolveInner(line.from + command.start, 1); node; node = node.parent) {
    if (CODE.has(node.name)) return null;
  }
  return command;
}

// The ranges of the new document a change set wrote.
function writtenRanges(changes) {
  const ranges = [];
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => ranges.push([fromB, toB]));
  return ranges;
}

// Applies AI edits to the editor as one undoable step and highlights them.
// Returns { changes } so the caller can undo it, or throws (see planEdits).
export function applyAIChanges(view, changes) {
  const set = view.state.changes(changes);
  view.dispatch({
    changes: set,
    effects: flash.of(writtenRanges(set)),
    // Its own undo step, not merged with typing just before or after.
    annotations: [aiEdit.of(true), Transaction.userEvent.of('input.ai'), isolateHistory.of('full')]
  });
  view.plugin(aiRunner)?.scheduleFlashClear();
  return set;
}

class Runner {
  constructor(view) {
    this.view = view;
    this.controllers = new Map();
    this.queue = [];
    this.busy = false;
    this.flashTimer = 0;
  }

  update(update) {
    // Cancel requests whose line was deleted.
    const live = new Set(update.state.field(aiJobs).map((job) => job.id));
    for (const [id, controller] of this.controllers) if (!live.has(id)) { controller.abort(); this.controllers.delete(id); }
    this.queue = this.queue.filter((id) => live.has(id));
  }

  destroy() {
    clearTimeout(this.flashTimer);
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.queue = [];
  }

  scheduleFlashClear() {
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.view.dispatch({ effects: clearFlash.of(null) }), 2200);
  }

  job(id) { return this.view.state.field(aiJobs).find((job) => job.id === id); }

  start(line) {
    if (!commandOn(this.view.state, line)) return false;
    const existing = this.view.state.field(aiJobs).find((job) => job.pos === line.from);
    if (existing && existing.status !== 'error') return true;
    const job = { id: existing?.id ?? nextJobId++, pos: line.from, status: 'queued', error: '' };
    this.view.dispatch({ effects: addJob.of(job) });
    this.queue.push(job.id);
    this.next();
    return true;
  }

  cancel(id) {
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    this.queue = this.queue.filter((item) => item !== id);
    if (this.job(id)) this.view.dispatch({ effects: removeJob.of(id) });
  }

  async next() {
    if (this.busy || !this.queue.length) return;
    const id = this.queue.shift();
    const job = this.job(id);
    const execute = this.view.state.facet(aiCommandRunner);
    if (!job) { this.next(); return; }
    if (!execute) {
      this.view.dispatch({ effects: updateJob.of({ id, status: 'error', error: 'AI is not available here.' }) });
      this.next();
      return;
    }
    this.busy = true;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    this.view.dispatch({ effects: updateJob.of({ id, status: 'running' }) });
    const { state } = this.view;
    const line = state.doc.lineAt(job.pos);
    const query = commandOn(state, line)?.query;
    if (query === undefined) {
      this.controllers.delete(id);
      this.busy = false;
      this.view.dispatch({ effects: removeJob.of(id) });
      this.next();
      return;
    }
    try {
      const reply = await execute({ doc: state.doc.toString(), lineFrom: line.from, lineTo: line.to, query, signal: controller.signal });
      if (controller.signal.aborted) return;
      this.finish(id, query, reply);
    } catch (error) {
      if (!controller.signal.aborted && this.job(id)) {
        this.view.dispatch({ effects: updateJob.of({ id, status: 'error', error: error.message || 'The AI request failed.' }) });
      }
    } finally {
      this.controllers.delete(id);
      this.busy = false;
      // A destroyed view has no queue left to run.
      this.next();
    }
  }

  // Applies a reply to the note as it is now, not as it was when sent.
  finish(id, query, reply) {
    const job = this.job(id);
    if (!job) return;
    const { state } = this.view;
    const line = state.doc.lineAt(job.pos);
    if (commandOn(state, line)?.query !== query) {
      this.view.dispatch({ effects: updateJob.of({ id, status: 'error', error: 'The instruction changed while AI was working. Run it again.' }) });
      return;
    }
    let changes;
    try {
      changes = planCommand(state.doc.toString(), line.from, line.to, reply);
    } catch (error) {
      this.view.dispatch({ effects: updateJob.of({ id, status: 'error', error: error.message }) });
      return;
    }
    this.view.dispatch({ effects: removeJob.of(id) });
    applyAIChanges(this.view, changes);
  }
}

const aiRunner = ViewPlugin.fromClass(Runner);

// Starts the command on the cursor's line. atEnd: only with the cursor at the
// end of the line (Enter), so Enter elsewhere still splits the line.
function runAtCursor(atEnd) {
  return (view) => {
    const { main } = view.state.selection;
    if (!main.empty || view.state.selection.ranges.length > 1) return false;
    const line = view.state.doc.lineAt(main.head);
    if (atEnd && main.head !== line.to) return false;
    return view.plugin(aiRunner)?.start(line) ?? false;
  };
}

export const aiCommandKeymap = [
  { key: 'Enter', run: runAtCursor(true) },
  { key: 'Mod-Enter', run: runAtCursor(false) }
];

class CommandWidget extends WidgetType {
  constructor(job) {
    super();
    this.status = job?.status ?? 'idle';
    this.error = job?.error ?? '';
    this.id = job?.id ?? 0;
  }

  eq(other) { return other.status === this.status && other.error === this.error && other.id === this.id; }

  toDOM(view) {
    const wrap = document.createElement('span');
    wrap.className = `cm-ai-action cm-ai-action-${this.status}`;
    wrap.contentEditable = 'false';
    const button = (label, text, className, onClick) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = className;
      element.setAttribute('aria-label', label);
      element.title = label;
      element.textContent = text;
      element.addEventListener('mousedown', (event) => event.preventDefault());
      element.addEventListener('click', (event) => { event.preventDefault(); onClick(); });
      return element;
    };
    const runner = () => view.plugin(aiRunner);
    const lineHere = () => view.state.doc.lineAt(view.posAtDOM(wrap));
    if (this.status === 'idle') {
      wrap.append(button('Run AI instruction (Enter at the end of the line; Shift+Enter starts a new line instead)', 'Run ↵', 'cm-ai-run', () => runner()?.start(lineHere())));
    } else if (this.status === 'error') {
      const message = document.createElement('span');
      message.className = 'cm-ai-error';
      message.setAttribute('role', 'alert');
      message.textContent = this.error;
      wrap.append(message, button('Run AI instruction again', 'Retry', 'cm-ai-run', () => runner()?.start(lineHere())),
        button('Dismiss', '×', 'cm-ai-dismiss', () => runner()?.cancel(this.id)));
    } else {
      const status = document.createElement('span');
      status.className = 'cm-ai-status';
      status.setAttribute('role', 'status');
      status.textContent = this.status === 'running' ? 'Working…' : 'Queued';
      wrap.append(status, button('Cancel AI instruction', '×', 'cm-ai-dismiss', () => runner()?.cancel(this.id)));
    }
    return wrap;
  }

  ignoreEvent() { return true; }
}

const markDecoration = Decoration.mark({ class: 'cm-ai-mark' });
const instructionDecoration = Decoration.mark({ class: 'cm-ai-instruction' });

// An instruction alone on its line tints the line; one after text tints
// only itself.
function buildDecorations(view) {
  const jobs = view.state.field(aiJobs);
  const head = view.hasFocus ? view.state.selection.main.head : -1;
  const decorations = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const command = commandOn(view.state, line);
      if (command) {
        const job = jobs.find((item) => item.pos === line.from);
        const status = job?.status ?? 'idle';
        const current = head >= line.from && head <= line.to ? ' cm-ai-current' : '';
        const kind = command.ownLine ? 'cm-ai-command' : 'cm-ai-inline';
        decorations.push(Decoration.line({ class: `cm-ai-line ${kind} cm-ai-${status}${current}` }).range(line.from));
        if (!command.ownLine) decorations.push(instructionDecoration.range(line.from + command.start, line.to));
        decorations.push(markDecoration.range(line.from + command.start, line.from + command.markEnd));
        decorations.push(Decoration.widget({ widget: new CommandWidget(job), side: 1 }).range(line.to));
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(decorations, true);
}

const commandDecorations = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = buildDecorations(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged
      || update.startState.field(aiJobs) !== update.state.field(aiJobs)) {
      this.decorations = buildDecorations(update.view);
    }
  }
}, { decorations: (plugin) => plugin.decorations });

export function aiCommands() {
  return [aiJobs, aiFlash, aiRunner, commandDecorations];
}
