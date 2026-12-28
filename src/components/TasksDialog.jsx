import { useId, useMemo, useRef, useState } from 'react';
import { CalendarPlus, ChevronDown, ListChecks, X } from 'lucide-react';
import { isHierarchy } from '../../shared/hierarchy.mjs';
import { TASK_STATUSES, TASK_STATUS_LABELS } from '../../shared/tasks.mjs';
import { changeTask, dayLabel, isOverdue, taskGroups, taskPeople } from '../utils/taskList.mjs';
import { brand } from '../../shared/branding.mjs';
import { fileName, saveFile } from '../utils/saveFile';
import { datedTasks, taskCalendar } from '../utils/taskCalendar.mjs';
import useDialogFocus from '../utils/useDialogFocus';
import useToday from '../utils/useToday';
import './Tasks.css';

const EVERYONE = 'all', NOBODY = 'none';

// Every task of the open project, by when it needs attention: what is late, due
// this week, later, without a date, and finished.
export default function TasksDialog({ map, nodes, edges, onUpdateNode, onOpenIdea, onClose }) {
  const id = useId();
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const today = useToday();
  const [person, setPerson] = useState(EVERYONE);
  // The state each task was listed in: changing it here leaves the task in its
  // place, so a wrong choice can be put right, until the list is opened again.
  const [listed] = useState(() => new Map());
  useDialogFocus(true, dialogRef, onClose, closeRef);

  const people = useMemo(() => taskPeople(nodes), [nodes]);
  // The last task of the chosen person may have been given to someone else.
  const chosen = person.startsWith('person:') && !people.some((name) => `person:${name.toLowerCase()}` === person) ? EVERYONE : person;
  const groups = useMemo(() => {
    const wanted = nodes.filter(({ task }) => chosen === EVERYONE || (chosen === NOBODY ? !task?.assignee : `person:${task?.assignee?.toLowerCase()}` === chosen));
    const now = taskGroups(wanted, today);
    const placed = wanted.map((node) => (listed.has(node.id) && node.task ? { ...node, task: { ...node.task, status: listed.get(node.id) } } : node));
    const current = new Map(nodes.map((node) => [node.id, node]));
    return taskGroups(placed, today).map((group, index) => ({ ...group, count: now[index].tasks.length, tasks: group.tasks.map((node) => current.get(node.id)) }));
  }, [nodes, chosen, today, listed]);
  const paths = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const parents = new Map(edges.filter(isHierarchy).map((edge) => [edge.target_node_id, edge.source_node_id]));
    return (nodeId) => {
      const path = [];
      for (let parent = parents.get(nodeId); byId.has(parent) && path.length < 30; parent = parents.get(parent)) path.unshift(byId.get(parent).label);
      return path.join(' › ');
    };
  }, [nodes, edges]);
  const count = groups.reduce((sum, group) => sum + group.tasks.length, 0);
  const [late, week] = groups;

  const dated = datedTasks(groups.flatMap((group) => group.tasks));
  const saveCalendar = () => saveFile(new Blob([taskCalendar({ title: map.title, product: brand.name, nodes: dated, pathOf: paths })], { type: 'text/calendar' }), fileName(map.title, 'ics'));

  const row = (node) => {
    const { task } = node;
    const path = paths(node.id);
    return <li key={node.id} className={`task-row${task.status === 'done' || task.status === 'canceled' ? ' finished' : ''}`}>
      <button type="button" className="task-open" onClick={() => onOpenIdea(node.id)}>
        <span className="task-name">{node.label}</span>
        {path && <small>{path}</small>}
      </button>
      <span className="task-person">{task.assignee || <span className="task-nobody">Nobody</span>}</span>
      <span className={`task-due${isOverdue(task, today) ? ' late' : ''}`}>{task.due_date ? <time dateTime={task.due_date}>{dayLabel(task.due_date, today)}</time> : 'No date'}</span>
      <select value={task.status || ''} aria-label={`Status of ${node.label}`} onChange={(event) => {
        if (!listed.has(node.id)) listed.set(node.id, task.status);
        // Never null here: that could leave nothing of the task, and its row would go.
        onUpdateNode(node.id, { task: changeTask(task, { status: event.target.value }) });
      }}>
        {!task.status && <option value="" disabled>No status</option>}
        {TASK_STATUSES.map((status) => <option key={status} value={status}>{TASK_STATUS_LABELS[status]}</option>)}
      </select>
    </li>;
  };

  return <div className="confirm-modal-backdrop" onClick={onClose}>
    <div ref={dialogRef} className="confirm-modal tasks-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}
      onClick={(event) => event.stopPropagation()}>
      <header className="tasks-header">
        <h2 id={`${id}-title`} className="confirm-modal-title"><ListChecks size={20} aria-hidden="true" />Tasks</h2>
        <button ref={closeRef} type="button" className="tasks-close" aria-label="Close tasks" onClick={onClose}><X size={18} /></button>
        <p>{map.title}</p>
      </header>
      <div className="tasks-toolbar">
        <p role="status">{late.count} late · {week.count} due this week</p>
        {people.length > 0 && <label>Person <select value={chosen} onChange={(event) => setPerson(event.target.value)}>
          <option value={EVERYONE}>Everyone</option>
          {people.map((name) => <option key={name} value={`person:${name.toLowerCase()}`}>{name}</option>)}
          <option value={NOBODY}>Nobody yet</option>
        </select></label>}
        {dated.length > 0 && <button type="button" className="tasks-calendar" onClick={saveCalendar}
          title="Downloads a calendar file with these dated tasks, to open in your calendar. It reminds you at 9:00 on the day."><CalendarPlus size={15} aria-hidden="true" />Reminders in calendar</button>}
      </div>
      <div className="tasks-body">
        {groups.map((group) => {
          const heading = `${id}-${group.id}`;
          if (group.id === 'finished') return group.tasks.length > 0 && <details key={group.id} className="tasks-group finished">
            <summary><ChevronDown size={15} aria-hidden="true" />{group.label} ({group.tasks.length})</summary>
            <ul>{group.tasks.map(row)}</ul>
          </details>;
          // The two questions this list answers get an answer even if it is none.
          if (!group.tasks.length && (!count || !['late', 'week'].includes(group.id))) return null;
          return <section key={group.id} className={`tasks-group ${group.id}`} aria-labelledby={heading}>
            <h3 id={heading}>{group.label} ({group.tasks.length})</h3>
            {group.tasks.length ? <ul>{group.tasks.map(row)}</ul> : <p className="tasks-none">{group.id === 'late' ? 'Nothing is late.' : 'Nothing is due this week.'}</p>}
          </section>;
        })}
        {!count && <p className="tasks-empty">{chosen === EVERYONE
          ? 'No tasks yet. Open an idea’s details and choose Task to give it a person, a date and a status.'
          : 'No tasks match.'}</p>}
      </div>
    </div>
  </div>;
}
