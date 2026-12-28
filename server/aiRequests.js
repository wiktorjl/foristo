const crypto = require('node:crypto');
const { aiLevel, AI_AUDIO_MAX_BYTES, AI_INVALID_JSON, AI_MESSAGES_MAX_LENGTH } = require('../shared/ai.mjs');
const { badRequest, httpError } = require('../shared/errors.mjs');

function text(value, name, max = 65536) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw badRequest(`${name} must be text of at most ${max} characters.`);
  return value;
}

function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Provide an AI request object.');
  if (!['llm', 'voice'].includes(input.type)) throw badRequest('AI type must be llm or voice.');
  const level = input.type === 'llm' ? aiLevel(input.level) : null;
  if (input.type === 'llm' && !level) throw badRequest('Choose simple, medium or advanced (easy and hard are also accepted).');
  if (input.type === 'voice' && input.level !== undefined) throw badRequest('Voice requests do not use a level.');
  const systemPrompt = text(input.systemPrompt, 'System prompt');
  const prompt = text(input.prompt, 'Prompt');
  const context = input.context === undefined ? '' : typeof input.context === 'string' ? input.context : JSON.stringify(input.context);
  if (context.length > 65536) throw badRequest('Context must be at most 65536 characters.');
  const label = text(input.label, 'Request label', 120).trim() || (input.type === 'voice' ? 'Voice transcription' : 'LLM request');
  if (input.type === 'voice') {
    const language = text(input.language, 'Language', 12);
    if (language && !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language)) throw badRequest('Use a language code such as en or pl.');
    return { type: 'voice', level, label, prompt: [systemPrompt, context, prompt].filter(Boolean).join('\n\n'), language };
  }
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  if (context) messages.push({ role: 'user', content: `Context:\n${context}` });
  if (input.messages !== undefined) {
    if (!Array.isArray(input.messages) || input.messages.length > 100) throw badRequest('Messages must be an array with at most 100 entries.');
    for (const message of input.messages) {
      if (!message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim()) {
        throw badRequest('Messages must contain a user or assistant role and nonempty text content.');
      }
      messages.push({ role: message.role, content: text(message.content, 'Message') });
    }
  }
  if (prompt) messages.push({ role: 'user', content: prompt });
  if (!messages.some((message) => message.role === 'user' && message.content.trim())) throw badRequest('Provide a prompt, context or user message.');
  if (JSON.stringify(messages).length > AI_MESSAGES_MAX_LENGTH) throw badRequest(`The combined AI input must be at most ${AI_MESSAGES_MAX_LENGTH} characters.`);
  const body = { messages, stream: false };
  if (input.temperature !== undefined) {
    if (typeof input.temperature !== 'number' || !Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2) throw badRequest('Temperature must be between 0 and 2.');
    body.temperature = input.temperature;
  }
  if (input.maxTokens !== undefined) {
    if (!Number.isInteger(input.maxTokens) || input.maxTokens < 1 || input.maxTokens > 131072) throw badRequest('maxTokens must be an integer from 1 to 131072.');
    body.max_tokens = input.maxTokens;
  }
  const format = input.responseFormat;
  if (format !== undefined && format !== 'text') {
    if (format === 'json' || format?.type === 'json_object') body.response_format = { type: 'json_object' };
    else if (format?.type === 'json_schema' && format.json_schema &&
      typeof format.json_schema.name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(format.json_schema.name) &&
      format.json_schema.schema && typeof format.json_schema.schema === 'object' && !Array.isArray(format.json_schema.schema) &&
      (format.json_schema.strict === undefined || typeof format.json_schema.strict === 'boolean')) {
      body.response_format = { type: 'json_schema', json_schema: {
        name: format.json_schema.name, schema: format.json_schema.schema, strict: format.json_schema.strict ?? true,
      } };
    } else throw badRequest('responseFormat must be text, json, or a valid json_schema response format.');
  }
  return { type: 'llm', level, label, body, json: Boolean(body.response_format) };
}

async function parseRequest(req) {
  if (!req.is('multipart/form-data')) {
    const request = normalize(req.body);
    if (request.type === 'voice') throw badRequest('Voice requests require multipart form data with audio and request fields.');
    return request;
  }
  let form, input;
  try {
    form = await new Response(req.body, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    if ([...form.keys()].some((name) => !['request', 'audio'].includes(name)) ||
      form.getAll('request').length !== 1 || form.getAll('audio').length !== 1 ||
      typeof form.get('request') !== 'string' || form.get('request').length > 65536) throw new Error();
    input = JSON.parse(form.get('request'));
  } catch { throw badRequest('Provide multipart form data with one audio file and one JSON request field.'); }
  req.body = null;
  const request = normalize(input);
  if (request.type !== 'voice') throw badRequest('Multipart uploads are only supported for voice requests.');
  const audio = form.get('audio');
  if (!(audio instanceof Blob) || audio.size === 0 || audio.size > AI_AUDIO_MAX_BYTES) throw badRequest('Choose a nonempty audio file up to 25 MiB.');
  if (!/^(?:audio\/(?:mpeg|mp3|mp4|m4a|x-m4a|wav|x-wav|wave|webm|ogg|flac|x-flac)|video\/(?:webm|mp4))$/.test(audio.type)) {
    throw badRequest('Choose MP3, MP4, M4A, WAV, WebM, Ogg or FLAC audio.');
  }
  const filename = (audio.name || 'recording.webm').replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 180);
  return { ...request, audio, filename };
}

async function providerRequest(request, config) {
  if (request.type === 'llm') {
    const body = { model: config.model, ...request.body };
    return { path: '/chat/completions', body: JSON.stringify(body), contentType: 'application/json', audit: body };
  }
  // Send the recording itself between the other fields: encoding a FormData
  // would hold several more copies of it in memory.
  const { audio, filename } = request;
  const bytes = Buffer.from(await audio.arrayBuffer());
  request.audio = null;
  const boundary = `turbo-${crypto.randomUUID()}`;
  const part = (disposition, value) => `--${boundary}\r\nContent-Disposition: form-data; ${disposition}\r\n${value}`;
  const prompt = request.prompt.replace(/\r\n|\r|\n/g, '\r\n');
  const fields = { model: config.model, response_format: 'json', ...(prompt ? { prompt } : {}), ...(request.language ? { language: request.language } : {}) };
  const head = Object.entries(fields).map(([name, value]) => part(`name="${name}"`, `\r\n${value}\r\n`)).join('')
    + part(`name="file"; filename="${filename.replaceAll('"', '%22')}"`, `Content-Type: ${audio.type}\r\n\r\n`);
  return { path: '/audio/transcriptions', body: [Buffer.from(head), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)],
    contentType: `multipart/form-data; boundary=${boundary}`,
    audit: { model: config.model, prompt, language: request.language, response_format: 'json',
      audio: { name: filename, type: audio.type, bytes: bytes.length,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex') } } };
}

// The JSON object in a reply. Models without a JSON mode may think out loud
// first, add a sentence, or put the object in a code fence.
function jsonOutput(output) {
  const thought = output.lastIndexOf('</think>');
  const answer = thought < 0 ? output : output.slice(thought + '</think>'.length);
  for (const candidate of [output, answer, answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)]) {
    try { return JSON.parse(candidate); } catch { /* Try the next reading. */ }
  }
  throw httpError(502, 'The AI provider returned invalid structured JSON. Review the original response in AI request history.', { code: AI_INVALID_JSON });
}

// Providers' names for an answer that hit its length limit.
const CUT_SHORT = new Set(['length', 'max_tokens', 'model_length']);

function result(request, raw) {
  let response;
  try { response = JSON.parse(raw); } catch { throw httpError(502, 'The AI provider returned an invalid or incomplete response. Try again.'); }
  const choice = response?.choices?.[0];
  // A provider can fail after it started answering and still reply with HTTP
  // 200. The text it has by then is not an answer.
  if (response?.error || choice?.error || choice?.finish_reason === 'error') {
    throw httpError(502, 'The AI provider failed before it finished its answer, so the answer was not used. Try again.');
  }
  const output = request.type === 'voice' ? response?.text : choice?.message?.content;
  if (typeof output !== 'string') throw httpError(502, 'The AI provider returned no text. It may have refused the request or used an unsupported response format.');
  // Some local servers leave a model's reasoning in front of its answer.
  const value = { text: request.type === 'llm' ? output.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '') : output };
  const finishReason = CUT_SHORT.has(choice?.finish_reason) ? 'length' : choice?.finish_reason;
  if (request.json) {
    if (finishReason === 'length' || finishReason === 'content_filter') throw httpError(502, 'The structured AI response was incomplete. Increase maxTokens or adjust the request.');
    value.data = jsonOutput(output);
  }
  if (response.usage && typeof response.usage === 'object') value.usage = response.usage;
  if (finishReason) value.finishReason = finishReason;
  return value;
}

module.exports = { normalize, parseRequest, providerRequest, result };
