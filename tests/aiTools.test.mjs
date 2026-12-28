import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceModel } from '../src/ai/workspaceModel.mjs';
import { searchNodes, searchSnippet, searchTerms } from '../src/ai/searchIndex.mjs';
import { createToolRegistry } from '../src/ai/toolRegistry.mjs';
import { readTools, RESULT_LIMIT } from '../src/ai/tools/readTools.mjs';
import { RUN_LIMITS, runAgent } from '../src/ai/runtime.mjs';

const idea = (id, label, description = '', extra = {}) => ({ id, label, description, is_starred: 0, color: 'default', task: null, asset_ids: [], images: [],
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...extra });
const under = (source, target, sort_order) => ({ id: `${source}-${target}`, kind: 'hierarchy', source_node_id: source, target_node_id: target, sort_order });

function project() {
  const nodes = [
    idea('root', 'Launch'),
    idea('team', 'Team', 'See [[Budget]] and [[Nowhere]].', { updated_at: '2026-03-01T00:00:00.000Z' }),
    idea('money', 'Budget', '# Costs\nIntro\n\n## Travel\nTrains and onboarding trips.\n\n## Tools\nLicences.\n\n# Notes\nEnd', { is_starred: 1 }),
    idea('hire', 'Hire a designer', 'Onboarding plan for the designer.', { task: { status: 'todo', priority: 'high', due_date: '2026-02-10', assignee: 'Zoë' } }),
    idea('desk', 'Order a desk', '', { task: { status: 'done', priority: null, due_date: null, assignee: null }, color: 'rose' }),
    idea('loose', 'Loose branch'),
  ];
  // Listed out of order: sort_order decides.
  const edges = [under('team', 'desk', 1), under('team', 'hire', 0), under('root', 'money', 1), under('root', 'team', 0),
    { id: 'x', kind: 'cross_link', source_node_id: 'hire', target_node_id: 'money', label: 'paid from', sort_order: null }];
  return { map: { id: 'm', title: 'Launch', description: '', root_node_id: 'root' }, nodes, edges };
}

function toolkit(data = project()) {
  const context = { model: createWorkspaceModel(data), state: { view: 'notes', selectedId: 'team' }, reads: new Map() };
  const registry = createToolRegistry(readTools);
  // Calls arrive as JSON, which has no undefined values.
  const run = (name, args) => registry.run(JSON.parse(JSON.stringify({ name, arguments: args })), context);
  return { context, registry, run, data: async (name, args) => {
    const result = await run(name, args);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(JSON.stringify(result).length < RESULT_LIMIT * 1.5, `${name} stays within its size limit`);
    return result.data;
  }, code: async (name, args) => (await run(name, args)).error?.code };
}
const ids = (result) => result.items.map((item) => item.id);

test('the tree lists branches in map order, by level, and reports detached ones', async () => {
  const { data } = toolkit();
  assert.deepEqual(ids(await data('map.get_tree', {})), ['root', 'team', 'hire', 'desk', 'money', 'loose']);
  assert.deepEqual(ids(await data('map.get_tree', { levels: 1 })), ['root', 'team', 'money', 'loose']);
  const branch = await data('map.get_tree', { rootId: 'team', levels: 1 });
  assert.deepEqual(branch.items.map(({ id, parentId, depth }) => [id, parentId, depth]), [['team', 'root', 1], ['hire', 'team', 2], ['desk', 'team', 2]]);
  const first = await data('map.get_tree', { limit: 4 });
  assert.deepEqual([first.total, first.nextCursor], [6, '4']);
  const rest = await data('map.get_tree', { limit: 4, cursor: first.nextCursor });
  assert.deepEqual([...ids(first), ...ids(rest)].length, 6);
  assert.equal(rest.nextCursor, undefined);
});

test('search needs every word when it can, ranks names first, and says when it settled for some', async () => {
  const { data } = toolkit();
  const both = await data('nodes.search', { query: 'designer onboarding' });
  assert.deepEqual([both.match, both.total, ids(both)], ['all', 1, ['hire']]);
  assert.match(both.items[0].snippet, /Onboarding plan/);
  assert.equal(both.items[0].path, 'Launch / Team');
  const some = await data('nodes.search', { query: 'budget unicorn' });
  assert.deepEqual([some.match, ids(some)], ['any', ['money', 'team']], 'The idea named Budget comes before a mention');
  assert.equal((await data('nodes.search', { query: 'unicorn' })).total, 0);
  assert.deepEqual(ids(await data('nodes.search', { query: 'budget', fields: ['label'] })), ['money']);
});

test('search keeps meaningful punctuation and exact offsets', async () => {
  assert.deepEqual(searchTerms('“C++” (#tag), really?'), ['c++', '#tag', 'really']);
  const node = idea('n', 'İstanbul', `${'İ'.repeat(300)} the needle is here`);
  assert.match(searchSnippet(node, 'NEEDLE'), /the needle is here$/);
  assert.equal(searchNodes([node], '???').results.length, 0);
});

test('filters answer structured questions, with or without words', async () => {
  const { data, code } = toolkit();
  const found = async (filters, query) => ids(await data('nodes.search', { filters, query }));
  assert.deepEqual(await found({ taskStatus: ['todo', 'blocked'] }), ['hire']);
  assert.deepEqual(await found({ hasTask: true, hasDueDate: false }), ['desk']);
  assert.deepEqual(await found({ hasTask: true, hasAssignee: false }), ['desk']);
  assert.deepEqual(await found({ dueBefore: '2026-02-11' }), ['hire']);
  assert.deepEqual(await found({ dueBefore: '2026-02-10' }), []);
  assert.deepEqual(await found({ dueAfter: '2026-02-10' }), ['hire']);
  assert.deepEqual(await found({ assignee: 'zoë' }), ['hire']);
  assert.deepEqual(await found({ hasChildren: false, hasNote: false }), ['desk', 'loose']);
  assert.deepEqual(await found({ parentId: 'root' }), ['team', 'money']);
  assert.deepEqual(await found({ subtreeId: 'root', maxDepth: 2 }), ['team', 'hire', 'desk', 'money']);
  assert.deepEqual(await found({ parentId: 'team', subtreeId: 'money' }), []);
  assert.deepEqual(await found({ starred: true }), ['money']);
  assert.deepEqual(await found({ color: 'rose' }), ['desk']);
  assert.deepEqual(await found({ updatedAfter: '2026-03-01' }), ['team']);
  assert.deepEqual(await found({ updatedBefore: '2026-03-01', hasNote: true }), ['hire', 'money']);
  assert.deepEqual(await found({ subtreeId: 'team' }, 'onboarding'), ['hire']);
  assert.deepEqual(ids(await data('nodes.search', { order: 'label', limit: 2 })), ['money', 'hire']);
  assert.equal(await code('nodes.search', { filters: { subtreeId: 'gone' } }), 'NOT_FOUND');
});

test('details name relations, links in both directions and what is missing', async () => {
  const { data, code } = toolkit();
  const { items: [team, money], notFound } = await data('nodes.get', { ids: ['team', 'money', 'gone'] });
  assert.deepEqual(team.children, { count: 2, first: [{ id: 'hire', label: 'Hire a designer' }, { id: 'desk', label: 'Order a desk' }] });
  assert.deepEqual(team.wikiLinks.first, [{ id: 'money', label: 'Budget', missing: undefined }, { id: undefined, label: 'Nowhere', missing: true }]);
  assert.deepEqual(money.backlinks.first, [{ id: 'team', label: 'Team' }]);
  assert.deepEqual(money.crossLinks.first, [{ linkId: 'x', id: 'hire', label: 'Hire a designer', direction: 'from', linkLabel: 'paid from' }]);
  assert.deepEqual(money.headings.first, ['Costs', 'Travel', 'Tools', 'Notes']);
  assert.deepEqual(notFound, ['gone']);
  assert.equal(await code('nodes.get', { ids: ['gone'] }), 'NOT_FOUND');
});

test('the overview counts the project and includes what is open', async () => {
  const view = await toolkit().data('project.get_overview');
  assert.deepEqual(view.counts, { ideas: 6, notesWithText: 3, starred: 1, crossLinks: 1, tasks: { todo: 1, done: 1 } });
  assert.deepEqual([view.view, view.selectedId, view.recent[0].id], ['notes', 'team', 'team']);
  assert.deepEqual(view.branches.map(({ id, ideasUnder }) => [id, ideasUnder]), [['team', 2], ['money', 0], ['loose', 0]]);
});

test('notes are read whole, by heading, or around a phrase', async () => {
  const { data, code, context } = toolkit();
  assert.equal((await data('notes.read', { nodeId: 'money' })).truncated, false);
  assert.equal((await data('notes.read', { nodeId: 'money', heading: '## travel' })).text, '## Travel\nTrains and onboarding trips.\n\n');
  assert.match((await data('notes.read', { nodeId: 'money', mode: 'section', heading: 'Costs' })).text, /^# Costs[^]*Licences\.\n\n$/, 'A section includes its subsections');
  assert.equal(await code('notes.read', { nodeId: 'money', heading: 'o' }), 'AMBIGUOUS');
  assert.equal(await code('notes.read', { nodeId: 'money', heading: 'Staff' }), 'NOT_FOUND');
  assert.equal(await code('notes.read', { nodeId: 'money', find: 'not there' }), 'NOT_FOUND');
  assert.equal(await code('notes.read', { nodeId: 'money', mode: 'section' }), 'INVALID_ARGUMENTS');
  const outline = await data('notes.read', { nodeId: 'money', mode: 'outline' });
  assert.equal(context.model.byId.get('money').description.slice(outline.headings[2].offset).startsWith('## Tools'), true);
  assert.equal(context.reads.get('money').length, 3, 'An outline is not a passage');
});

test('long notes come in parts that join up, whatever they contain', async () => {
  for (const unit of ['Plain text. ', '"\n', '😀', 'żółw\r\n', '\u0001']) {
    const text = 'x' + unit.repeat(Math.ceil(40_000 / unit.length));
    const { data } = toolkit({ map: { title: 'P', root_node_id: 'n' }, nodes: [idea('n', 'Long', text)], edges: [] });
    let joined = '';
    let part = await data('notes.read', { nodeId: 'n' });
    for (;;) {
      assert.ok(part.text.isWellFormed());
      assert.equal(part.offset, joined.length);
      joined += part.text;
      if (!part.truncated) break;
      // Models often repeat the mode they started with.
      part = await data('notes.read', { nodeId: 'n', mode: 'full', offset: part.nextOffset });
    }
    assert.equal(joined, text);
  }
});

test('large lists stop at the size limit and continue from the cursor', async () => {
  const nodes = [idea('root', 'Root'), ...Array.from({ length: 300 }, (_, index) => idea(`n${index}`, `${index} ${'long '.repeat(90)}`))];
  const { data } = toolkit({ map: { title: 'P', root_node_id: 'root' }, nodes, edges: nodes.slice(1).map((node, index) => under('root', node.id, index)) });
  const seen = [];
  let cursor;
  do {
    const part = await data('map.get_tree', { limit: 300, cursor });
    assert.equal(part.total, 301);
    seen.push(...ids(part));
    cursor = part.nextCursor;
  } while (cursor);
  assert.deepEqual(seen, nodes.map((node) => node.id));
  const details = await data('nodes.get', { ids: nodes.slice(0, 20).map((node) => node.id) });
  assert.deepEqual([...ids(details), ...(details.omittedIds || [])], nodes.slice(0, 20).map((node) => node.id));
});

test('bad calls come back as errors that say what to correct', async () => {
  const { run, registry, context } = toolkit();
  const message = async (name, args) => (await run(name, args)).error?.message;
  assert.match(await message('nodes.delete', {}), /no tool "nodes\.delete"\. Use: project\.get_overview/);
  assert.match(await message('constructor', {}), /no tool/);
  assert.match(await message('notes.read', {}), /^nodeId is required/);
  assert.match(await message('notes.read', { nodeId: 'money', constructor: 1 }), /^constructor is not supported/);
  assert.match(await message('nodes.search', { filters: { taskStatus: ['open'] } }), /^filters\.taskStatus\[0\] must be one of: todo/);
  assert.match(await message('nodes.search', { filters: { dueBefore: 'tomorrow' } }), /calendar date/);
  assert.match(await message('nodes.search', { limit: 500 }), /at most 50/);
  assert.match(await message('nodes.search', { cursor: '-1' }), /nextCursor/);
  assert.match(await message('nodes.get', { ids: [] }), /at least 1/);
  assert.match(await message('nodes.search', 'not json'), /JSON object/);
  // Harmless habits of models are accepted.
  assert.equal((await run('nodes.search', { query: 'budget', filters: null, cursor: null })).ok, true);
  assert.equal((await run('nodes.search', '{"query":"budget"}')).ok, true);
  assert.equal((await registry.run(null, context)).error.code, 'UNKNOWN_TOOL');
});

function agent(replies, extra = {}) {
  const sent = [];
  const { context, registry } = toolkit(extra.project);
  const api = { requestAI: async (request) => { sent.push(structuredClone(request)); return { data: typeof replies === 'function' ? replies(sent.length) : replies.shift() }; } };
  return { sent, answer: runAgent({ api, registry, toolContext: context, systemPrompt: 'system', context: {}, messages: [], prompt: 'Question?',
    label: 'Test', level: 'simple', check() {}, finish: (data) => data.message, ...extra.options }) };
}

test('the runtime returns results to the model and ends on a reply without calls', async () => {
  const { sent, answer } = agent([{ message: 'Looking', tool_calls: [{ name: 'nodes.search', arguments: { query: 'budget' } }, { name: 'nope' }] }, { message: 'Found it.' }]);
  assert.equal(await answer, 'Found it.');
  assert.deepEqual(sent[1].messages.map(({ role }) => role), ['user', 'assistant', 'user']);
  assert.match(sent[1].messages[2].content, /^Result of nodes\.search:\n\{"ok":true[^]*Result of nope:\n\{"ok":false/);
});

test('the runtime bounds calls and turns, and lets a reply be corrected', async () => {
  const call = { name: 'project.get_overview' };
  const endless = agent(() => ({ tool_calls: Array(9).fill(call) }));
  await assert.rejects(endless.answer, /without answering/);
  assert.equal(endless.sent.length, RUN_LIMITS.turns);
  assert.equal(endless.sent[1].messages.at(-1).content.match(/Result of/g).length, RUN_LIMITS.callsPerTurn);
  assert.match(endless.sent.at(-1).messages.at(-1).content, /last reply/);
  const corrected = agent([{ tool_calls: 'search' }, { message: 'Fine.' }]);
  assert.equal(await corrected.answer, 'Fine.');
  assert.match(corrected.sent[1].messages.at(-1).content, /not used: Reply with one JSON object/);
  const hopeless = agent(() => []);
  await assert.rejects(hopeless.answer, /not used|JSON object/);
  assert.equal(hopeless.sent.length, RUN_LIMITS.failures + 1);
});

test('stopping ends the work before another tool or model call', async () => {
  let checks = 0;
  const { sent, answer } = agent(() => ({ tool_calls: [{ name: 'project.get_overview' }] }), { options: { check() { if (++checks === 3) throw new Error('Stopped'); } } });
  await assert.rejects(answer, /Stopped/);
  assert.equal(sent.length, 1);
});

test('every request fits the gateway, dropping the oldest results first', async () => {
  const { normalize } = (await import('node:module')).createRequire(import.meta.url)('../server/aiRequests.js');
  for (const unit of ['word ', '"\n\\', '漢字', '😀']) {
    const nodes = [idea('n', 'Long', unit.repeat(Math.ceil(300_000 / unit.length)))];
    let offset = 0;
    const { sent, answer } = agent((turn) => turn === RUN_LIMITS.turns ? { message: 'Done.' } : { tool_calls: Array.from({ length: 4 }, () => ({ name: 'notes.read', arguments: { nodeId: 'n', offset: offset += 5000 } })) },
      { project: { map: { title: 'P', root_node_id: 'n' }, nodes, edges: [] } });
    assert.equal(await answer, 'Done.');
    for (const request of sent) {
      normalize(request);
      assert.ok(Buffer.byteLength(JSON.stringify(request)) <= 256 * 1024);
    }
    const results = sent.at(-1).messages.filter(({ role }) => role === 'user').slice(1).map(({ content }) => content);
    assert.match(results[0], /dropped to make room/);
    assert.match(results.at(-1), /"ok":true/);
  }
});
