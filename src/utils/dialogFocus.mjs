import { registerKeyboardScope } from './keyboardScope.mjs';
import { isComposing } from './composition.mjs';

// Nested confirmations suspend the parent dialog's trap until they close.
const dialogStack = [];
const topDialog = () => dialogStack.findLast((entry) => entry.modal);

// The lifecycle is separate from React so keyboard behavior can be verified
// without a browser or rendering library.
export function registerDialogFocus(dialogRef, onClose, initialFocusRef, { modal = true } = {}) {
  const previousFocus = document.activeElement;
  const getFocusable = () => [...(dialogRef.current?.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary, [contenteditable="true"]:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'
  ) || [])].filter((element) => element.getClientRects().length > 0);
  const focusFirst = () => {
    const preferred = initialFocusRef?.current;
    const target = preferred && !preferred.disabled && preferred.getClientRects().length > 0
      ? preferred : getFocusable()[0] || dialogRef.current;
    target?.focus();
  };
  // Reserve the surface's order for its entire lifetime, including while it is
  // a nonmodal drawer. Becoming modal must not move it above an existing child.
  const entry = { dialogRef, focusFirst, modal };
  dialogStack.push(entry);
  const scope = registerKeyboardScope(modal ? 'modal' : 'dialog', dialogRef);
  const isTopDialog = () => topDialog() === entry;
  const focusIfNeeded = () => {
    if (isTopDialog() && !dialogRef.current?.contains(document.activeElement)) focusFirst();
  };
  const timer = setTimeout(focusIfNeeded, 0);
  const handleKeyDown = (event) => {
    if (!isTopDialog() || isComposing(event)) return;
    if (event.key === 'Escape') {
      // Inline editors cancel their draft before Escape dismisses a surface.
      if (event.target?.closest?.('[data-escape-scope]')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose?.();
    } else if (event.key === 'Tab') {
      const focusable = getFocusable();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first) {
        event.preventDefault();
        dialogRef.current?.focus();
      } else if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
  };
  const handleFocus = (event) => {
    if (!isTopDialog()) return;
    if (dialogRef.current && !dialogRef.current.contains(event.target)) focusFirst();
  };
  document.addEventListener('keydown', handleKeyDown, true);
  document.addEventListener('focusin', handleFocus);
  return {
    setModal(nextModal) {
      if (entry.modal === nextModal) return;
      entry.modal = nextModal;
      scope.setKind(nextModal ? 'modal' : 'dialog');
      // Preserve an editor and its caret when a responsive surface becomes
      // modal. Focus outside it is redirected only if no child owns focus.
      if (nextModal) focusIfNeeded();
    },
    deactivate() {
      scope.deactivate();
      clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', handleFocus);
      const shouldRestoreFocus = isTopDialog() || !topDialog();
      const index = dialogStack.indexOf(entry);
      if (index !== -1) dialogStack.splice(index, 1);
      if (shouldRestoreFocus) {
        const parentDialog = topDialog();
        // A closing action may mount and focus an editor before effect cleanup.
        // Keep that deliberate focus instead of blurring (and committing) it.
        const active = document.activeElement;
        if (active?.isConnected && active !== document.body && !dialogRef.current?.contains(active)
            && (!parentDialog || parentDialog.dialogRef.current?.contains(active))) return;
        if (previousFocus?.isConnected && (!parentDialog || parentDialog.dialogRef.current?.contains(previousFocus))) {
          previousFocus.focus();
        } else {
          parentDialog?.focusFirst();
        }
      }
    }
  };
}
