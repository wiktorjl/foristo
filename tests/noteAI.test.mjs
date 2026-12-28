import assert from 'node:assert/strict';
import test from 'node:test';
import { ChangeSet } from '@codemirror/state';
import { normalize } from '../server/aiRequests.js';
import { AI_JSON_MAX_BYTES } from '../shared/ai.mjs';
import {
  applyChanges, findAICommand, planCommand, chatRequest, commandLineChange, inlineCommandRequest, NOTE_AI_CONTEXT_LIMIT,
  parseAICommand, planChatEdits, planEdits, readAIReply, readAIResponse, readsWholeNote
} from '../src/utils/noteAI.mjs';

test('an instruction starts at @ai, alone on its line or after text, and runs to the end of the line', () => {
  assert.equal(parseAICommand('@ai rewrite this as a haiku'), 'rewrite this as a haiku');
  assert.equal(parseAICommand('  @AI: explain the sentence  '), 'explain the sentence');
  assert.equal(parseAICommand('What words I kept, @ai make this line all caps'), 'make this line all caps');
  assert.equal(parseAICommand('@ai'), null);
  assert.equal(parseAICommand('@ai   '), null);
  assert.equal(parseAICommand('text @ai'), null);
  assert.equal(parseAICommand('@aiden says hi'), null);
  assert.equal(parseAICommand('mail me@ai.com today'), null);
  assert.deepEqual(findAICommand('Kept, @ai: caps'), { start: 6, markEnd: 10, query: 'caps', prefix: 'Kept, ', ownLine: false });
  assert.equal(findAICommand('  @ai go').ownLine, true);
  assert.equal(findAICommand('- [ ] @ai go').ownLine, true);
  assert.equal(findAICommand('> @ai go').ownLine, true);
  assert.equal(findAICommand('1. @ai go').ownLine, true);
  assert.equal(findAICommand('- milk @ai go').ownLine, false);
});

test('an instruction after text replaces only itself; its line keeps the text before it', () => {
  const line = 'What words I lost, what words I kept, @ai make this line all caps';
  const doc = `Intro\n${line}\nthe dark forgives`;
  const from = 6, to = from + line.length;
  const caps = { insert: '', edits: [{ find: 'What words I lost, what words I kept,', replace: 'WHAT WORDS I LOST, WHAT WORDS I KEPT,' }] };
  assert.equal(applyChanges(doc, planCommand(doc, from, to, caps)), 'Intro\nWHAT WORDS I LOST, WHAT WORDS I KEPT,\nthe dark forgives');
  // An edit that takes the space before @ai along still applies.
  const spaced = { insert: '', edits: [{ find: 'what words I kept, ', replace: 'what I kept ' }] };
  assert.equal(applyChanges(doc, planCommand(doc, from, to, spaced)), 'Intro\nWhat words I lost, what I kept \nthe dark forgives');
  // An answer continues the line, or starts a paragraph below it.
  const answer = (insert) => applyChanges(doc, planCommand(doc, from, to, { insert, edits: [] }));
  assert.equal(answer('and more'), 'Intro\nWhat words I lost, what words I kept, and more\nthe dark forgives');
  assert.equal(answer('\n\nIt means…'), 'Intro\nWhat words I lost, what words I kept,\n\nIt means…\nthe dark forgives');
  // The instruction itself is never edited.
  assert.throws(() => planCommand(doc, from, to, { insert: '', edits: [{ find: 'make this line all caps', replace: 'x' }] }), /not in the note/);
  assert.throws(() => planCommand(doc, from, to, { insert: '', edits: [] }), /did not suggest/);

  // After list or quote marks only, the marks stay for an answer, and the line goes without one.
  const list = 'Fruit:\n- @ai name a fruit\n- pear';
  assert.equal(applyChanges(list, planCommand(list, 7, 25, { insert: 'apple', edits: [] })), 'Fruit:\n- apple\n- pear');
  assert.equal(applyChanges(list, planCommand(list, 7, 25, { insert: '', edits: [{ find: 'pear', replace: 'Pear' }] })), 'Fruit:\n- Pear');
});

test('edits replace text found in the note, nearest first, and refuse what is missing or overlapping', () => {
  const doc = 'Intro.\n\nThe cat sat.\n\n@ai fix\n\nThe cat sat.\n';
  const near = doc.indexOf('@ai');
  const [change] = planEdits(doc, [{ find: 'The cat sat.', replace: 'A cat sat.' }], { near: near + 7 });
  assert.equal(change.from, doc.lastIndexOf('The cat sat.'), 'the occurrence nearest the command wins');

  // Models sometimes reflow whitespace; the edit still lands.
  const reflowed = planEdits('One  line\nwrapped here.', [{ find: 'One line wrapped here.', replace: 'X' }]);
  assert.deepEqual(reflowed, [{ from: 0, to: 23, insert: 'X' }]);

  assert.throws(() => planEdits(doc, [{ find: 'A dog barked.', replace: 'x' }]), /not in the note/);
  assert.throws(() => planEdits('abcdef', [{ find: 'abcd', replace: '1' }, { find: 'cdef', replace: '2' }]), /overlapping/);

  // An empty find appends, separated from the note by a blank line.
  assert.equal(applyChanges('Hello', planEdits('Hello', [{ find: '', replace: 'World' }])), 'Hello\n\nWorld');
  assert.equal(applyChanges('', planEdits('', [{ find: '', replace: 'First' }])), 'First');
  // Text in the kept-out range (the command line) is never edited.
  assert.throws(() => planEdits('@ai fix\nbody', [{ find: '@ai fix', replace: 'x' }], { keepOut: { from: 0, to: 8 } }), /not in the note/);
});

test('a command line is replaced by the insert, or removed with its line break', () => {
  const doc = 'A\n@ai go\nB';
  const from = 2, to = 8;
  assert.equal(applyChanges(doc, [commandLineChange(doc, from, to, 'Answer')]), 'A\nAnswer\nB');
  assert.equal(applyChanges(doc, [commandLineChange(doc, from, to, '')]), 'A\nB');
  const spaced = 'A\n\n@ai go\n\nB';
  assert.equal(applyChanges(spaced, [commandLineChange(spaced, 3, 9, '')]), 'A\n\nB', 'One blank line stays between paragraphs');
  assert.equal(applyChanges('@ai go\n\nB', [commandLineChange('@ai go\n\nB', 0, 6, '')]), 'B');
  const last = 'A\n@ai go';
  assert.equal(applyChanges(last, [commandLineChange(last, 2, 8, '')]), 'A');
});

test('requests carry the note, the instruction and a JSON reply format within the server limits', () => {
  const doc = 'Para one.\n\n@ai rewrite the following paragraph as a haiku\n\nAutumn leaves fall.';
  const lineFrom = doc.indexOf('@ai');
  const request = inlineCommandRequest({ doc, lineFrom, lineTo: doc.indexOf('\n', lineFrom), title: 'Seasons' });
  assert.equal(request.type, 'llm');
  assert.equal(request.responseFormat, 'json');
  assert.match(request.prompt, /line 3 of the note:\n@ai rewrite the following paragraph as a haiku/);
  assert.match(request.context, /Note title: Seasons/);
  assert.ok(request.context.includes(doc));

  // Long notes are sent as whole lines around the command.
  const long = `${'filler line\n'.repeat(12000)}@ai summarize\n${'tail line\n'.repeat(100)}`;
  const at = long.indexOf('@ai');
  const big = inlineCommandRequest({ doc: long, lineFrom: at, lineTo: at + 13 });
  const after = inlineCommandRequest({ doc: 'Cells. @ai explain this', lineFrom: 0, lineTo: 23 });
  assert.match(after.prompt, /line 1 of the note:\n@ai explain this\nIt follows this text on the same line: Cells\./);
  assert.ok(big.context.length < 65536);
  assert.ok(big.context.includes('@ai summarize') && big.context.includes('tail line'));
  assert.ok(NOTE_AI_CONTEXT_LIMIT < 65536);

  const chat = chatRequest({ doc: 'Some text', title: 'T', history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
    message: 'shorten this', selection: 'Some', level: 'medium' });
  assert.equal(chat.level, 'medium');
  assert.deepEqual(chat.messages.map((item) => item.role), ['user', 'assistant']);
  assert.match(chat.prompt, /shorten this[\s\S]*<<<SELECTION\nSome\nSELECTION>>>/);
});

test('chat edits follow the original selection and reject changed or ambiguous targets', () => {
  const doc = 'cat and cat';
  const edits = [{ find: 'cat', replace: 'kitten' }];
  const context = { doc, from: 8, selection: 'cat' };
  const mapping = ChangeSet.of({ from: 0, insert: 'More ' }, doc.length).desc;
  const text = 'More ' + doc;
  assert.equal(applyChanges(text, planChatEdits(text, edits, { ...context, mapping })), 'More cat and kitten');
  assert.throws(() => planChatEdits(doc, edits, { doc }), /several passages/);
  const replaced = ChangeSet.of({ from: 8, to: 11, insert: 'dog' }, doc.length).desc;
  assert.throws(() => planChatEdits('cat and dog', edits, { ...context, mapping: replaced }), /passage changed/);
});

test('long paragraphs and multi-byte chat history fit both the HTTP and model input limits', () => {
  const history = Array.from({ length: 10 }, () => [
    { role: 'user', content: 'Question' }, { role: 'assistant', content: '界'.repeat(15000) }
  ]).flat();
  for (const unit of ['x', '界', '\t', '\u0001']) {
    const doc = 'START ' + unit.repeat(75000);
    const chat = chatRequest({ doc, history, message: 'Explain', selection: 'START' });
    assert.ok(chat.context.includes('START'));
    assert.ok(chat.messages.length < history.length);
    assert.ok(Buffer.byteLength(JSON.stringify(chat)) <= AI_JSON_MAX_BYTES);
    assert.doesNotThrow(() => normalize(chat));
    const line = doc + ' @ai fix';
    const inline = inlineCommandRequest({ doc: line, lineFrom: 0, lineTo: line.length });
    assert.ok(inline.context.includes('@ai fix'));
    assert.doesNotThrow(() => normalize(inline));
  }
});

test('replies are read defensively', () => {
  assert.deepEqual(readAIReply({ insert: 'Text  \n', edits: [{ find: 'a', replace: 'b' }], reply: ' ok ' }),
    { insert: 'Text', reply: 'ok', summary: '', edits: [{ find: 'a', replace: 'b' }] });
  assert.throws(() => readAIReply({ edits: [{ find: 'a', replace: 'b' }, { find: 1 }, null] }), /invalid edit/);
  assert.throws(() => readAIReply(null), /expected format/);
  assert.throws(() => readAIResponse({ finishReason: 'length', data: {} }), /cut short/);
});

test('an excerpt of a long note is recognized, and never starts or ends inside an emoji', () => {
  const short = chatRequest({ doc: 'Some text 😀', history: [], message: 'Explain' });
  assert.equal(readsWholeNote(short, 'Some text 😀'), true);
  for (const padding of ['', 'x']) {
    const doc = padding + '😀'.repeat(60000);
    const long = chatRequest({ doc, history: [{ role: 'user', content: doc }], message: `${padding}${'😀'.repeat(2500)}`, from: 60000 + padding.length, selection: doc.slice(padding.length, 9000) });
    assert.equal(readsWholeNote(long, doc), false);
    for (const text of [long.context, long.prompt, long.label, ...long.messages.map((item) => item.content)]) assert.ok(text.isWellFormed());
  }
});
