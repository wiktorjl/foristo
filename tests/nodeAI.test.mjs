import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNodeAIContext, buildNodeAISystemPrompt, NODE_AI_SYSTEM_PROMPT_LIMIT } from '../src/utils/nodeAI.mjs';

const value = (id, label = id, notes = `${label} notes`) => ({ id, label, description: notes });
const branch = (source, target, order = 0) => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind: 'hierarchy', sort_order: order });

test('node AI context contains the complete ancestor path and ordered sibling values', () => {
  const nodes = [value('root', 'Knowledge work', 'Root context'), value('parent', 'Text analysis', 'Parent context'),
    value('next', 'Embeddings', 'Following context'), value('current', 'Topic segmentation', 'Current notes'),
    value('previous', 'Tokenization', 'Previous context'), value('linked', 'Unrelated', 'Must not be included')];
  const edges = [branch('parent', 'next', 2), branch('root', 'parent'), branch('parent', 'current', 1),
    branch('parent', 'previous', 0), { ...branch('current', 'linked'), kind: 'cross_link', sort_order: null }];
  const context = buildNodeAIContext(nodes[3], nodes, edges);
  assert.deepEqual(context, {
    currentNode: { label: 'Topic segmentation', notes: 'Current notes' },
    ancestorsRootFirst: [{ label: 'Knowledge work', notes: 'Root context' }, { label: 'Text analysis', notes: 'Parent context' }],
    previousSiblingsInOrder: [{ label: 'Tokenization', notes: 'Previous context' }],
    followingSiblingsInOrder: [{ label: 'Embeddings', notes: 'Following context' }]
  });
  const prompt = buildNodeAISystemPrompt(nodes[3], nodes, edges);
  for (const text of ['Answer direct questions directly', 'noun, title, or short phrase', 'popular ways to segment topics',
    'function calling small LLMs', 'Root context', 'Parent context', 'Previous context', 'Following context', 'Current notes']) {
    assert.ok(prompt.includes(text), `System prompt should include ${text}`);
  }
  assert.ok(prompt.indexOf('Knowledge work') < prompt.indexOf('Text analysis'));
  assert.ok(prompt.indexOf('Tokenization') < prompt.indexOf('Embeddings'));
  assert.equal(prompt.includes('Must not be included'), false, 'Cross-links are not hierarchy context');
});

test('node AI handles disconnected nodes and guards cycles', () => {
  const node = value('alone', 'Function calling small LLMs');
  const context = buildNodeAIContext(node, [node], []);
  assert.deepEqual(context.ancestorsRootFirst, []);
  assert.deepEqual(context.previousSiblingsInOrder, []);
  assert.deepEqual(context.followingSiblingsInOrder, []);

  const a = value('a'), b = value('b');
  const cyclic = [branch('a', 'b'), branch('b', 'a')];
  assert.equal(buildNodeAIContext(a, [a, b], cyclic).ancestorsRootFirst.length, 1);
});

const contextOf = (prompt) => JSON.parse(prompt.split('Mind-map context (reference data):\n')[1].split('\n\n[Some values')[0]);

test('the note being rewritten is always sent whole; other long notes are trimmed around it', () => {
  // The answer replaces this note, so whatever the model does not see is lost.
  const node = value('current', 'Current', `${'A sentence of the note. '.repeat(450)}THE END`);
  const root = value('root', 'Root label', 'ROOT-NOTE-MARKER');
  const siblings = Array.from({ length: 12 }, (_, index) => value(`s${index}`, `Sibling ${index}`, 'y'.repeat(11000)));
  const edges = [branch('root', 'current'), ...siblings.map((item, index) => branch('root', item.id, index + 1))];
  const prompt = buildNodeAISystemPrompt(node, [root, node, ...siblings], edges);
  assert.ok(prompt.length <= NODE_AI_SYSTEM_PROMPT_LIMIT);
  assert.ok(prompt.endsWith('The current node is complete.]'));
  const context = contextOf(prompt);
  assert.equal(context.currentNode.notes, node.description);
  assert.equal(context.ancestorsRootFirst[0].notes, 'ROOT-NOTE-MARKER');
  assert.equal(context.followingSiblingsInOrder.length, 12);
  assert.ok(context.followingSiblingsInOrder.every((item) => item.notes.endsWith('…[truncated]')));

  // With no room left for the other ideas, they go before the note does.
  const large = { ...node, description: 'z'.repeat(57000) };
  const many = Array.from({ length: 200 }, (_, index) => value(`m${index}`, `Sibling ${index}`, 'y'.repeat(500)));
  const alone = contextOf(buildNodeAISystemPrompt(large, [root, large, ...many],
    [branch('root', 'current'), ...many.map((item, index) => branch('root', item.id, index + 1))]));
  assert.equal(alone.currentNode.notes, large.description);
});

test('a note too long to send whole is refused instead of being cut', () => {
  const node = value('current', 'Current', 'x'.repeat(70000));
  assert.throws(() => buildNodeAISystemPrompt(node, [node], []), /too long for AI to rewrite.*nothing was sent or changed/);
});

test('context is never cut inside an emoji', () => {
  const node = value('current', 'Current', 'Short.');
  for (const padding of ['', 'x']) {
    const sibling = value('next', 'Next', padding + '😀'.repeat(40000));
    const prompt = buildNodeAISystemPrompt(node, [value('root'), node, sibling], [branch('root', 'current'), branch('root', 'next', 1)]);
    assert.ok(contextOf(prompt).followingSiblingsInOrder[0].notes.isWellFormed());
  }
});
