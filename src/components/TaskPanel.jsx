import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ListChecks } from 'lucide-react';
import { MAX_ASSIGNEE_LENGTH, TASK_PRIORITIES, TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS } from '../../shared/tasks.mjs';
import { changeTask, dayLabel, isOverdue, isTask, taskPeople } from '../utils/taskList.mjs';
import useToday from '../utils/useToday';
import './Tasks.css';

// The Task tab of an idea: what state it is in, who does it and by when.
export default function TaskPanel({ node, nodes, onUpdateNode, onOpenTasks }) {
  const id = useId();
  const today = useToday();
  const task = isTask(node) ? node.task : null;
  const people = useMemo(() => taskPeople(nodes), [nodes]);
  // Typing in one field is one step to undo.
  const groupRef = useRef(null);
  const startGroup = () => { groupRef.current = Symbol('task'); };
  const update = (patch) => onUpdateNode(node.id, { task: changeTask(task, patch) }, groupRef.current);

  // What is typed, with a space at the end that the saved name does not have.
  const [person, setPerson] = useState(task?.assignee || '');
  const saved = task?.assignee || '';
  useEffect(() => { setPerson((typed) => (typed.trim() === saved ? typed : saved)); }, [saved]);

  return <div className="task-panel">
    <p className="task-intro">{task ? 'The map shows this on the idea’s card.' : 'Give this idea a status, a person or a date to track it as a task.'}</p>
    <div className="task-fields">
      <label htmlFor={`${id}-status`}>Status</label>
      <select id={`${id}-status`} value={task?.status || ''} onFocus={startGroup} onChange={(event) => update({ status: event.target.value || null })}>
        <option value="">{task ? 'No status' : 'Not a task'}</option>
        {TASK_STATUSES.map((status) => <option key={status} value={status}>{TASK_STATUS_LABELS[status]}</option>)}
      </select>
      <label htmlFor={`${id}-person`}>Person</label>
      <input id={`${id}-person`} type="text" value={person} maxLength={MAX_ASSIGNEE_LENGTH} list={`${id}-people`} autoComplete="off"
        placeholder="Who does it?" onFocus={startGroup} onChange={(event) => {
          setPerson(event.target.value);
          const assignee = event.target.value.trim() || null;
          if (assignee !== (saved || null)) update({ assignee });
        }} />
      <datalist id={`${id}-people`}>{people.map((name) => <option key={name} value={name} />)}</datalist>
      <label htmlFor={`${id}-due`}>Due date</label>
      <div>
        <input id={`${id}-due`} type="date" value={task?.due_date || ''} aria-describedby={`${id}-late`} onFocus={startGroup}
          onChange={(event) => update({ due_date: event.target.value || null })} />
        <span id={`${id}-late`} className="task-late">{isOverdue(task, today) ? `Late: ${dayLabel(task.due_date, today)}` : ''}</span>
      </div>
      <label htmlFor={`${id}-priority`}>Priority</label>
      <select id={`${id}-priority`} value={task?.priority || ''} onFocus={startGroup} onChange={(event) => update({ priority: event.target.value || null })}>
        <option value="">None</option>
        {TASK_PRIORITIES.map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}
      </select>
    </div>
    <div className="task-panel-actions">
      <button type="button" className="task-secondary" onClick={onOpenTasks}><ListChecks size={15} aria-hidden="true" />All tasks in this project</button>
      {task && <button type="button" className="task-secondary" onClick={() => { startGroup(); onUpdateNode(node.id, { task: null }, groupRef.current); }}>Remove task</button>}
    </div>
  </div>;
}
