import { browserStorage } from './preferences.mjs';

// Project and camera choices are per-account preferences. They only restore
// the viewport and never change graph content or selection.

export const lastMapKey = (accountId) =>
  accountId ? `turbo_last_map:${accountId}` : null;

export function readLastMapId(storage, accountId) {
  const key = lastMapKey(accountId);
  if (!key) return null;
  try {
    const value = storage.getItem(key);
    return typeof value === 'string' && value ? value : null;
  } catch { return null; }
}

export function writeLastMapId(storage, accountId, mapId) {
  const key = lastMapKey(accountId);
  if (!key || typeof mapId !== 'string' || !mapId) return;
  try { storage.setItem(key, mapId); } catch { /* View preferences are optional. */ }
}

export const cameraPreferenceKey = (accountId, mapId) =>
  accountId && mapId ? `turbo_camera:${JSON.stringify([accountId, mapId])}` : null;

export function readCameraPreference(storage, accountId, mapId) {
  const key = cameraPreferenceKey(accountId, mapId);
  if (!key) return null;
  try {
    const value = JSON.parse(storage.getItem(key));
    if (!value || ![value.x, value.y, value.zoom].every(Number.isFinite) || value.zoom <= 0) return null;
    return { x: value.x, y: value.y, zoom: value.zoom };
  } catch { return null; }
}

export function writeCameraPreference(storage, accountId, mapId, camera) {
  const key = cameraPreferenceKey(accountId, mapId);
  if (!key || !camera || ![camera.x, camera.y, camera.zoom].every(Number.isFinite) || camera.zoom <= 0) return;
  try { storage.setItem(key, JSON.stringify({ x: camera.x, y: camera.y, zoom: camera.zoom })); } catch { /* View preferences are optional. */ }
}

export function initialMapId(maps, accountId, storage = browserStorage()) {
  const list = Array.isArray(maps) ? maps : [];
  const lastMapId = storage ? readLastMapId(storage, accountId) : null;
  return list.find((map) => map.id === lastMapId)?.id || list[0]?.id || null;
}
