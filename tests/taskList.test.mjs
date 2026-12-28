import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, changeTask, dayLabel, isOverdue, localDay, taskBadge, taskGroups, taskPeople, weekEnd } from '../src/utils/taskList.mjs';

const TODAY = '2026-01-14'; // A Wednesday.
const task = (values) => ({ status: 'todo', priority: null, due_date: null, assignee: null, ...values });

test('days are calendar days, also across months, years and clock changes', () => {
  assert.equal(localDay(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(addDays('2025-12-31', 1), '2026-01-01');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(weekEnd(TODAY), '2026-01-18');
  assert.equal(weekEnd('2026-01-18'), '2026-01-18', 'a Sunday ends its own week');
  assert.deepEqual([TODAY, addDays(TODAY, 1), addDays(TODAY, -1)].map((day) => dayLabel(day, TODAY)), ['Today', 'Tomorrow', 'Yesterday']);
  assert.match(dayLabel('2025-01-14', TODAY), /2025/, 'another year is named');
  assert.doesNotMatch(dayLabel('2026-02-20', TODAY), /2026/);
});

test('tasks are grouped by when they need attention, the most pressing first', () => {
  const nodes = Object.entries({
    late: { due_date: '2026-01-13' }, older: { due_date: '2025-12-01' }, today: { due_date: TODAY }, sunday: { due_date: '2026-01-18' },
    later: { due_date: '2026-01-19' }, undated: {}, done: { status: 'done', due_date: '2025-12-01' }, urgent: { due_date: TODAY, priority: 'urgent' }
  }).map(([id, values]) => ({ id, task: task(values) })).concat({ id: 'idea', task: null }, { id: 'empty', task: { status: null, due_date: null } });
  assert.deepEqual(Object.fromEntries(taskGroups(nodes, TODAY).map(({ id, tasks }) => [id, tasks.map((node) => node.id)])),
    { late: ['older', 'late'], week: ['urgent', 'today', 'sunday'], later: ['later'], undated: ['undated'], finished: ['done'] });
  assert.equal(isOverdue(task({ due_date: TODAY }), TODAY), false, 'a task due today is not late yet');
});

test('a card names what is known of its task', () => {
  assert.equal(taskBadge(null, TODAY), null);
  assert.deepEqual([
    task({ assignee: 'Priya', due_date: '2026-01-15' }), task({ due_date: '2026-01-13' }), task({ status: 'blocked', assignee: 'Tom' }),
    task({ status: 'done', assignee: 'Tom', due_date: '2026-01-01' }), task({ priority: 'urgent' }), task({})
  ].map((value) => { const { text, tone } = taskBadge(value, TODAY); return [text, tone]; }), [
    ['Priya · Tomorrow', 'open'], ['Late: Yesterday', 'late'], ['Blocked · Tom', 'blocked'], ['Done', 'done'], ['! To do', 'open'], ['To do', 'open']]);
});

test('a person or a date makes an idea something to do, and clearing everything makes it no task', () => {
  assert.deepEqual(changeTask(null, { assignee: 'Priya' }), task({ assignee: 'Priya' }));
  assert.equal(changeTask(task({}), { status: null }), null);
  assert.equal(changeTask({ status: null, due_date: '2026-01-01' }, { assignee: 'Priya' }).status, null, 'a status that was removed stays removed');
  assert.deepEqual(taskPeople([{ task: task({ assignee: 'priya' }) }, { task: task({ assignee: 'Priya' }) }, { task: task({ assignee: 'Ana' }) }, { task: null }]), ['Ana', 'priya']);
});
