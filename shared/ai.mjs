export const AI_SLOTS = [
  { id: 'voice', label: 'Voice transcription', type: 'voice', level: null,
    provider: 'openai-compatible', baseUrl: '', model: 'faster-whisper-large-v3' },
  { id: 'simple', label: 'Simple · Easy', type: 'llm', level: 'simple',
    provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4.1-flash-1017' },
  { id: 'medium', label: 'Medium', type: 'llm', level: 'medium',
    provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4-pro' },
  { id: 'advanced', label: 'Advanced · Hard', type: 'llm', level: 'advanced',
    provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'moonshotai/kimi-k3.1-pro' },
];

export function aiLevel(value) {
  const levels = { easy: 'simple', hard: 'advanced', simple: 'simple', medium: 'medium', advanced: 'advanced' };
  return typeof value === 'string' && Object.hasOwn(levels, value) ? levels[value] : null;
}

export const AI_AUDIO_MAX_BYTES = 25 * 1024 * 1024;
export const AI_JSON_MAX_BYTES = 256 * 1024;
export const AI_MESSAGES_MAX_LENGTH = 131072;
// Request history per account: this many requests, and fewer once their contents
// together exceed this many bytes.
export const AI_AUDIT_LIMIT = 500;
export const AI_AUDIT_MAX_BYTES = 64 * 1024 * 1024;
// The code of the error for a complete answer that should be JSON but is not.
export const AI_INVALID_JSON = 'AI_INVALID_JSON';

// Brave Search accepts 600 characters and 75 words.
export const WEB_QUERY_MAX_LENGTH = 400;
export const WEB_QUERY_MAX_WORDS = 50;
export const WEB_SEARCH_TOOL = 'web.search';

// How a tool's result, which is JSON on one line, is written into a conversation.
export const toolResultText = (name, result) => `Result of ${name}:\n${result}`;

// The same conversation text without what a web search found: the search
// service does not allow its results to be stored.
const WEB_RESULT = new RegExp(`(^|\n)(${toolResultText(WEB_SEARCH_TOOL.replace('.', '\\.'), '')})[^\n]*`, 'g');
export const withoutWebResults = (text) => text.replace(WEB_RESULT, '$1$2[Web search results are not kept in history]');
