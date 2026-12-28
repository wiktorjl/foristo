import assert from 'node:assert/strict';
import test from 'node:test';
import { browserStorage, readPreference, writePreference } from '../src/utils/preferences.mjs';

function withLocalStorage(get, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get });
  try { run(); } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
}

test('preferences are stored as text, and null removes one', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) };
  withLocalStorage(() => storage, () => {
    assert.equal(browserStorage(), storage);
    writePreference('turbo_minimap_visible', false);
    assert.equal(readPreference('turbo_minimap_visible'), 'false');
    writePreference('turbo_minimap_visible', null);
    assert.equal(readPreference('turbo_minimap_visible', 'shown'), 'shown');
    writePreference(null, 'no account yet');
    assert.equal(readPreference(null, 'default'), 'default');
    assert.equal(values.size, 0);
  });
});

test('blocked or failing storage leaves every preference at its default', () => {
  withLocalStorage(() => { throw new Error('Access is denied for this document.'); }, () => {
    assert.equal(browserStorage(), null);
    assert.equal(readPreference('turbo_minimap_visible', 'shown'), 'shown');
    assert.doesNotThrow(() => writePreference('turbo_minimap_visible', true));
  });
  const refusing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); } };
  withLocalStorage(() => refusing, () => {
    assert.equal(readPreference('turbo_minimap_visible', 'shown'), 'shown');
    assert.doesNotThrow(() => writePreference('turbo_minimap_visible', true));
    assert.doesNotThrow(() => writePreference('turbo_minimap_visible', null));
  });
});
