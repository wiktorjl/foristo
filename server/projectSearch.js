// Finds ideas across every project of one account. Each query names the account,
// so an idea of anyone else is never read, let alone returned.
const { badRequest } = require('../shared/errors.mjs');
const { isTaskDueDate, TASK_PRIORITIES, TASK_STATUSES } = require('../shared/tasks.mjs');

const MAX_WORDS = 24;
const MAX_PAGE = 50;
const LISTED_PROJECTS = 50;
const LONGEST_PATH = 30;

// A condition that every row containing one of the texts meets, so that SQLite
// narrows the candidates without moving every note into JavaScript. Its LIKE
// folds ASCII case only, while callers compare with full Unicode lowercasing.
// For ASCII text the two can differ only through U+0130 (İ) and U+212A (Kelvin
// sign), which lowercase to ASCII "i" and "k"; rows holding either are kept when
// a text has such a letter. Other text is not narrowed: null.
function mightContain(texts, columns) {
  if (!texts.length || texts.some((text) => !text || /[^\u0001-\u007f]/.test(text))) return null;
  // LIKE compares in place; lower() would copy every note. Wildcards are escaped.
  const patterns = texts.map((text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`);
  const folded = texts.some((text) => /[ik]/.test(text)) ? ['\u0130', '\u212a'] : [];
  return {
    sql: `(${columns.flatMap((column) => [...patterns.map(() => `${column} LIKE ? ESCAPE '\\'`), ...folded.map(() => `instr(${column}, ?) > 0`)]).join(' OR ')})`,
    values: columns.flatMap(() => [...patterns, ...folded]),
  };
}

const TASK = ['status', 'priority', 'due_date', 'assignee'].map((field) => `json_extract(n.task, '$.${field}')`);
const [STATUS, PRIORITY, DUE, ASSIGNEE] = TASK;
const present = (sql) => (value) => ({ sql: `(${sql}) IS ${value ? 'NOT ' : ''}NULL`, values: [] });
const flag = (check) => ({ valid: (value) => typeof value === 'boolean', check });
const date = (sql) => ({ valid: isTaskDueDate, check: (value) => ({ sql, values: [value] }) });
const choices = (all, column) => ({ valid: (value) => Array.isArray(value) && value.length > 0 && value.length <= all.length && value.every((item) => all.includes(item)),
  check: (value) => ({ sql: `${column} IN (${value.map(() => '?').join(', ')})`, values: value }) });
// The same meaning as the filters Lena uses within one project.
const FILTERS = {
  starred: flag((value) => ({ sql: 'n.is_starred = ?', values: [Number(value)] })),
  hasNote: flag((value) => ({ sql: `trim(n.description, char(9, 10, 13, 32)) ${value ? '<>' : '='} ''`, values: [] })),
  hasTask: flag(present(`COALESCE(${TASK.join(', ')})`)),
  hasAssignee: flag(present(ASSIGNEE)),
  hasDueDate: flag(present(DUE)),
  taskStatus: choices(TASK_STATUSES, STATUS),
  taskPriority: choices(TASK_PRIORITIES, PRIORITY),
  // Compared in JavaScript below, where every alphabet has letter case.
  assignee: { valid: (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 120, check: () => present(ASSIGNEE)(true) },
  dueAfter: date(`${DUE} >= ?`),
  dueBefore: date(`${DUE} < ?`),
  updatedAfter: date('n.updated_at >= ?'),
  updatedBefore: date('n.updated_at < ?'),
};

function readInput({ words = [], filters = {}, limit = 20, offset = 0 }) {
  if (!Array.isArray(words) || words.length > MAX_WORDS || words.some((word) => typeof word !== 'string' || !word || word.length > 512)) {
    throw badRequest(`words must be an array of at most ${MAX_WORDS} words.`);
  }
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) throw badRequest('filters must be an object.');
  for (const [name, value] of Object.entries(filters)) {
    if (!Object.hasOwn(FILTERS, name)) throw badRequest(`Unknown filter “${name.slice(0, 80)}”. Use ${Object.keys(FILTERS).join(', ')}.`);
    if (!FILTERS[name].valid(value)) throw badRequest(`The filter ${name} has a value that is not supported.`);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw badRequest(`limit must be from 1 to ${MAX_PAGE}.`);
  if (!Number.isSafeInteger(offset) || offset < 0) throw badRequest('offset must be 0 or more.');
  return { words: [...new Set(words.map((word) => word.toLowerCase()))], filters, limit, offset };
}

// Text around a match, on one line and without half an emoji at either end.
function excerpt(text, words) {
  const lower = text.toLowerCase();
  const at = [...words].sort((a, b) => b.length - a.length).map((word) => lower.indexOf(word)).find((index) => index >= 0);
  if (at === undefined) return '';
  const start = Math.max(0, at - 80);
  const part = text.slice(start, at + 160).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').replace(/\s+/g, ' ').trim();
  return `${start ? '…' : ''}${part}${at + 160 < text.length ? '…' : ''}`;
}

// The names of the ideas above one, outermost first.
function ideaPath(db) {
  const above = db.prepare(`WITH RECURSIVE up(id, level) AS (SELECT ?, 0 UNION ALL
      SELECT e.source_node_id, up.level + 1 FROM up JOIN edges e ON e.target_node_id = up.id AND e.kind = 'hierarchy' WHERE up.level < ${LONGEST_PATH})
    SELECT n.label FROM up JOIN nodes n ON n.id = up.id WHERE up.level > 0 ORDER BY up.level DESC`);
  return (id) => above.all(id).map((item) => item.label);
}

// Ideas with all of the words, or, when none has them all, with some of them;
// `match` says which. Names count for more than notes, then the latest edit
// decides. Without words: everything the filters keep, the latest edit first.
function searchProjects(db, userId, input) {
  const { words, filters, limit, offset } = readInput(input);
  const conditions = Object.entries(filters).map(([name, value]) => FILTERS[name].check(value));
  const narrowed = mightContain(words, ['n.label', 'n.description']);
  if (narrowed) conditions.push(narrowed);
  const assignee = filters.assignee?.trim().toLowerCase();
  // Without words the notes are not needed to choose, so they are not read.
  const rows = db.prepare(`SELECT n.id, n.map_id, n.label, ${words.length ? 'n.description' : "'' AS description"}, ${ASSIGNEE} AS assignee, n.updated_at
    FROM nodes n JOIN maps m ON m.id = n.map_id
    WHERE m.user_id = ? AND m.import_state = 'ready' ${conditions.map(({ sql }) => `AND ${sql}`).join(' ')}`).iterate(userId, ...conditions.flatMap(({ values }) => values));
  let found = [];
  for (const row of rows) {
    if (assignee && !String(row.assignee).toLowerCase().includes(assignee)) continue;
    const label = row.label.toLowerCase();
    const note = row.description.toLowerCase();
    const named = words.filter((word) => label.includes(word)).length;
    const matched = words.filter((word) => label.includes(word) || note.includes(word)).length;
    if (words.length && !matched) continue;
    found.push({ id: row.id, mapId: row.map_id, matched, named, updated: row.updated_at });
  }
  const complete = found.filter((item) => item.matched === words.length);
  const match = !words.length || !found.length ? undefined : complete.length ? 'all' : 'any';
  if (complete.length) found = complete;
  // Sorted here: SQLite would copy every note to sort the rows.
  found.sort((a, b) => b.matched - a.matched || b.named - a.named || (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : a.id < b.id ? -1 : 1));

  const counts = new Map();
  for (const { mapId } of found) counts.set(mapId, (counts.get(mapId) || 0) + 1);
  const title = db.prepare('SELECT title FROM maps WHERE id = ? AND user_id = ?');
  const read = db.prepare('SELECT id, map_id, label, description, is_starred, task, updated_at FROM nodes WHERE id = ?');
  const path = ideaPath(db);
  return {
    match, total: found.length, projectCount: counts.size,
    projects: [...counts].sort((a, b) => b[1] - a[1]).slice(0, LISTED_PROJECTS).map(([id, count]) => ({ id, title: title.get(id, userId).title, count })),
    // Not named nodes: these are summaries, not whole ideas.
    matches: found.slice(offset, offset + limit).map(({ id }) => {
      const node = read.get(id);
      return { id, map_id: node.map_id, map_title: title.get(node.map_id, userId).title, label: node.label, path: path(id),
        note_length: node.description.length, snippet: excerpt(node.description, words), is_starred: node.is_starred,
        task: node.task ? JSON.parse(node.task) : null, updated_at: node.updated_at };
    }),
  };
}

module.exports = { ideaPath, mightContain, searchProjects };
