const { AI_SLOTS, AI_AUDIT_LIMIT, AI_AUDIT_MAX_BYTES } = require('../shared/ai.mjs');
const aiKeys = require('./aiKeys');
const { baseUrl } = require('./aiTransport');
const { badRequest, conflict, httpError, notFound } = require('../shared/errors.mjs');
const { brand } = require('../shared/branding.mjs');

function initialize(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      configs TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS ai_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL, level TEXT, provider TEXT NOT NULL, model TEXT NOT NULL,
      base_url TEXT NOT NULL, label TEXT NOT NULL,
      request_body TEXT NOT NULL, response_body TEXT,
      status TEXT NOT NULL, error TEXT,
      created_at TEXT NOT NULL, finished_at TEXT, duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_ai_requests_user ON ai_requests(user_id, id DESC);
  `);
}

// Request history is not part of the account's text limit, so it has bounds of its
// own. The oldest requests go first; octet_length does not read the texts.
function trimHistory(db, userId) {
  db.prepare(`DELETE FROM ai_requests WHERE status != 'pending' AND id IN (SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER newest AS position,
        SUM(octet_length(request_body) + ifnull(octet_length(response_body), 0)) OVER newest AS bytes
      FROM ai_requests WHERE user_id = ? WINDOW newest AS (ORDER BY id DESC))
    WHERE position > ? OR bytes > ?)`).run(userId, AI_AUDIT_LIMIT, AI_AUDIT_MAX_BYTES);
}

// Runtime recovery belongs to every server start, independently of schema
// migrations, which run only once per schema version.
function recoverInterrupted(db) {
  db.prepare(`UPDATE ai_requests SET status = 'interrupted', error = 'The server restarted before this request completed.',
    finished_at = ? WHERE status = 'pending'`).run(new Date().toISOString());
  // Versions up to 1.1.55 limited only the number of requests.
  for (const { user_id: userId } of db.prepare('SELECT DISTINCT user_id FROM ai_requests').all()) trimHistory(db, userId);
}

// The web search key is saved beside the models, in the same encrypted form.
const SEARCH = 'search';
const KEY_PROBLEM = `${brand.name} can no longer read your saved API key, because its encryption key file is missing or was replaced. `
  + 'Your projects are not affected. Open AI models in Settings and enter the API key again.';

function checkKey(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[^\x21-\x7e]/.test(value)) {
    throw badRequest('API keys must contain printable characters without spaces and be at most 4096 characters.');
  }
}

function createStore(db, dbPath) {
  // Null when the key files cannot decrypt it.
  const apiKeyOf = (config, userId) => (config.encryptedKey ? aiKeys.decrypt(dbPath, config.encryptedKey, userId, config.id) : '');
  const read = (userId) => {
    const row = db.prepare('SELECT * FROM ai_settings WHERE user_id = ?').get(userId);
    const saved = row ? JSON.parse(row.configs) : AI_SLOTS.map(({ id, provider, baseUrl, model }) => ({ id, provider, baseUrl, model, encryptedKey: null }));
    return { configs: saved.filter(({ id }) => id !== SEARCH), search: saved.find(({ id }) => id === SEARCH) || { id: SEARCH, encryptedKey: null },
      revision: row?.revision || 0 };
  };
  const publicSettings = (userId) => {
    const { configs, search, revision } = read(userId);
    return { revision, webSearch: { hasApiKey: Boolean(search.encryptedKey), ready: Boolean(apiKeyOf(search, userId)) }, configs: configs.map(({ encryptedKey, ...config }) => ({ ...config,
      hasApiKey: Boolean(encryptedKey), ready: Boolean(config.baseUrl && (config.provider !== 'openrouter' || encryptedKey))
        && apiKeyOf({ ...config, encryptedKey }, userId) !== null })) };
  };
  return {
    publicSettings,
    save(userId, input) {
      const previous = read(userId);
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision !== previous.revision) {
        throw conflict('AI settings changed in another tab. Reload settings before saving again.');
      }
      if (!Array.isArray(input.configs) || input.configs.length !== AI_SLOTS.length || new Set(input.configs.map((item) => item?.id)).size !== AI_SLOTS.length) {
        throw badRequest('Provide one configuration for voice, simple, medium and advanced.');
      }
      const configs = AI_SLOTS.map((slot) => {
        const item = input.configs.find((config) => config?.id === slot.id);
        const old = previous.configs.find((config) => config.id === slot.id);
        if (!item || !['openrouter', 'openai-compatible'].includes(item.provider) || (slot.type === 'voice' && item.provider !== 'openai-compatible')) {
          throw badRequest('Choose a supported provider for each model. Voice requires an OpenAI-compatible transcription server.');
        }
        const endpoint = baseUrl(item.baseUrl);
        if (item.provider === 'openrouter' && endpoint !== 'https://openrouter.ai/api/v1') {
          throw badRequest('OpenRouter uses https://openrouter.ai/api/v1. Choose OpenAI-compatible for a custom endpoint.');
        }
        if (typeof item.model !== 'string' || !item.model.trim() || item.model.length > 200 || /\s/.test(item.model.trim())) {
          throw badRequest('Each model needs an ID of at most 200 characters, without spaces.');
        }
        if (item.apiKey !== undefined) checkKey(item.apiKey);
        if (old.encryptedKey && item.apiKey === undefined && (old.baseUrl !== endpoint || old.provider !== item.provider)) {
          throw badRequest('Re-enter or clear the API key when changing a provider or its URL.');
        }
        return { id: slot.id, provider: item.provider, baseUrl: endpoint, model: item.model.trim(),
          encryptedKey: item.apiKey === undefined ? old.encryptedKey
            : item.apiKey ? aiKeys.encrypt(db, dbPath, item.apiKey, userId, slot.id) : null };
      });
      // Left out by a client that does not know web search: its key stays.
      const searchKey = input.webSearch?.apiKey;
      if (searchKey !== undefined) checkKey(searchKey);
      const search = searchKey === undefined ? previous.search
        : { id: SEARCH, encryptedKey: searchKey ? aiKeys.encrypt(db, dbPath, searchKey, userId, SEARCH) : null };
      db.prepare(`INSERT INTO ai_settings (user_id, configs, revision) VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET configs = excluded.configs, revision = excluded.revision`)
        .run(userId, JSON.stringify(search.encryptedKey ? [...configs, search] : configs), previous.revision + 1);
      return publicSettings(userId);
    },
    resolve(userId, slot) {
      const config = read(userId).configs.find((item) => item.id === slot);
      if (!config?.baseUrl || (config.provider === 'openrouter' && !config.encryptedKey)) {
        throw badRequest('AI is not set up yet. Open AI models in Settings, choose a model and add its API key if it needs one.', { code: 'AI_SETUP' });
      }
      const apiKey = apiKeyOf(config, userId);
      if (apiKey === null) {
        throw httpError(503, KEY_PROBLEM, { code: 'AI_SETUP' });
      }
      return { ...config, apiKey };
    },
    // The web search service, in the form begin() records requests with.
    resolveSearch(userId) {
      const { search } = read(userId);
      if (!search.encryptedKey) throw badRequest('Web search is not set up yet. Open AI models in Settings, choose Web search and add its key.', { code: 'AI_SETUP' });
      const apiKey = apiKeyOf(search, userId);
      if (apiKey === null) throw httpError(503, KEY_PROBLEM, { code: 'AI_SETUP' });
      return { provider: 'brave', model: 'Brave Search', baseUrl: 'https://api.search.brave.com', apiKey };
    },
    begin(userId, config, { type, level, label, request }) {
      return Number(db.prepare(`INSERT INTO ai_requests
        (user_id, type, level, provider, model, base_url, label, request_body, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
        .run(userId, type, level, config.provider, config.model, config.baseUrl, label, JSON.stringify(request), new Date().toISOString()).lastInsertRowid);
    },
    finish(userId, id, { status, response, error, durationMs }) {
      db.prepare(`UPDATE ai_requests SET status = ?, response_body = ?, error = ?, finished_at = ?, duration_ms = ?
        WHERE id = ? AND user_id = ?`).run(status, response ?? null, error || null, new Date().toISOString(), durationMs, id, userId);
      trimHistory(db, userId);
    },
    list(userId, before) {
      const rows = db.prepare(`SELECT id, type, level, provider, model, label, status, created_at AS createdAt,
        duration_ms AS durationMs, error FROM ai_requests WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 26`)
        .all(userId, before || Number.MAX_SAFE_INTEGER);
      return { requests: rows.slice(0, 25), nextBefore: rows.length > 25 ? rows[24].id : null, retentionLimit: AI_AUDIT_LIMIT };
    },
    detail(userId, id) {
      const row = db.prepare(`SELECT id, type, level, provider, model, base_url AS baseUrl, label, status,
        created_at AS createdAt, finished_at AS finishedAt, duration_ms AS durationMs, request_body, response_body, error
        FROM ai_requests WHERE user_id = ? AND id = ?`).get(userId, id);
      if (!row) throw notFound('AI request not found.');
      const { request_body, response_body, ...entry } = row;
      return { ...entry, request: JSON.parse(request_body), response: response_body };
    },
  };
}

module.exports = { initialize, recoverInterrupted, createStore };
