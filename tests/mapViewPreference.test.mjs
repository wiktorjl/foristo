import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cameraPreferenceKey,
  initialMapId,
  lastMapKey,
  readCameraPreference,
  readLastMapId,
  writeCameraPreference,
  writeLastMapId
} from '../src/utils/mapViewPreference.mjs';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
}

test('the last viewed project is restored only for the same account', () => {
  const storage = memoryStorage();
  writeLastMapId(storage, 'account-a', 'map-two');
  writeLastMapId(storage, 'account-b', 'map-b');
  assert.equal(storage.getItem(lastMapKey('account-a')), 'map-two');
  assert.equal(readLastMapId(storage, 'account-a'), 'map-two');
  assert.equal(readLastMapId(storage, 'account-c'), null);
  const maps = [{ id: 'map-one' }, { id: 'map-two' }];
  assert.equal(initialMapId(maps, 'account-a', storage), 'map-two');
  assert.equal(initialMapId(maps, 'account-c', storage), 'map-one', 'New accounts start at the first project');
  assert.equal(initialMapId([{ id: 'map-one' }], 'account-a', storage), 'map-one', 'Deleted projects fall back safely');
  assert.equal(initialMapId([], 'account-a', storage), null);
});

test('camera preferences round-trip per account and project and reject invalid values', () => {
  const storage = memoryStorage();
  writeCameraPreference(storage, 'account-a', 'map-one', { x: -120.5, y: 80, zoom: 1.4 });
  assert.deepEqual(readCameraPreference(storage, 'account-a', 'map-one'), { x: -120.5, y: 80, zoom: 1.4 });
  assert.equal(readCameraPreference(storage, 'account-b', 'map-one'), null);
  assert.equal(readCameraPreference(storage, 'account-a', 'map-two'), null);
  assert.ok(storage.getItem(cameraPreferenceKey('account-a', 'map-one')));

  storage.setItem(cameraPreferenceKey('account-a', 'map-one'), '{"x":0,"y":0,"zoom":0}');
  assert.equal(readCameraPreference(storage, 'account-a', 'map-one'), null, 'Non-positive zoom is invalid');
  storage.setItem(cameraPreferenceKey('account-a', 'map-one'), 'not-json');
  assert.equal(readCameraPreference(storage, 'account-a', 'map-one'), null);

  writeCameraPreference(storage, 'account-a', 'map-one', { x: 1, y: 2, zoom: Number.NaN });
  assert.equal(readCameraPreference(storage, 'account-a', 'map-one'), null, 'Invalid writes are ignored');
});
