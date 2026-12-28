import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { normalizeTask, isTaskDueDate, TASK_STATUSES, TASK_PRIORITIES } from '../shared/tasks.mjs';
import { nodeContentUndo } from '../src/utils/nodeContentUndo.mjs';
import { createNodeSaveQueue } from '../src/utils/nodeSaveQueue.mjs';

const empty = { status: null, priority: null, due_date: null, assignee: null };

test('task presence, unset fields, enum values and private person labels are explicit', () => {
  assert.equal(normalizeTask(null), null);
  assert.deepEqual(normalizeTask({}), empty);
  assert.deepEqual(normalizeTask(empty), empty);
  for (const status of TASK_STATUSES) for (const priority of TASK_PRIORITIES) {
    assert.deepEqual(normalizeTask({ status, priority }), { ...empty, status, priority });
  }
  assert.equal(normalizeTask({ assignee: '  Zoë 李  ' }).assignee, 'Zoë 李');
  assert.equal(normalizeTask({ assignee: 'x'.repeat(120) }).assignee.length, 120);
  for (const value of [undefined, false, true, 0, 'todo', [], [{}]]) {
    assert.throws(() => normalizeTask(value), { status: 400, message: /task must be an object/ });
  }
  for (const [field, values] of Object.entries({
    status: ['', 'TODO', 'complete', 1, false, [], {}],
    priority: ['', 'normal', 'HIGH', 0, true, [], {}],
    assignee: ['', '   ', 'x'.repeat(121), '\nSam', 'Sam\u0000', 'Sam\u0085', 123, [], { user_id: 'user-other' }]
  })) for (const value of values) {
    assert.throws(() => normalizeTask({ [field]: value }), { status: 400, message: new RegExp(`task\\.${field}`) });
  }
  for (const key of ['id', 'map_id', 'node_id', 'assignee_id', 'user_id', 'start_date', 'dependencies', '__proto__']) {
    assert.throws(() => normalizeTask(JSON.parse(`{"${key}":"foreign-id"}`)), { status: 400, message: /Unknown task field/ });
  }
});

test('due dates validate real Gregorian days and retain the same date in every timezone', () => {
  const valid = ['0001-01-01', '0099-12-31', '2000-02-29', '2024-02-29', '2026-03-08', '2026-11-01', '9999-12-31'];
  for (const value of valid) {
    assert.ok(isTaskDueDate(value), value);
    assert.equal(normalizeTask({ due_date: value }).due_date, value);
  }
  for (const value of ['', '0000-01-01', '10000-01-01', '1900-02-29', '2100-02-29', '2026-02-29',
    '2026-04-31', '2026-00-01', '2026-13-01', '2026-01-00', '2026-01-32', '2026-1-01', '26-01-01',
    '2026-01-01 ', '2026-01-01\n', ' 2026-01-01', '2026-01-01T00:00:00Z', '2026-01-01T12:00:00-08:00', 20260101, true, {}]) {
    assert.equal(isTaskDueDate(value), false, JSON.stringify(value));
    assert.throws(() => normalizeTask({ due_date: value }), { status: 400, message: /task\.due_date.*YYYY-MM-DD/ });
  }
  const url = new URL('../shared/tasks.mjs', import.meta.url).href;
  for (const TZ of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
    const result = execFileSync(process.execPath, ['--input-type=module', '-e',
      `import { normalizeTask } from ${JSON.stringify(url)}; process.stdout.write(JSON.stringify(${JSON.stringify(valid)}.map(due_date => normalizeTask({ due_date }).due_date)));`
    ], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(result), valid, TZ);
  }
});

test('task conversion, removal and edits use independent complete undo/redo snapshots', () => {
  const task = normalizeTask({ status: 'todo', priority: 'high', assignee: 'Sam', due_date: '2026-11-01' });
  const conversion = nodeContentUndo({ id: 'legacy' }, { task });
  assert.deepEqual(conversion.beforePatch, { task: null });
  assert.deepEqual(conversion.afterPatch, { task });
  assert.equal(nodeContentUndo({ task }, { task: { ...task } }), null);
  assert.equal(nodeContentUndo({}, { task: null }), null);
  const removal = nodeContentUndo({ task }, { task: null });
  task.assignee = 'Changed later';
  assert.equal(conversion.afterPatch.task.assignee, 'Sam');
  assert.equal(removal.beforePatch.task.assignee, 'Sam');
  assert.deepEqual(removal.afterPatch, { task: null });
  const edit = nodeContentUndo({ task: removal.beforePatch.task }, { task: { ...task, status: 'done' } });
  assert.equal(edit.beforePatch.task.status, 'todo');
  assert.equal(edit.afterPatch.task.status, 'done');
});

test('a failed in-flight task save retains newer complete edits, removal, and undo/redo on retry', async (t) => {
  const task = normalizeTask({ status: 'todo', due_date: '2026-11-01', assignee: 'Sam' });
  const newer = { ...task, status: 'done', priority: 'urgent' };
  let fail;
  let state;
  const writes = [];
  const queue = createNodeSaveQueue({ delay: 60_000, onChange: (value) => { state = value; },
    save: async (_map, _node, patch, options) => {
      writes.push({ patch, options });
      if (writes.length === 1) await new Promise((_, reject) => { fail = reject; });
    } });
  t.after(() => queue.clear());
  queue.enqueue('map', 'node', { task });
  const pending = queue.flushAll();
  queue.enqueue('map', 'node', { task: newer, description: 'Keep these notes' });
  assert.deepEqual(queue.overlay({ id: 'node', task: null }).task, newer);
  fail(new Error('offline'));
  assert.equal(await pending, false);
  assert.equal(state.node.status, 'error');
  assert.deepEqual(queue.overlay({ id: 'node' }).task, newer);
  assert.equal(await queue.flushAll(), true);
  assert.deepEqual(writes[1].patch, { task: newer, description: 'Keep these notes' });

  queue.enqueue('map', 'node', { task: null });
  await queue.flushAll();
  queue.enqueue('map', 'node', { task: newer }, { reuseVersion: true });
  await queue.flushAll();
  queue.enqueue('map', 'node', { task: null }, { reuseVersion: true });
  await queue.flushAll();
  assert.deepEqual(writes.slice(2), [
    { patch: { task: null }, options: {} },
    { patch: { task: newer }, options: { reuseVersion: true } },
    { patch: { task: null }, options: { reuseVersion: true } }
  ]);
  assert.equal(queue.hasPending(), false);
});
