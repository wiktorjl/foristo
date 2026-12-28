import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askLena, proposalMemory } from '../src/utils/lena.mjs';

const read = (args) => ({ name: 'notes.read', arguments: args });

function lena({ nodes, edges, ...options }) {
  const sent = [];
  return { sent, ask: (...replies) => askLena({ api: { requestAI: async (request) => { sent.push(structuredClone(request)); return { data: replies.shift() }; } },
    soul: 'Be kind.', map: { id: 'm', title: 'Project', description: '', root_node_id: 'root' }, nodes, edges, prompt: 'hi', messages: [], check() {}, ...options }) };
}

test('Lena finds, reads and edits ideas as notes, using what this tab shows', async () => {
  const nodes = [{ id: 'root', label: 'Project', description: '' }, { id: 'empty', label: 'Empty', description: '' },
    { id: 'plan', label: 'Launch plan', description: `# Plan\n${'Intro. '.repeat(60)}\n## Budget\nTotal is 100.`, updated_at: '2026-01-02' }];
  const edges = [{ id: 'e', kind: 'hierarchy', source_node_id: 'root', target_node_id: 'plan', sort_order: 0 }];
  const { sent, ask } = lena({ nodes, edges, view: 'notes', selected: 'plan', prompt: 'Double the budget' });
  const edit = (items) => ({ tool_calls: [{ name: 'notes.edit', arguments: { items } }] });
  const raise = edit([{ id: 'plan', edits: [{ find: 'Total is 100.', replace: 'Total is 200.' }] }]);
  const { content, proposals: [proposal], partlyRead } = await ask({ tool_calls: [{ name: 'nodes.search', arguments: { query: 'budget' } }] },
    { tool_calls: [read({ nodeId: 'plan', heading: 'Budget' })] }, raise, { message: 'I will raise it.' });
  assert.equal(content, 'I will raise it.');
  assert.equal(proposal.summary, 'Edit 1 idea');
  assert.deepEqual(proposal.preview.edited, [{ id: 'plan', label: 'Launch plan', fields: [], passages: [{ before: 'Total is 100.', after: 'Total is 200.' }] }]);
  assert.deepEqual(partlyRead, ['Launch plan']);
  assert.doesNotMatch(nodes[2].description, /200/, 'Nothing changes before approval');
  const context = JSON.parse(sent[0].context);
  assert.deepEqual([context.selectedId, context.rootId, context.ideaCount, context.ideasNotShown], ['plan', 'root', 3, 0]);
  assert.match(context.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual([context.ideas[0].id, context.ideas[0].parentId, context.ideas[0].headings], ['plan', 'root', ['Plan', 'Budget']], 'A long note lists its sections');
  assert.match(sent[0].systemPrompt, /^Be kind\.[^]*notes\.read/);
  assert.match(sent[1].messages.at(-1).content, /Budget Total is 100/);
  assert.match(sent[2].messages.at(-1).content, /Total is 100/);

  // A failed change comes back to the model, which can correct it.
  const guess = edit([{ id: 'plan', edits: [{ find: 'Total is 999.', replace: 'x' }] }]);
  assert.equal((await ask(guess, raise, { message: 'ok' })).proposals[0].summary, 'Edit 1 idea');
  assert.match(sent.at(-2).messages.at(-1).content, /is not in the note/);
  assert.equal((await ask({ message: 'Only an answer.' })).proposals.length, 0);

  // Lookups after a change include it.
  const planned = await ask({ tool_calls: [{ name: 'nodes.create_tree', arguments: { parentId: 'plan', nodes: [{ label: 'Risks', children: [{ label: 'Delay' }] }] } },
    { name: 'nodes.search', arguments: { query: 'delay' } }] }, { message: 'ok' });
  assert.match(sent.at(-1).messages.at(-1).content, /"path":"Project \/ Launch plan \/ Risks"/);
  assert.equal(proposalMemory({ ...planned.proposals[0], status: 'Applied' }), '[Proposal, approved and saved: Add 2 ideas. Risks; Delay]');
  assert.match(proposalMemory(planned.proposals[0]), /not approved/);
});

test('Lena says which long notes she read only in part, and sends no half emoji', async () => {
  const nodes = [{ id: 'root', label: 'Project', description: 'x'.repeat(299) + '😀'.repeat(10_000) }, { id: 'short', label: 'Short', description: 'All of it.' }];
  const edges = [{ id: 'e', kind: 'hierarchy', source_node_id: 'root', target_node_id: 'short', sort_order: 0 }];
  const { sent, ask } = lena({ nodes, edges });
  const partial = await ask({ tool_calls: [read({ nodeId: 'root' }), read({ nodeId: 'short' })] }, { message: 'ok' });
  assert.deepEqual(partial.partlyRead, ['Project']);
  const whole = await ask({ tool_calls: [read({ nodeId: 'root' }), read({ nodeId: 'root', offset: 11_999 })] }, { message: '', tool_calls: [] },
    { message: 'ok' });
  assert.deepEqual(whole.partlyRead, []);
  for (const { context, messages } of sent) for (const text of [context, ...messages.map(({ content }) => content)]) {
    assert.ok(text.isWellFormed());
    assert.doesNotMatch(text, /\\ud[89a-f]/i);
  }
});

test('Lena starts from the open idea and the question when a project does not fit', async () => {
  const nodes = [{ id: 'root', label: 'Project', description: '' },
    ...Array.from({ length: 400 }, (_, index) => ({ id: `n${index}`, label: `Idea ${index}`, description: index === 390 ? 'The zebra budget.' : 'Filler. '.repeat(50) }))];
  const edges = nodes.slice(1).map((node, index) => ({ id: node.id, kind: 'hierarchy', source_node_id: 'root', target_node_id: node.id, sort_order: index }));
  const { sent, ask } = lena({ nodes, edges, selected: 'n399', prompt: 'Where is the zebra?' });
  await ask({ message: 'There.' });
  const { ideas, ideaCount, ideasNotShown } = JSON.parse(sent[0].context);
  assert.deepEqual(ideas.slice(0, 2).map(({ id }) => id), ['n399', 'n390']);
  assert.ok(ideasNotShown > 0);
  assert.equal(ideas.length + ideasNotShown, ideaCount);
});

test('Lena reads and changes other projects, each with a proposal of its own', async () => {
  const under = (source, target) => ({ id: `${source}-${target}`, kind: 'hierarchy', source_node_id: source, target_node_id: target, sort_order: 0 });
  const other = { map: { id: 'trip', title: 'Trip', description: '', root_node_id: 'trip-root' },
    nodes: [{ id: 'trip-root', label: 'Trip', description: '', is_root: 1 }, { id: 'pack', label: 'Packing', description: `Tent. ${'Socks. '.repeat(3000)}` }], edges: [under('trip-root', 'pack')] };
  const loaded = [];
  const api = { getMaps: async () => ({ maps: [{ id: 'm', title: 'Project', node_count: 2 }, { id: 'trip', title: 'Trip', node_count: 2 }] }),
    getMap: async (id) => { loaded.push(id); if (id !== 'trip') throw Object.assign(new Error('Mind map not found.'), { status: 404 }); return other; },
    searchProjects: async ({ words, limit, offset }) => ({ match: 'all', total: 1, projectCount: 1, projects: [{ id: 'trip', title: 'Trip', count: 1 }],
      matches: words[0] === 'tent' && limit === 20 && offset === 0 ? [{ id: 'pack', map_id: 'trip', map_title: 'Trip', label: 'Packing', path: ['Trip'], note_length: 5, snippet: 'Tent.', is_starred: 0, task: null, updated_at: '2026-01-01' }] : [] }) };
  const replies = [
    { tool_calls: [{ name: 'projects.list' }, { name: 'projects.search', arguments: { query: 'Tent' } }, { name: 'nodes.get', arguments: { ids: ['pack'] } }, { name: 'map.get_tree', arguments: { projectId: 'someone-elses' } }] },
    { tool_calls: [read({ projectId: 'trip', nodeId: 'pack' }), { name: 'nodes.create_tree', arguments: { projectId: 'trip', nodes: [{ label: 'Tickets' }] } },
      { name: 'nodes.create_tree', arguments: { projectId: 'm', nodes: [{ label: 'Book the trip' }] } }, { name: 'nodes.search', arguments: { projectId: 'trip', query: 'tickets' } }] },
    { message: 'I will add both.' }];
  const sent = [];
  const { proposals, partlyRead } = await askLena({ api: { ...api, requestAI: async (request) => { sent.push(structuredClone(request)); return { data: replies.shift() }; } }, soul: '',
    map: { id: 'm', title: 'Project', description: '', root_node_id: 'root' }, nodes: [{ id: 'root', label: 'Project', description: '' }], edges: [], prompt: 'hi', messages: [], check() {} });
  const results = (index) => [...sent[index].messages.at(-1).content.matchAll(/^Result of \S+:\n(.+)$/gm)].map(([, result]) => JSON.parse(result));
  const [list, search, wrongProject, foreign] = results(1);
  assert.deepEqual(list.data.items.map(({ projectId, open }) => [projectId, open]), [['m', true], ['trip', undefined]]);
  assert.deepEqual([search.data.items[0].projectId, search.data.items[0].id, search.data.items[0].path], ['trip', 'pack', 'Trip']);
  assert.match(wrongProject.error.message, /projectId/, 'An idea of another project needs its projectId');
  assert.equal(foreign.error.code, 'NOT_FOUND');
  assert.equal(results(2)[3].data.items[0].label, 'Tickets', 'Lookups include what is staged there');
  assert.deepEqual(loaded, ['someone-elses', 'trip'], 'A project is read once, and the open one never');
  assert.deepEqual(proposals.map(({ projectId, projectTitle, summary }) => [projectId, projectTitle, summary]), [['m', undefined, 'Add 1 idea'], ['trip', 'Trip', 'Add 1 idea']]);
  assert.deepEqual(partlyRead, ['Packing (Trip)']);
  assert.match(proposalMemory(proposals[1]), /^\[Proposal for the project "Trip" \(projectId trip\), not approved: Add 1 idea\. Tickets\]$/);
  assert.equal(other.nodes.length, 2, 'Nothing changes before approval');
});

test('a changed session ends the request before anything read is sent on', async () => {
  let session = 'mine';
  const sent = [];
  await assert.rejects(askLena({ api: { requestAI: async (request) => { sent.push(request); return { data: { tool_calls: [{ name: 'projects.list' }] } }; },
    getMaps: async () => { session = 'other'; return { maps: [{ id: 'x', title: 'Private' }] }; } }, soul: '', map: { id: 'm', title: 'P', root_node_id: 'root' },
  nodes: [{ id: 'root', label: 'P', description: '' }], edges: [], prompt: 'hi', messages: [], check() { if (session !== 'mine') throw new Error('Your session changed.'); } }), /session changed/);
  assert.equal(sent.length, 1);
});

const root = [{ id: 'root', label: 'Project', description: '' }];
const look = (...queries) => ({ tool_calls: queries.map((query) => ({ name: 'web.search', arguments: { query } })) });
const pages = [{ title: 'News', url: 'https://example.com/', summary: 'It is out.' }];

// Lena with a web search service and a user who answers each request.
function online(allow, searchWeb = async () => ({ results: pages })) {
  const sent = [], asked = [], searched = [];
  const replies = [];
  const api = { requestAI: async (request) => { sent.push(structuredClone(request)); return { data: replies.shift() }; },
    searchWeb: async (query) => { searched.push(query); return searchWeb(query); } };
  return { sent, asked, searched, ask: (...next) => { replies.push(...next); return askLena({ api, soul: '', map: { id: 'm', title: 'Project', description: '', root_node_id: 'root' },
    nodes: root, edges: [], prompt: 'hi', messages: [], check() {}, confirmSearch: async (query) => { asked.push(query); return allow; } }); } };
}

test('Lena searches the web only with words the user allowed', async () => {
  const allowed = online(true);
  // The user is asked about, and the service gets, the same visible text.
  const reply = await allowed.ask(look('  node\u200b\u{e0041} 24\nrelease '), { message: 'Out: [News](https://example.com/)' });
  assert.deepEqual([allowed.asked, allowed.searched], [['node 24 release'], ['node 24 release']]);
  assert.match(allowed.sent[1].messages.at(-1).content, /^Result of web\.search:\n.*It is out/);
  assert.deepEqual(reply.webSearches, [{ query: 'node 24 release', pages: [{ title: 'News', url: 'https://example.com/' }] }]);
  await allowed.ask(look('word '.repeat(51), '\u200b'), { message: 'ok' });
  assert.equal(allowed.asked.length, 1, 'Unusable queries never reach the user');

  const refused = online(false);
  const without = await refused.ask(look('one', 'two'), look('three'), { message: 'I did not look it up.' });
  assert.deepEqual([refused.asked, refused.searched, without.webSearches], [['one'], [], []], 'One refusal covers the question');
  assert.match(refused.sent[1].messages.at(-1).content, /DECLINED/);

  const broken = online(true, async () => { throw new Error('The quota is used up.'); });
  assert.deepEqual((await broken.ask(look('one'), { message: 'ok' })).webSearches, []);
  assert.match(broken.sent[1].messages.at(-1).content, /UNAVAILABLE.*quota is used up/);
});

test('without a search key Lena has no web search and says so', async () => {
  const { sent, ask } = lena({ nodes: root, edges: [] });
  assert.deepEqual((await ask(look('secret'), { message: 'ok' })).webSearches, []);
  assert.match(sent[0].systemPrompt, /You cannot search the web/);
  assert.doesNotMatch(sent[0].systemPrompt, /- web\.search:/);
  assert.match(sent[1].messages.at(-1).content, /UNKNOWN_TOOL/);
});

test('the whole answer reaches the user, without links to ids', async () => {
  const { sent, ask } = lena({ nodes: [...root, { id: 'n1', label: 'Budget', description: '' }], edges: [], selected: 'n1' });
  const answer = 'See [Budget](n1), [_Plan_](node_43da7121), [News](https://example.com/a_(b)) and [[Budget]].';
  const { content } = await ask({ message: 'It was sold in 2019.', tool_calls: [{ name: 'nodes.search', arguments: { query: 'sold' } }] }, { message: answer });
  assert.equal(content, 'See Budget, _Plan_, [News](https://example.com/a_(b)) and [[Budget]].');
  assert.match(sent[1].messages.at(-1).content, /did not see your message/);
  assert.equal(JSON.parse(sent[0].context).selected, 'Budget', 'Lena knows what "here" is called');
  const unselected = lena({ nodes: root, edges: [] });
  await unselected.ask({ message: 'ok' });
  const { selected, today, weekday } = JSON.parse(unselected.sent[0].context);
  assert.match(selected, /^Nothing is selected\. .*ask which one/);
  assert.match(unselected.sent[0].systemPrompt, /The user's message is: "[^"]+"\nWrite your "message" in the language of that text[^\n]*$/, 'the language rule comes last');
  assert.equal(new Date(`${today}T12:00`).toLocaleDateString('en', { weekday: 'long' }), weekday);
  await ask({ message: '', tool_calls: [{ name: 'nodes.search', arguments: { query: 'sold' } }] }, { message: 'ok' });
  assert.doesNotMatch(sent.at(-1).messages.at(-1).content, /did not see/);
  assert.match(sent[0].systemPrompt, /Presentation tour: steps through the map/);
});

test('Lena asks again when a provider ignores JSON mode, but not forever', async () => {
  const refused = Object.assign(new Error('Not JSON.'), { code: 'AI_INVALID_JSON' });
  const run = (...replies) => { const sent = []; return { sent, reply: askLena({ soul: '', map: { id: 'm', title: 'P', root_node_id: 'root' }, nodes: root, edges: [], prompt: 'hi', messages: [], check() {},
    api: { requestAI: async (request) => { sent.push(structuredClone(request)); const next = replies.shift(); if (next instanceof Error) throw next; return { data: next }; } } }) }; };
  const once = run(refused, { message: 'Here it is.' });
  assert.equal((await once.reply).content, 'Here it is.');
  assert.match(once.sent[1].messages.at(-1).content, /not used: Reply with one JSON object/);
  const always = run(refused, refused, refused, { message: 'late' });
  await assert.rejects(always.reply, /Not JSON/);
  assert.equal(always.sent.length, 3);
  const other = run(new Error('Offline.'), { message: 'late' });
  await assert.rejects(other.reply, /Offline/);
  assert.equal(other.sent.length, 1, 'An uncertain request is never repeated');
});
