import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { registerDialogFocus } from '../src/utils/dialogFocus.mjs';

// This fixture models DOM focus and event delivery. Assertions exercise the
// production focus lifecycle, not a copy of its event handlers.
function createDocument() {
  const listeners = new Map();
  const document = {
    activeElement: null,
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    dispatch(type, event) {
      for (const callback of [...(listeners.get(type) || [])]) callback(event);
    },
    listenerCount() { return [...listeners.values()].reduce((count, callbacks) => count + callbacks.size, 0); }
  };
  const createElement = (name, { disabled = false, visible = true } = {}) => ({
    name, disabled, isConnected: true,
    getClientRects: () => visible ? [{}] : [],
    focus() {
      if (this.disabled || !this.isConnected) return;
      document.activeElement = this;
      document.dispatch('focusin', { target: this });
    }
  });
  const createDialog = (name, buttons = [createElement(`${name} cancel`), createElement(`${name} confirm`)]) => {
    const node = createElement(name);
    node.querySelectorAll = () => buttons.filter((button) => !button.disabled);
    node.contains = (element) => element === node || buttons.includes(element);
    return { ref: { current: node }, buttons };
  };
  const pressKey = (key, shiftKey = false) => {
    const event = {
      key, shiftKey, defaultPrevented: false, propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; }
    };
    document.dispatch('keydown', event);
    return event;
  };
  return { document, createElement, createDialog, pressKey };
}

let fixture;
let cleanups;
const originalDocument = globalThis.document;

beforeEach(() => {
  fixture = createDocument();
  globalThis.document = fixture.document;
  cleanups = [];
});

afterEach(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
  assert.equal(fixture.document.listenerCount(), 0, 'dialog teardown removes every listener');
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

function openDialog(dialog, onClose, initialFocusRef, options) {
  const registration = registerDialogFocus(dialog.ref, onClose, initialFocusRef, options);
  // Cleanup is idempotent at the fixture boundary so tests can also close
  // dialogs explicitly while retaining guaranteed cleanup on failed assertions.
  let closed = false;
  const close = () => { if (!closed) { closed = true; registration.deactivate(); } };
  cleanups.push(close);
  close.setModal = registration.setModal;
  return close;
}

const settleFocus = () => new Promise((resolve) => setTimeout(resolve, 5));

test('focus enters the dialog and Tab wraps only at its boundaries', async () => {
  const dialog = fixture.createDialog('delete');
  openDialog(dialog, () => {});
  await settleFocus();
  assert.equal(fixture.document.activeElement, dialog.buttons[0]);
  assert.equal(fixture.pressKey('Tab').defaultPrevented, false, 'ordinary Tab stays native');
  assert.equal(fixture.pressKey('Tab', true).defaultPrevented, true);
  assert.equal(fixture.document.activeElement, dialog.buttons[1]);
  assert.equal(fixture.pressKey('Tab').defaultPrevented, true);
  assert.equal(fixture.document.activeElement, dialog.buttons[0]);
});

test('Enter on the Cancel control remains native and never closes or confirms the dialog', async () => {
  const dialog = fixture.createDialog('delete');
  let closeCalls = 0;
  openDialog(dialog, () => closeCalls++);
  await settleFocus();
  const event = fixture.pressKey('Enter');
  assert.equal(fixture.document.activeElement, dialog.buttons[0]);
  assert.equal(event.defaultPrevented, false);
  assert.equal(event.propagationStopped, false);
  assert.equal(closeCalls, 0);
});

test('nested Escape closes only the top dialog and restores focus inside its parent', async () => {
  const trigger = fixture.createElement('open details');
  trigger.focus();
  const parent = fixture.createDialog('details');
  let parentCloseCalls = 0;
  const closeParent = openDialog(parent, () => parentCloseCalls++);
  await settleFocus();
  parent.buttons[1].focus();
  const child = fixture.createDialog('delete confirmation');
  let childCloseCalls = 0;
  const closeChild = openDialog(child, () => childCloseCalls++);
  await settleFocus();
  trigger.focus();
  assert.equal(fixture.document.activeElement, child.buttons[0], 'background focus returns only to the top dialog');
  const event = fixture.pressKey('Escape');
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true);
  assert.equal(childCloseCalls, 1);
  assert.equal(parentCloseCalls, 0);
  closeChild();
  assert.equal(fixture.document.activeElement, parent.buttons[1]);
  fixture.pressKey('Escape');
  assert.equal(parentCloseCalls, 1, 'parent trap resumes after child closes');
  closeParent();
  assert.equal(fixture.document.activeElement, trigger, 'final close restores original trigger');
});

test('removing a lower dialog does not steal focus or disable the top trap', async () => {
  const parent = fixture.createDialog('parent');
  const closeParent = openDialog(parent, () => {});
  await settleFocus();
  const child = fixture.createDialog('child');
  let childCloseCalls = 0;
  openDialog(child, () => childCloseCalls++);
  await settleFocus();
  closeParent();
  assert.equal(fixture.document.activeElement, child.buttons[0]);
  fixture.pressKey('Escape');
  assert.equal(childCloseCalls, 1);
});

test('closing a child whose trigger disappeared falls back to a focusable parent control', async () => {
  const parent = fixture.createDialog('parent');
  openDialog(parent, () => {});
  await settleFocus();
  parent.buttons[1].focus();
  const child = fixture.createDialog('child');
  const closeChild = openDialog(child, () => {});
  await settleFocus();
  parent.buttons[1].isConnected = false;
  closeChild();
  assert.equal(fixture.document.activeElement, parent.buttons[0]);
});

test('disabled and hidden initial targets are skipped; an empty dialog remains keyboard-contained', async () => {
  const hidden = fixture.createElement('hidden', { visible: false });
  const disabled = fixture.createElement('disabled', { disabled: true });
  const usable = fixture.createElement('usable');
  const dialog = fixture.createDialog('options', [hidden, disabled, usable]);
  const closeDialog = openDialog(dialog, () => {}, { current: disabled });
  await settleFocus();
  assert.equal(fixture.document.activeElement, usable);
  closeDialog();
  const empty = fixture.createDialog('loading', []);
  openDialog(empty, () => {});
  await settleFocus();
  assert.equal(fixture.document.activeElement, empty.ref.current);
  assert.equal(fixture.pressKey('Tab').defaultPrevented, true);
  assert.equal(fixture.document.activeElement, empty.ref.current);
});

test('closing immediately cancels deferred focus and leaves no listeners', async () => {
  const trigger = fixture.createElement('trigger');
  trigger.focus();
  const dialog = fixture.createDialog('temporary');
  const close = openDialog(dialog, () => {});
  close();
  await settleFocus();
  assert.equal(fixture.document.activeElement, trigger);
  assert.equal(fixture.document.listenerCount(), 0);
});

test('a closing action keeps focus on its newly mounted editor', async () => {
  fixture.createElement('open details').focus();
  const dialog = fixture.createDialog('details');
  const close = openDialog(dialog, () => {});
  await settleFocus();
  // React removes the dialog ref and auto-focuses the replacement input during
  // its commit, before the dialog effect's cleanup runs.
  dialog.ref.current = null;
  const editor = fixture.createElement('new idea label');
  editor.focus();
  close();
  assert.equal(fixture.document.activeElement, editor);
  assert.equal(fixture.document.listenerCount(), 0);
});

test('a drawer becoming modal stays below its already-open confirmation', async () => {
  const parent = fixture.createDialog('details');
  let parentCloseCalls = 0;
  const closeParent = openDialog(parent, () => parentCloseCalls++, undefined, { modal: false });
  parent.buttons[1].focus();
  const child = fixture.createDialog('confirmation');
  let childCloseCalls = 0;
  const closeChild = openDialog(child, () => childCloseCalls++);
  await settleFocus();
  closeParent.setModal(true);
  await settleFocus();
  assert.equal(fixture.document.activeElement, child.buttons[0]);
  assert.equal(fixture.pressKey('Tab', true).defaultPrevented, true);
  assert.equal(fixture.document.activeElement, child.buttons[1]);
  fixture.pressKey('Escape');
  assert.equal(childCloseCalls, 1);
  assert.equal(parentCloseCalls, 0);
  closeChild();
  assert.equal(fixture.document.activeElement, parent.buttons[1]);
});

test('modality changes preserve editor focus until the surface actually closes', async () => {
  const trigger = fixture.createElement('open details');
  trigger.focus();
  const editor = fixture.createElement('notes');
  const dialog = fixture.createDialog('details', [editor]);
  const close = openDialog(dialog, () => {}, undefined, { modal: false });
  editor.focus();
  await settleFocus();
  close.setModal(true);
  assert.equal(fixture.document.activeElement, editor);
  close.setModal(false);
  assert.equal(fixture.document.activeElement, editor);
  close.setModal(true);
  assert.equal(fixture.document.activeElement, editor);
  close();
  assert.equal(fixture.document.activeElement, trigger);
});

test('becoming modal redirects background focus while a nonmodal drawer allows it', async () => {
  const background = fixture.createElement('canvas');
  background.focus();
  const dialog = fixture.createDialog('details');
  const close = openDialog(dialog, () => {}, undefined, { modal: false });
  await settleFocus();
  assert.equal(fixture.document.activeElement, background);
  close.setModal(true);
  assert.equal(fixture.document.activeElement, dialog.buttons[0]);
  close.setModal(false);
  background.focus();
  assert.equal(fixture.document.activeElement, background);
});
