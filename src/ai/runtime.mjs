import { AI_INVALID_JSON, AI_JSON_MAX_BYTES, AI_MESSAGES_MAX_LENGTH, toolResultText } from '../../shared/ai.mjs';
import { ToolError } from './toolRegistry.mjs';

const NOT_JSON = 'Reply with one JSON object that has "message" and, to use tools, a "tool_calls" array.';

export const RUN_LIMITS = Object.freeze({ turns: 10, callsPerTurn: 4, failures: 2 });
// Room for the roles, labels and escapes the gateway and api.js add.
const MAX_LENGTH = AI_MESSAGES_MAX_LENGTH - 8192;
const MAX_BYTES = AI_JSON_MAX_BYTES - 8192;
// The call did run: a model told otherwise would make its changes twice.
const TRIMMED = JSON.stringify({ ok: true, note: 'This result was dropped to make room. The call worked, and changes it prepared are kept. To see something again, read it again, less at a time.' });

const MAX_MESSAGE_LENGTH = 65_536;

function fits(request) {
  if (request.messages.some(({ content }) => content.length > MAX_MESSAGE_LENGTH)) return false;
  const text = JSON.stringify(request);
  return text.length <= MAX_LENGTH && new TextEncoder().encode(text).length <= MAX_BYTES;
}

// The conversation after the question: what the model said, and the results it
// got back. Results are strings in `results`, so old ones can be dropped.
function transcript(turns) {
  return turns.flatMap(({ said, results, note }) => [{ role: 'assistant', content: said },
    { role: 'user', content: [...results.map(({ name, result }) => toolResultText(name, result)), note].filter(Boolean).join('\n\n') }]);
}

// Drops the oldest results first until the request fits the gateway's limits.
function trimmed(build, turns) {
  let request = build(transcript(turns));
  for (const result of turns.flatMap((turn) => turn.results)) {
    if (fits(request)) break;
    if (result.result === TRIMMED) continue;
    result.result = TRIMMED;
    request = build(transcript(turns));
  }
  return request;
}

// What the model said, kept short: it only has to recognize its own calls.
function recall(data) {
  const said = JSON.stringify(data) ?? 'null';
  return said.length <= 4000 ? said : JSON.stringify({ message: 'Shortened.', tool_calls: (Array.isArray(data?.tool_calls) ? data.tool_calls : [])
    .slice(0, RUN_LIMITS.callsPerTurn).map((call) => ({ name: String(call?.name).slice(0, 80) })) });
}

// Answers one question: asks the model, runs the tools it calls, and repeats
// until it replies without calling any. The model answers with one JSON object,
// { message, tool_calls, ... }, which works with every provider's JSON mode.
//
// finish(data) turns the last reply into the surface's result. It may throw a
// ToolError to have the model correct the reply. check() throws when the
// request must not go on, such as after a sign-out.
export async function runAgent({ api, registry, toolContext, systemPrompt, context, messages, prompt, label, level, signal, check, finish }) {
  const turns = [];
  let failures = 0;
  const build = (later) => ({ type: 'llm', level, label, systemPrompt, context: JSON.stringify(context),
    messages: [...messages, { role: 'user', content: prompt }, ...later], responseFormat: 'json' });
  for (let turn = 1; turn <= RUN_LIMITS.turns; turn++) {
    check();
    let data;
    const results = [];
    const notes = [];
    try {
      ({ data } = await api.requestAI(trimmed(build, turns), { signal }));
      check();
      const calls = data?.tool_calls ?? [];
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(calls)) {
        throw new ToolError('INVALID_REPLY', NOT_JSON);
      }
      if (!calls.length) return finish(data);
      for (const call of calls.slice(0, RUN_LIMITS.callsPerTurn)) {
        check();
        results.push({ name: String(call?.name).slice(0, 80), result: JSON.stringify(await registry.run(call, toolContext)) });
      }
      if (typeof data.message === 'string' && data.message.trim()) notes.push('The user did not see your message. Say what matters in it again in your last reply.');
      if (calls.length > RUN_LIMITS.callsPerTurn) notes.push(`Only the first ${RUN_LIMITS.callsPerTurn} calls ran.`);
    } catch (error) {
      // Some providers ignore JSON mode now and then. The reply is complete, so
      // asking for it again repeats nothing that is uncertain.
      const problem = error.code === AI_INVALID_JSON ? NOT_JSON : error instanceof ToolError ? error.message : null;
      if (!problem || ++failures > RUN_LIMITS.failures || turn === RUN_LIMITS.turns) throw error;
      notes.push(`Your reply was not used: ${problem}`);
    }
    const left = RUN_LIMITS.turns - turn;
    notes.push(left === 1 ? 'This is your last reply: answer now, without tool_calls, and say what you could not check.' : `Replies left: ${left}.`);
    turns.push({ said: recall(data), results, note: notes.join(' ') });
  }
  throw new Error('The model kept looking things up without answering. Try a more specific question.');
}
