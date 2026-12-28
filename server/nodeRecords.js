const { IDEA_INSERT_FIELDS, IDEA_UPDATE_FIELDS, storedIdea } = require('../shared/ideaFields.mjs');
const cache = new WeakMap();

function nodeStatements(db) {
  if (cache.has(db)) return cache.get(db);
  const insertSql = `INSERT INTO nodes (${IDEA_INSERT_FIELDS.join(', ')}) VALUES (${IDEA_INSERT_FIELDS.map(() => '?').join(', ')})`;
  const insert = db.prepare(insertSql);
  const upsert = db.prepare(`${insertSql} ON CONFLICT(id) DO UPDATE SET ${IDEA_UPDATE_FIELDS.map((key) => `${key} = excluded.${key}`).join(', ')} WHERE nodes.map_id = excluded.map_id`);
  const restoreFields = [...IDEA_UPDATE_FIELDS.filter((key) => !['x', 'y'].includes(key)), 'created_at'];
  const restore = db.prepare(`${insertSql} ON CONFLICT(id) DO UPDATE SET ${restoreFields.map((key) => `${key} = excluded.${key}`).join(', ')} WHERE nodes.map_id = excluded.map_id`);
  const update = db.prepare(`UPDATE nodes SET ${IDEA_UPDATE_FIELDS.map((key) => `${key} = ?`).join(', ')} WHERE id = ? AND map_id = ?`);
  const values = (input, fields) => {
    const row = storedIdea(input);
    return fields.map((key) => row[key]);
  };
  const statements = {
    insert: (input) => insert.run(...values(input, IDEA_INSERT_FIELDS)),
    upsert: (input) => upsert.run(...values(input, IDEA_INSERT_FIELDS)),
    restore: (input) => restore.run(...values(input, IDEA_INSERT_FIELDS)),
    update: (input) => update.run(...values(input, IDEA_UPDATE_FIELDS), input.id, input.map_id)
  };
  cache.set(db, statements);
  return statements;
}

module.exports = { nodeStatements };
