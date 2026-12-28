import { TASK_STATUS_LABELS } from '../../shared/tasks.mjs';

// Due dates are calendar days without a timezone (YYYY-MM-DD), so "today" is the
// day on this device, and days are compared as text.
export function localDay(date = new Date()) {
  const pad = (value, length) => String(value).padStart(length, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

// A day at noon, so that no change of clocks can turn it into the day before.
const dayDate = (day) => new Date(`${day}T12:00:00`);

export function addDays(day, count) {
  const date = dayDate(day);
  date.setDate(date.getDate() + count);
  return localDay(date);
}

/** The Sunday that ends the week of a day. */
export const weekEnd = (day) => addDays(day, (7 - dayDate(day).getDay()) % 7);

export const isTask = (node) => Boolean(node.task && Object.values(node.task).some((value) => value !== null && value !== undefined));
export const isFinished = (task) => task?.status === 'done' || task?.status === 'canceled';
export const isOverdue = (task, today) => Boolean(task?.due_date && !isFinished(task) && task.due_date < today);

/** A due date as people read it, with the year only when it is another one. */
export function dayLabel(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  return dayDate(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) });
}

/** What a card says about its task: { text, tone, title }, or null without one. */
export function taskBadge(task, today) {
  if (!task || !isTask({ task })) return null;
  const finished = isFinished(task), overdue = isOverdue(task, today);
  const status = task.status ? TASK_STATUS_LABELS[task.status] : null;
  const due = task.due_date && dayLabel(task.due_date, today);
  // "To do" goes without saying beside a person or a date.
  const parts = finished ? [status] : [task.status === 'todo' && (task.assignee || due) ? null : status, task.assignee, due && (overdue ? `Late: ${due}` : due)];
  const priority = task.priority && !finished && ['high', 'urgent'].includes(task.priority) ? '!' : null;
  return {
    text: [priority, parts.filter(Boolean).join(' · ') || (task.priority ? `${task.priority} priority` : 'Task')].filter(Boolean).join(' '),
    tone: finished ? 'done' : overdue ? 'late' : task.status === 'blocked' ? 'blocked' : 'open',
    title: ['Task', status, task.assignee, task.due_date && `due ${task.due_date}${overdue ? ', late' : ''}`, task.priority && `${task.priority} priority`].filter(Boolean).join(' · ')
  };
}

const PRIORITY = { urgent: 0, high: 1, medium: 2, low: 3 };
const byDue = (a, b) => (a.task.due_date || '9999-99-99').localeCompare(b.task.due_date || '9999-99-99')
  || (PRIORITY[a.task.priority] ?? 4) - (PRIORITY[b.task.priority] ?? 4);

/** A project's tasks by when they need attention, the soonest first. */
export function taskGroups(nodes, today) {
  const sunday = weekEnd(today);
  const groups = [
    { id: 'late', label: 'Late', tasks: [] },
    { id: 'week', label: 'Due this week', tasks: [] },
    { id: 'later', label: 'Later', tasks: [] },
    { id: 'undated', label: 'No due date', tasks: [] },
    { id: 'finished', label: 'Finished', tasks: [] }
  ];
  for (const node of nodes) {
    if (!isTask(node)) continue;
    const { due_date: due } = node.task;
    const group = isFinished(node.task) ? 4 : !due ? 3 : due < today ? 0 : due <= sunday ? 1 : 2;
    groups[group].tasks.push(node);
  }
  for (const group of groups) group.tasks.sort(byDue);
  return groups;
}

/** The people tasks name, once each, in alphabetical order. */
export function taskPeople(nodes) {
  const people = new Map();
  for (const { task } of nodes) if (task?.assignee && !people.has(task.assignee.toLowerCase())) people.set(task.assignee.toLowerCase(), task.assignee);
  return [...people.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * A task after changing some fields, or null once nothing is left of it. An idea
 * that gets a person or a date becomes something to do.
 */
export function changeTask(task, patch) {
  const next = { status: null, priority: null, due_date: null, assignee: null, ...task, ...patch };
  if (!Object.values(next).some((value) => value !== null)) return null;
  if (!task && next.status === null) next.status = 'todo';
  return next;
}
