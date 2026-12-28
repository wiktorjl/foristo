import { badRequest } from './errors.mjs';

export const TASK_STATUSES = Object.freeze(['todo', 'in_progress', 'blocked', 'done', 'canceled']);
export const TASK_PRIORITIES = Object.freeze(['low', 'medium', 'high', 'urgent']);
export const TASK_STATUS_LABELS = Object.freeze({ todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done', canceled: 'Canceled' });
export const TASK_PRIORITY_LABELS = Object.freeze({ low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' });
export const MAX_ASSIGNEE_LENGTH = 120;
const FIELDS = ['status', 'priority', 'due_date', 'assignee'];

function invalid(message) {
  throw badRequest(message);
}

// Calendar arithmetic avoids Date's rollover, year 0–99 special case, and
// conversions that can display yesterday in a different timezone.
export function isTaskDueDate(value) {
  if (typeof value !== 'string' || value.length !== 10 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

// A task is one complete value, matching the node queue's replacement semantics.
// Person labels never resolve to accounts or grant access to the owning map.
export function normalizeTask(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid('task must be an object, or null to remove task information.');
  }
  for (const key of Object.keys(value)) {
    if (!FIELDS.includes(key)) invalid(`Unknown task field “${key}”. Use status, priority, due_date and assignee; task references are not supported.`);
  }
  const { status = null, priority = null, due_date = null, assignee = null } = value;
  if (status !== null && !TASK_STATUSES.includes(status)) {
    invalid(`task.status must be null or one of: ${TASK_STATUSES.join(', ')}.`);
  }
  if (priority !== null && !TASK_PRIORITIES.includes(priority)) {
    invalid(`task.priority must be null or one of: ${TASK_PRIORITIES.join(', ')}.`);
  }
  if (due_date !== null && !isTaskDueDate(due_date)) {
    invalid('task.due_date must be null or a real calendar date in YYYY-MM-DD format (years 0001–9999), without a time or timezone.');
  }
  if (assignee !== null && (typeof assignee !== 'string' || !assignee.trim() ||
      assignee.trim().length > MAX_ASSIGNEE_LENGTH || /[\u0000-\u001f\u007f-\u009f]/u.test(assignee))) {
    invalid(`task.assignee must be null or a person label of 1–${MAX_ASSIGNEE_LENGTH} characters without control characters; account and map references are not supported.`);
  }
  return { status, priority, due_date, assignee: assignee === null ? null : assignee.trim() };
}
