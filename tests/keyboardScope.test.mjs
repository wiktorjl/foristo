import assert from 'node:assert/strict';
import test from 'node:test';
import { activeKeyboardScope, hasKeyboardScope, registerKeyboardScope } from '../src/utils/keyboardScope.mjs';

test('responsive modality preserves child priority and cleanup restores the parent scope', () => {
  const parent = { current: { id: 'details' } };
  const child = { current: { id: 'confirmation' } };
  const a = registerKeyboardScope('dialog', parent);
  const b = registerKeyboardScope('modal', child);
  try {
    assert.equal(activeKeyboardScope('modal'), child.current);
    a.setKind('modal');
    assert.equal(activeKeyboardScope('modal'), child.current);
    b.deactivate();
    assert.equal(activeKeyboardScope('modal'), parent.current);
    a.setKind('dialog');
    assert.equal(hasKeyboardScope('modal'), false);
    assert.equal(activeKeyboardScope('dialog'), parent.current);
  } finally { b.deactivate(); a.deactivate(); }
});

test('unmounted and closed popovers cannot keep workspace shortcuts blocked', () => {
  const element = { current: { id: 'settings' } };
  const scope = registerKeyboardScope('popover', element);
  try {
    assert.equal(activeKeyboardScope('popover'), element.current);
    element.current = null;
    assert.equal(hasKeyboardScope('popover'), false);
  } finally { scope.deactivate(); scope.deactivate(); }
  assert.equal(activeKeyboardScope(), null);
});
