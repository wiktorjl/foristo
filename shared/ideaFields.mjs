import { nodeColor, normalizeNodeColor, nodeFormatting, creationTime } from './formatting.mjs';
import { nodeSize } from './nodeSize.mjs';
import { normalizeTask } from './tasks.mjs';
import { nodeStyle } from './nodeStyle.mjs';
import { ideaGroups } from './ideaGroups.mjs';
import { badRequest } from './errors.mjs';

export const MAX_IDEA_LABEL_LENGTH = 512;
// An idea's description is a whole Markdown note.
export const MAX_IDEA_DESCRIPTION_LENGTH = 2_000_000;
const invalid = (message) => { throw badRequest(message); };
const text = (name, max) => (value) => typeof value === 'string' && value.length <= max ? value : invalid(`${name} must be text of at most ${max} characters.`);
const flag = (value) => [0, 1, false, true].includes(value) ? Number(value) : invalid('Idea flags must be booleans.');
const finite = (value) => typeof value === 'number' && Number.isFinite(value) ? value : invalid('Idea positions must be finite coordinates.');
const array = (value) => Array.isArray(value) ? value : invalid('Idea attachments and images must be arrays.');
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : invalid('Attachment labels must be an object.');

/** @typedef {{name: string, column: string, default?: any, history?: boolean, mutable?: boolean, undo?: boolean, json?: boolean, export?: string, validate?: (value: any, previous?: any) => any}} IdeaField */
/** @type {ReadonlyArray<Readonly<IdeaField>>} */
export const IDEA_FIELDS = Object.freeze([
  { name: 'id', column: 'TEXT PRIMARY KEY', mutable: false, export: 'id' },
  { name: 'map_id', column: 'TEXT NOT NULL REFERENCES maps(id) ON DELETE CASCADE', mutable: false },
  { name: 'label', column: 'TEXT NOT NULL', default: '', export: 'text', validate: text('Idea label', MAX_IDEA_LABEL_LENGTH) },
  { name: 'description', column: "TEXT NOT NULL DEFAULT ''", default: '', export: 'note', validate: text('Idea notes', MAX_IDEA_DESCRIPTION_LENGTH) },
  { name: 'is_starred', column: 'INTEGER NOT NULL DEFAULT 0', default: 0, export: 'data', validate: flag },
  { name: 'is_root', column: 'INTEGER NOT NULL DEFAULT 0', default: 0, mutable: false, validate: flag },
  { name: 'color', column: "TEXT NOT NULL DEFAULT 'default'", default: 'default', undo: true, export: 'data', validate: nodeColor },
  { name: 'emphasis', column: "TEXT NOT NULL DEFAULT 'default'", default: 'default', undo: true, export: 'data', validate: (value) => nodeFormatting({ emphasis: value }).emphasis },
  { name: 'icon', column: "TEXT NOT NULL DEFAULT 'none'", default: 'none', undo: true, export: 'data', validate: (value) => nodeFormatting({ icon: value }).icon },
  { name: 'asset_ids', column: "TEXT NOT NULL DEFAULT '[]'", default: '[]', json: true, undo: true, export: 'data', validate: array },
  { name: 'images', column: "TEXT NOT NULL DEFAULT '[]'", default: '[]', json: true, undo: true, export: 'data', validate: array },
  { name: 'attachment_labels', column: "TEXT NOT NULL DEFAULT '{}'", default: '{}', json: true, undo: true, export: 'data', validate: object },
  { name: 'created_at', column: 'TEXT NOT NULL', mutable: false, validate: creationTime },
  { name: 'task', column: 'TEXT CHECK (task IS NULL OR json_valid(task))', default: null, json: true, undo: true, export: 'data', validate: normalizeTask },
  { name: 'style', column: "TEXT NOT NULL DEFAULT '{}'", default: '{}', json: true, undo: true, export: 'data', validate: nodeStyle },
  { name: 'groups', column: "TEXT NOT NULL DEFAULT '[]'", default: '[]', json: true, undo: true, export: 'data', validate: ideaGroups },
  { name: 'width', column: 'REAL NOT NULL DEFAULT 0', default: 0, export: 'data', validate: (value) => nodeSize({ width: value }).width },
  { name: 'height', column: 'REAL NOT NULL DEFAULT 0', default: 0, export: 'data', validate: (value) => nodeSize({ height: value }).height },
  { name: 'x', column: 'REAL NOT NULL DEFAULT 0', default: 0, history: false, export: 'data', validate: finite },
  { name: 'y', column: 'REAL NOT NULL DEFAULT 0', default: 0, history: false, export: 'data', validate: finite },
  { name: 'detail_view_mode', column: "TEXT NOT NULL DEFAULT 'markdown'", default: 'markdown', history: false, export: 'data', validate: (value) => ['live', 'source', 'reading', 'raw', 'markdown'].includes(value) ? value : invalid('Invalid idea detail view.') },
  { name: 'updated_at', column: 'TEXT NOT NULL', history: false, export: 'data', validate: creationTime },
  { name: 'content_revision', column: 'INTEGER NOT NULL DEFAULT 0', default: 0, history: false, mutable: false }
].map((field) => Object.freeze({ history: true, mutable: true, ...field })));

export const IDEA_CONTENT_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.history).map(({ name }) => name));
export const IDEA_DEFAULTS = Object.freeze(Object.fromEntries(IDEA_FIELDS
  .filter((field) => Object.hasOwn(field, 'default')).map(({ name, default: value }) => [name, value])));
export const IDEA_UNDO_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.undo).map(({ name }) => name));
export const IDEA_PUBLIC_FIELDS = Object.freeze([...IDEA_FIELDS.map(({ name }) => name), 'map_title']);
export const IDEA_INSERT_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.name !== 'content_revision').map(({ name }) => name));
export const IDEA_UPDATE_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.mutable).map(({ name }) => name));
// What one set of changes (applyChanges in server/graphService.js) may change on an idea.
export const IDEA_CHANGE_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.history && field.mutable).map(({ name }) => name));
export const IDEA_OPML_DATA_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.export === 'data').map(({ name }) => name));
export const IDEA_JSON_FIELDS = Object.freeze(IDEA_FIELDS.filter((field) => field.json).map(({ name }) => name));

export function ideaDefaults() {
  return Object.fromEntries(IDEA_FIELDS.filter((field) => Object.hasOwn(field, 'default'))
    .map((field) => [field.name, field.json && typeof field.default === 'string' ? JSON.parse(field.default) : field.default]));
}

// Public values are validated once through the same contract used by API writes
// and imports. Attachment ownership and image-reference relationships still
// require the server's database-aware validators.
export function normalizeIdeaFields(input, previous = {}, { legacyColors = false } = {}) {
  const result = {};
  for (const field of IDEA_FIELDS) {
    if (!field.validate) continue;
    let fallback = previous[field.name] ?? field.default;
    if (field.json && typeof fallback === 'string') fallback = JSON.parse(fallback);
    let value = input[field.name] === undefined ? fallback : input[field.name];
    if (value === undefined) continue;
    if (field.name === 'color') {
      result[field.name] = legacyColors ? normalizeNodeColor(value) : nodeColor(input.color, fallback);
      continue;
    }
    result[field.name] = field.validate(value, fallback);
  }
  return result;
}

export function storedIdea(input) {
  const result = { ...IDEA_DEFAULTS, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) };
  for (const key of IDEA_JSON_FIELDS) {
    if (result[key] !== null && typeof result[key] !== 'string') result[key] = JSON.stringify(result[key]);
  }
  return result;
}

export function publicIdea(input) {
  const result = { ...input };
  for (const key of IDEA_JSON_FIELDS) {
    const value = result[key] ?? IDEA_DEFAULTS[key];
    result[key] = typeof value === 'string' ? JSON.parse(value) : value;
  }
  return result;
}
