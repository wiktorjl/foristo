import { addDays, isFinished } from './taskList.mjs';

const escaped = (text) => String(text).replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');

// A line of a calendar file holds 75 bytes; the rest goes on lines that start
// with a space. Characters are never cut in two.
function folded(line) {
  const encoder = new TextEncoder();
  const lines = [''];
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 74) { lines.push(' '); size = 1; }
    lines[lines.length - 1] += character;
    size += bytes;
  }
  return lines.join('\r\n');
}

/** The unfinished tasks with a date, which a calendar can remind of. */
export const datedTasks = (nodes) => nodes.filter(({ task }) => task?.due_date && !isFinished(task));

/**
 * A calendar file (iCalendar, RFC 5545) with an all-day event for each of these
 * tasks and a reminder at 9 in the morning. An idea keeps its event's id, so
 * most calendars update the event when the file is opened again.
 */
export function taskCalendar({ title, product, nodes, pathOf = () => '', now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const day = (value) => value.replaceAll('-', '');
  const events = datedTasks(nodes).flatMap((node) => {
    const { due_date: due, assignee } = node.task;
    const about = [title, pathOf(node.id)].filter(Boolean).join('\n');
    return ['BEGIN:VEVENT', `UID:${node.id}@tasks`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(due)}`, `DTEND;VALUE=DATE:${day(addDays(due, 1))}`,
      `SUMMARY:${escaped(assignee ? `${node.label} (${assignee})` : node.label)}`, `DESCRIPTION:${escaped(about)}`, 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escaped(node.label)}`, 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT'];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${escaped(product)}//Tasks//EN`, `X-WR-CALNAME:${escaped(title)}`, ...events, 'END:VCALENDAR', '']
    .map(folded).join('\r\n');
}
