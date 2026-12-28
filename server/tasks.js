const { addColumnIfMissing } = require('./schema');
const { normalizeTask } = require('../shared/tasks.mjs');

function initialize(db) {
  addColumnIfMissing(db, 'nodes', 'task', 'TEXT CHECK (task IS NULL OR json_valid(task))');
}

function serialize(value, previous = null) {
  if (value === undefined) return previous;
  const task = normalizeTask(value);
  return task === null ? null : JSON.stringify(task);
}

module.exports = { initialize, serialize };
