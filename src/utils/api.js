import { normalizeNodeColor } from '../../shared/formatting.mjs';

// Undo entries and drafts may predate the palette validation introduced by an
// upgrade. Normalize their explicit colors before sending them to the API.
const nodePayload = (payload) => payload.color == null || payload.color === '' ? payload
  : { ...payload, color: normalizeNodeColor(payload.color) };

export const TOKEN_KEY = 'turbo_auth_token';
let volatileToken = '';

export function getStoredToken() {
  try {
    const stored = localStorage.getItem(TOKEN_KEY);
    if (stored) return stored;
  } catch {
    // Fall through to the in-memory token.
  }
  return volatileToken;
}

export function setStoredToken(token) {
  volatileToken = token || '';
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage may be unavailable in private or restricted contexts. The
    // in-memory session still works for this page until it is reloaded.
  }
  notifyAIActivity();
}

function assertCurrentSession(token) {
  if (getStoredToken() !== token) {
    throw Object.assign(new Error('Your session changed. Please try again.'), { code: 'SESSION_CHANGED' });
  }
}

const pendingMutations = new Set();
const versionListeners = new Set();
const aiListeners = new Set();
const aiRequests = new Map();
const aiConfigListeners = new Set();

function notifyAIActivity() { for (const listener of aiListeners) listener(); }
export function subscribeToAIActivity(listener) {
  aiListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => { aiListeners.delete(listener); window.removeEventListener('storage', listener); };
}
export function getAIActivity() {
  const token = getStoredToken();
  return [...aiRequests.values()].filter((value) => value === token).length;
}

// listener receives the public AI settings after they are saved in this tab.
export function subscribeToAIConfig(listener) {
  aiConfigListeners.add(listener);
  return () => aiConfigListeners.delete(listener);
}
async function saveAIConfig(payload) {
  const data = await request('/api/ai/config', withBody('PUT', payload), 0, false);
  for (const listener of aiConfigListeners) listener(data);
  return data;
}

// AI operations may cost money; never replay them after an uncertain response.
// They do not participate in the independent map/version save lifecycle.
/** @param {any} payload @param {{signal?: AbortSignal}} options */
async function requestAI(payload, { signal } = {}) {
  const id = Symbol('ai');
  aiRequests.set(id, getStoredToken());
  notifyAIActivity();
  try {
    const { audio, ...input } = payload;
    /** @type {string | FormData} */
    let body = JSON.stringify(input);
    if (input.type === 'voice') {
      body = new FormData();
      body.set('request', JSON.stringify(input));
      body.set('audio', audio, audio?.name || 'recording.webm');
    }
    const response = await request('/api/ai/requests', { method: 'POST', body, signal }, 0, false);
    if (typeof response.text !== 'string') throw new Error('The AI response was incomplete. Check request history before trying again.');
    return response;
  } finally {
    aiRequests.delete(id);
    notifyAIActivity();
  }
}

// Sends one web search the user agreed to. Like AI requests, it may cost money
// and is never repeated on its own.
/** @param {string} query @param {{signal?: AbortSignal}} options */
const searchWeb = (query, { signal } = {}) =>
  request('/api/ai/web-search', { ...withBody('POST', { query }), signal }, 0, false);

export function trackPendingMutation(promise) {
  pendingMutations.add(promise);
  promise.then(() => pendingMutations.delete(promise), () => pendingMutations.delete(promise));
  return promise;
}

// History must wait for already-started writes before reading or restoring a version.
export async function waitForPendingMutations() {
  while (pendingMutations.size) await Promise.allSettled([...pendingMutations]);
}

// Uploads and other unreplayed writes must keep the tab open on unload.
export function hasPendingMutations() {
  return pendingMutations.size > 0;
}

export function subscribeToMapVersions(listener) {
  versionListeners.add(listener);
  return () => versionListeners.delete(listener);
}

// XHR exposes byte progress. The caller retains uploadId across explicit retries;
// the server commits that receipt atomically with the uploaded file metadata.
function uploadWithProgress(mapId, file, { onProgress, uploadId }) {
  const promise = new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const token = getStoredToken();
    xhr.open('POST', new URL(mapPath(mapId, 'assets').slice(1), document.baseURI));
    xhr.timeout = 120000;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Upload-Id', uploadId);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (event) => { if (getStoredToken() === token && event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total)); };
    xhr.onerror = xhr.ontimeout = () => reject(new Error('Upload interrupted. Retry to recover or finish this upload.'));
    xhr.onload = () => {
      try { assertCurrentSession(token); } catch (error) { reject(error); return; }
      let data;
      try { data = JSON.parse(xhr.responseText); } catch (_) { data = {}; }
      if (xhr.status === 401 && token && getStoredToken() === token) {
        setStoredToken('');
        window.dispatchEvent(new Event('turbo:unauthorized'));
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(Object.assign(new Error(data.error || `Upload failed (${xhr.status}).`), { status: xhr.status }));
    };
    xhr.send(file);
  });
  return trackPendingMutation(promise);
}

function request(path, options = {}, retries = 3, trackMutation = true) {
  const mutation = trackMutation && options.method && options.method !== 'GET';
  // A retry is the same operation under the same identity, even if another tab
  // changes the stored session while the request is in flight.
  const token = getStoredToken();
  const promise = performRequest(path, options, retries, token).then((data) => {
    assertCurrentSession(token);
    if (data.map?.version !== undefined) {
      for (const listener of versionListeners) listener(data.map);
    }
    return data;
  });
  return mutation ? trackPendingMutation(promise) : promise;
}

async function performRequest(path, options, retries, token) {
  assertCurrentSession(token);
  const { responseType, ...fetchOptions } = options;
  const headers = {
    ...(fetchOptions.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  let res;
  try {
    res = await fetch(new URL(path.slice(1), document.baseURI), {
      ...fetchOptions,
      headers
    });
  } catch (networkErr) {
    assertCurrentSession(token);
    if (fetchOptions.signal?.aborted) throw new Error('AI request cancelled. Check request history for its outcome.', { cause: networkErr });
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, (4 - retries) * 180));
      return performRequest(path, options, retries - 1, token);
    }
    throw new Error('Could not reach server. Please try again in a moment.', { cause: networkErr });
  }

  assertCurrentSession(token);
  const buildId = res.headers?.get?.('X-Turbo-Build-Id');
  const clientBuildId = typeof document !== 'undefined' && document.querySelector?.('meta[name="turbo-build-id"]')?.getAttribute('content');
  if (buildId && clientBuildId && buildId !== clientBuildId) {
    window.dispatchEvent(new CustomEvent('turbo:build-changed', { detail: buildId }));
  }

  const data = res.ok && responseType === 'blob' ? { blob: await res.blob(), notices: JSON.parse(res.headers.get('X-Turbo-Notices') || '[]') } : await res.json().catch(() => ({}));
  // Reading a response body is asynchronous too. Never publish an old account's
  // data or version events after its session has been replaced.
  assertCurrentSession(token);
  if (fetchOptions.signal?.aborted) throw new Error('AI request cancelled. Check request history for its outcome.');
  if (res.status === 401 && token && path !== '/api/auth/login') {
    // A 401 for a token that has since been replaced must not sign out the newer
    // session. Only clear storage when this request's token is still current.
    if (getStoredToken() === token) {
      setStoredToken('');
      window.dispatchEvent(new Event('turbo:unauthorized'));
    }
  }
  if (!res.ok) {
    const err = Object.assign(new Error(data.error || `Request failed (${res.status})`), {
      status: res.status, requestId: data.requestId || res.headers?.get?.('X-Request-Id'), code: data.code, node: data.node, map: data.map
    });
    throw err;
  }
  return data;
}

// A project-scoped endpoint: /api/maps/<project>/<segment>/..., each part encoded.
const mapPath = (mapId, ...segments) =>
  ['/api/maps', ...[mapId, ...segments].filter((part) => part !== undefined).map((part) => encodeURIComponent(part))].join('/');
// A write with a JSON body.
const withBody = (method, payload, options = {}) => ({ ...options, method, body: JSON.stringify(payload) });
// Structural writes reply with only the connections they changed.
const DELTA = { 'X-Turbo-Response': 'delta' };

export const api = {
  accountSessions: () => request('/api/account/sessions'),
  changePassword: (payload) => request('/api/account/password', withBody('PUT', payload), 0),
  revokeSession: (id) => request(`/api/account/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAccount: (payload) => request('/api/account', withBody('DELETE', payload), 0),
  getAppInfo: () => request('/api/app-info'),
  getAIConfig: () => request('/api/ai/config'),
  saveAIConfig,
  requestAI,
  searchWeb,
  getAIRequests: (before) => request(`/api/ai/requests${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  getAIRequest: (id) => request(`/api/ai/requests/${encodeURIComponent(id)}`),
  getAuthConfig: () => request('/api/auth/config'),
  updateAuthConfig: (allowSignups) => request('/api/auth/config', withBody('PUT', { allowSignups })),
  login: (username, password) => request('/api/auth/login', withBody('POST', { username, password })),
  signup: (username, password) => request('/api/auth/signup', withBody('POST', { username, password })),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  getMe: () => request('/api/auth/me'),

  getMaps: () => request('/api/maps?view=metadata'),
  searchNodes: (query, mapId) => request(`/api/search?q=${encodeURIComponent(query)}${mapId ? `&mapId=${encodeURIComponent(mapId)}` : ''}`),
  // Ideas in every project of this account, by words and filters.
  searchProjects: (payload) => request('/api/search/projects', withBody('POST', payload), 3, false),
  getParentBranches: (mapId, parentIds, { shallow = true } = {}) =>
    request(`${mapPath(mapId, 'branches')}?parentIds=${encodeURIComponent(JSON.stringify(parentIds))}${shallow ? '&shallow=1' : ''}`),
  getMap: (mapId) => request(mapPath(mapId)),
  // The file as { blob, notices }: what the person should know about it.
  exportProject: (mapId, format = 'opml') =>
    request(`${mapPath(mapId, 'export')}?format=${encodeURIComponent(format)}`, { responseType: 'blob' }, 0),
  getImportLimits: () => request('/api/import-limits'),
  importProject: (file, importId) => request('/api/maps/import', {
    method: 'POST', headers: { 'Content-Type': 'text/x-opml', 'X-Import-Id': importId }, body: file
  }, 0),
  saveTour: (mapId, payload) => request(mapPath(mapId, 'tour'), withBody('PUT', payload)),
  getVersions: (mapId, before) => request(`${mapPath(mapId, 'versions')}${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  // How the project was in a version, wherever that differs from now.
  getVersionChanges: (mapId, version) => request(mapPath(mapId, 'versions', version, 'changes')),
  rollbackMap: (mapId, version, expectedVersion, expectedRevision) =>
    request(mapPath(mapId, 'rollback'), withBody('POST', { version, expectedVersion, expectedRevision }), 0),
  createMap: (payload) => request('/api/maps', withBody('POST', payload)),
  updateMap: (mapId, payload) => request(mapPath(mapId), withBody('PUT', payload)),
  deleteMap: (mapId) => request(mapPath(mapId), { method: 'DELETE' }),

  getTemplates: () => request('/api/templates'),
  getTemplate: (id) => request(`/api/templates/${encodeURIComponent(id)}`),
  // Copies the branches of nodeIds, or the whole project without them.
  createTemplate: (payload) => request('/api/templates', withBody('POST', payload)),
  updateTemplate: (id, payload) => request(`/api/templates/${encodeURIComponent(id)}`, withBody('PUT', payload)),
  deleteTemplate: (id) => request(`/api/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getAssets: (mapId) => request(mapPath(mapId, 'assets')),
  // Uploads create independent files. Do not replay automatically after an
  // uncertain response; list uploads to recover a successful server-side write.
  uploadAsset: (mapId, file, options) => options?.onProgress ? uploadWithProgress(mapId, file, options) : request(mapPath(mapId, 'assets'), {
    method: 'POST', headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      ...(options?.uploadId ? { 'X-Upload-Id': options.uploadId } : {})
    }, body: file
  }, 0),
  downloadAsset: (mapId, assetId) => request(mapPath(mapId, 'assets', assetId), { responseType: 'blob' }).then((data) => data.blob),
  getThumbnail: (mapId, assetId) => request(mapPath(mapId, 'assets', assetId, 'thumbnail'), { responseType: 'blob' }, 0).then((data) => data.blob),
  // Copies files from another project ({ sourceMapId }) or a template
  // ({ templateId }) for ideas added to mapId. Each file is copied once, so this
  // may be repeated.
  copyAssets: (mapId, source, assetIds) => request(mapPath(mapId, 'assets', 'copy'), withBody('POST', { ...source, assetIds })),
  deleteAsset: (mapId, assetId) => request(mapPath(mapId, 'assets', assetId), { method: 'DELETE' }),
  reclaimAssets: (mapId) => request(mapPath(mapId, 'assets', 'reclaim'), { method: 'POST' }),

  createNode: (mapId, payload) => request(mapPath(mapId, 'nodes'), withBody('POST', nodePayload(payload), { headers: DELTA })),
  updateNode: (mapId, nodeId, payload) => {
    const body = JSON.stringify(nodePayload(payload));
    const keepalive = document.visibilityState === 'hidden' && new Blob([body]).size < 60_000;
    return request(mapPath(mapId, 'nodes', nodeId), { method: 'PUT', body, keepalive }, keepalive ? 0 : 3);
  },
  // Content edits to several ideas; results holds each one's reply or error.
  updateNodes: (mapId, updates, reuseVersion) =>
    request(mapPath(mapId, 'nodes-content'), withBody('PUT', { updates: updates.map(nodePayload), reuseVersion })),
  batchUpdateNodes: (mapId, nodes) => request(mapPath(mapId, 'nodes-batch'), withBody('PUT', { nodes })),
  // insideIds names the ideas under this one to delete with it.
  deleteNode: (mapId, nodeId, { insideIds = undefined, reuseVersion = false } = {}) =>
    request(mapPath(mapId, 'nodes', nodeId), withBody('DELETE', { insideIds, reuseVersion }, { headers: DELTA })),

  // Many edits in one transaction. changesetId makes a retry safe.
  applyChanges: (mapId, payload) => request(mapPath(mapId, 'changes'), withBody('POST', payload)),
  reorderSiblings: (mapId, payload) => request(mapPath(mapId, 'sibling-order'), withBody('PUT', payload, { headers: DELTA })),

  // Several branches under new parents, all or none and as one history version.
  moveBranches: (mapId, moves, reuseVersion) =>
    request(mapPath(mapId, 'branch-moves'), withBody('PUT', { moves, reuseVersion }, { headers: DELTA })),

  createEdge: (mapId, payload) => request(mapPath(mapId, 'edges'), withBody('POST', payload, { headers: DELTA })),
  deleteEdge: (mapId, edgeId, reuseVersion = false) =>
    request(mapPath(mapId, 'edges', edgeId), withBody('DELETE', { reuseVersion }, { headers: DELTA }))
};
