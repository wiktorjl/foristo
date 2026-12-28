import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceCommands } from '../src/utils/workspaceCommands.mjs';

function event(key, overrides = {}) {
  return {
    key,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() {},
    ...overrides
  };
}

test('only documented canvas keys run the maximize command', () => {
  const calls = [];
  const commands = createWorkspaceCommands({
    maximize: () => calls.push('maximize'),
    hasDetails: () => false
  });
  assert.equal(commands.dispatch('canvas', event('z')), false);
  assert.deepEqual(calls, []);
  assert.equal(commands.dispatch('canvas', event('m')), true);
  assert.deepEqual(calls, ['maximize']);
});