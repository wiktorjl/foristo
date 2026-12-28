const { sendToProvider } = require('./aiTransport');
const { badRequest, httpError } = require('../shared/errors.mjs');
const { WEB_QUERY_MAX_LENGTH, WEB_QUERY_MAX_WORDS } = require('../shared/ai.mjs');

// Brave Search. Tests set the variable to a server of their own.
const endpoint = () => process.env.TURBO_BRAVE_SEARCH_URL || 'https://api.search.brave.com/res/v1/web/search';
const RESULTS = 10;

// The query as it is sent: what the user approved, checked but never changed.
function searchQuery(value) {
  if (typeof value !== 'string' || !value.trim()) throw badRequest('Enter something to search for.');
  if (value.length > WEB_QUERY_MAX_LENGTH || value.trim().split(/\s+/).length > WEB_QUERY_MAX_WORDS) {
    throw badRequest(`A web search can have at most ${WEB_QUERY_MAX_LENGTH} characters and ${WEB_QUERY_MAX_WORDS} words.`);
  }
  return value;
}

const plain = (value, length) => typeof value === 'string'
  ? value.replace(/<\/?[a-z][^>]*>/gi, '').replace(/\s+/g, ' ').trim().slice(0, length).toWellFormed() : '';

function webAddress(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && url.href.length <= 2048 ? url.href : null;
  } catch { return null; }
}

function searchResults(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw httpError(502, 'Brave Search sent an answer that could not be read. Try again.'); }
  const found = Array.isArray(data?.web?.results) ? data.web.results : [];
  return found.slice(0, RESULTS).flatMap((item) => {
    const url = webAddress(item?.url);
    return url ? [{ title: plain(item.title, 200) || url, url, summary: plain(item.description, 600), date: plain(item.page_age, 40) || undefined }] : [];
  });
}

function refusal(status) {
  if ([401, 403, 404, 422].includes(status)) return 'Brave Search did not accept the search key. Check it under Web search in AI models, and that its plan includes web search.';
  if (status === 429) return 'Brave Search refused the search because its request limit or monthly quota is used up. Try again later, or check your Brave account.';
  return `Brave Search could not answer (HTTP ${status}). Try again later.`;
}

async function searchWeb(query, { apiKey, signal }) {
  const url = new URL(endpoint());
  url.search = new URLSearchParams({ q: query, count: String(RESULTS), text_decorations: 'false' });
  const reply = await sendToProvider(url, { method: 'GET', signal, headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey } });
  if (reply.status !== 200) throw httpError(502, refusal(reply.status));
  return searchResults(reply.text);
}

module.exports = { searchQuery, searchResults, searchWeb };
