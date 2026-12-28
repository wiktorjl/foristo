import assert from 'node:assert/strict';
import test from 'node:test';
import { clientId, randomId } from '../src/utils/randomId.mjs';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('client ids work without secure-context randomUUID', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  let round = 0;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues(array) {
        for (let index = 0; index < array.length; index++) array[index] = (index * 17 + ++round) & 0xff;
        return array;
      }
    }
  });
  try {
    assert.match(randomId(), UUID_V4);
    assert.notEqual(randomId(), randomId());
  } finally {
    Object.defineProperty(globalThis, 'crypto', original);
  }
});

test('a record id is its prefix and random hex', () => {
  assert.match(clientId('node'), /^node_[0-9a-f]{32}$/);
  assert.notEqual(clientId('node'), clientId('node'));
});