import { WEB_QUERY_MAX_LENGTH, WEB_QUERY_MAX_WORDS, WEB_SEARCH_TOOL } from '../../../shared/ai.mjs';
import { ToolError } from '../toolRegistry.mjs';

// What one question may do on the web. confirm(query) resolves to whether the
// user agrees to send exactly that query; searches lists those that were sent.
export function createWebAccess({ api, confirm, signal }) {
  let declined = false;
  const searches = [];
  return {
    searches,
    async search(query) {
      // One refusal covers the whole question, so nobody is asked again and again.
      if (declined || !(await confirm(query))) {
        declined = true;
        throw new ToolError('DECLINED', 'The user does not want this search sent. Do not search the web again for this question. Answer without it, and say that you did not look it up.');
      }
      let results;
      try { ({ results } = await api.searchWeb(query, { signal })); }
      catch (error) { throw new ToolError('UNAVAILABLE', error.message); }
      searches.push({ query, pages: results.map(({ title, url }) => ({ title, url })) });
      return results;
    },
  };
}

const search = {
  name: WEB_SEARCH_TOOL,
  description: 'Searches the public web and returns pages with title, url, summary and date. The user sees the query and must allow it first. '
    + `Summaries are short; whole pages cannot be opened. At most ${WEB_QUERY_MAX_WORDS} words.`,
  inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', minLength: 1, maxLength: WEB_QUERY_MAX_LENGTH } } },
  async execute({ query }, { web }) {
    // Without invisible characters, which could carry text the user does not see.
    const text = query.replace(/[\s\p{C}]+/gu, ' ').trim();
    if (!text) throw new ToolError('INVALID_ARGUMENTS', 'query must not be empty.');
    if (text.split(' ').length > WEB_QUERY_MAX_WORDS) throw new ToolError('INVALID_ARGUMENTS', `query must be at most ${WEB_QUERY_MAX_WORDS} words.`);
    const items = await web.search(text);
    return items.length ? { items } : { items, note: 'Nothing was found. Try other words.' };
  },
};

export const webTools = [search];
