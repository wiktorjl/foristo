import assert from 'node:assert/strict';
import test from 'node:test';
import { datedTasks, taskCalendar } from '../src/utils/taskCalendar.mjs';

const idea = (id, label, task) => ({ id, label, task });

test('unfinished dated tasks become all-day events with a reminder', () => {
  const nodes = [idea('a', 'Book hall; ask, twice', { status: 'todo', due_date: '2026-12-31', assignee: 'Ann' }), idea('b', 'Done', { status: 'done', due_date: '2026-12-30' }),
    idea('c', 'No date', { status: 'todo' }), idea('d', 'Plain', null), idea('e', `Zażółć ${'gęślą jaźń '.repeat(12)}`, { due_date: '2027-03-28' })];
  assert.deepEqual(datedTasks(nodes).map(({ id }) => id), ['a', 'e']);
  const text = taskCalendar({ title: 'Fair', product: 'App', nodes, pathOf: () => 'Fair › Venue', now: new Date('2026-12-26T10:20:30.456Z') });
  assert.ok(text.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75));
  const lines = text.replaceAll('\r\n ', '').split('\r\n');
  for (const line of ['DTSTAMP:20261226T102030Z', 'DTSTART;VALUE=DATE:20261231', 'DTEND;VALUE=DATE:20270101', 'SUMMARY:Book hall\\; ask\\, twice (Ann)', 'DESCRIPTION:Fair\\nFair › Venue', 'DTEND;VALUE=DATE:20270329', 'TRIGGER:PT9H']) assert.ok(lines.includes(line), line);
  assert.equal(lines.filter((line) => line === 'BEGIN:VEVENT').length, 2);
  assert.ok(lines.some((line) => line.startsWith('SUMMARY:Zażółć gęślą jaźń gęślą')));
});
