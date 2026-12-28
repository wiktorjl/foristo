import { api } from './api';
import { assetLinks, formatAssetLink } from '../../shared/assetLinks.mjs';

// Authenticated project assets referenced from Markdown notes use the custom
// turbo-asset://<assetId> scheme. Never place bearer tokens into img URLs:
// fetch via api.downloadAsset and render through a blob URL. Every place that
// shows an image holds a lease on its URL. URLs without a lease stay cached for
// the next place, up to a limit; one that is still shown is never revoked.
const MAX_IDLE_URLS = 96;
const MAX_DOWNLOADS = 4;

// `${mapId}:${assetId}` -> { url, promise, leases }, least recently used first.
let cache = new Map();
let downloads = 0;
const waiting = [];

export function parseTurboAssetUrl(src) {
  const url = String(src || '').trim();
  const [assetId] = assetLinks(url).keys();
  return assetId && url === formatAssetLink(assetId) ? assetId : null;
}

export const formatTurboAssetUrl = formatAssetLink;

function revoke(entry) {
  if (entry.url) URL.revokeObjectURL(entry.url);
  entry.url = null;
}

// Forget every image, as when the account changes. One still on screen keeps
// its URL until it goes.
export function clearAssetUrlCache() {
  const entries = [...cache.values()];
  cache = new Map();
  for (const entry of entries) if (!entry.leases) revoke(entry);
}

export function getCachedAssetObjectUrl(mapId, assetId) {
  return cache.get(`${mapId}:${assetId}`)?.url || null;
}

function trimIdle() {
  const idle = [...cache].filter(([, entry]) => entry.url && !entry.leases);
  for (const [key, entry] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_URLS))) {
    cache.delete(key);
    revoke(entry);
  }
}

function startDownloads() {
  while (downloads < MAX_DOWNLOADS && waiting.length) {
    const { entry, key, run, cancel } = waiting.shift();
    // Nothing shows it any more, so leave the download to the next place that does.
    if (!entry.leases) {
      if (cache.get(key) === entry) cache.delete(key);
      cancel();
      continue;
    }
    downloads++;
    run().finally(() => { downloads--; startDownloads(); });
  }
}

function load(key, mapId, assetId) {
  const entry = { url: null, promise: null, leases: 0 };
  entry.promise = new Promise((resolve, reject) => {
    const run = async () => {
      try {
        entry.url = URL.createObjectURL(await api.downloadAsset(mapId, assetId));
        resolve(entry.url);
        // The cache was cleared, and the image left the screen, meanwhile.
        if (cache.get(key) !== entry && !entry.leases) revoke(entry);
        else trimIdle();
      } catch (error) {
        if (cache.get(key) === entry) cache.delete(key);
        reject(error);
      }
    };
    waiting.push({ entry, key, run, cancel: () => reject(new Error('The image is no longer shown.')) });
  });
  // A place that left before the download failed no longer listens.
  entry.promise.catch(() => {});
  return entry;
}

// Returns { url, release }: url is a promise for the image's blob URL, which
// stays valid until release is called.
export function leaseAssetUrl(mapId, assetId) {
  const key = `${mapId}:${assetId}`;
  const entry = cache.get(key) || load(key, mapId, assetId);
  entry.leases++;
  cache.delete(key);
  cache.set(key, entry);
  startDownloads();
  let released = false;
  return {
    url: entry.promise,
    release: () => {
      if (released) return;
      released = true;
      entry.leases--;
      if (entry.leases) return;
      if (cache.get(key) !== entry) revoke(entry);
      // The same image may appear elsewhere in this very update; let it lease first.
      else setTimeout(trimIdle);
    }
  };
}
