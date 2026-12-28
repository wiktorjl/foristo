import { badRequest } from './errors.mjs';

export const NODE_EMPHASIS = [
  { id: 'default', label: 'Default' },
  { id: 'strong', label: 'Strong' },
  { id: 'subtle', label: 'Subtle' }
];

export const NODE_ICONS = [
  { id: 'none', label: 'None' },
  { id: 'idea', label: 'Idea' },
  { id: 'question', label: 'Question' },
  { id: 'task', label: 'Task' },
  { id: 'warning', label: 'Warning' },
  { id: 'goal', label: 'Goal' }
];

// Node accent colors: the detail panel offers exactly these, and the API
// accepts nothing else (they become CSS class names).
export const NODE_COLORS = [
  { id: 'default', label: 'Slate', hex: '#64748B' },
  { id: 'indigo', label: 'Indigo', hex: '#6366F1' },
  { id: 'emerald', label: 'Emerald', hex: '#10B981' },
  { id: 'amber', label: 'Amber', hex: '#F59E0B' },
  { id: 'sky', label: 'Sky', hex: '#0EA5E9' },
  { id: 'violet', label: 'Violet', hex: '#8B5CF6' },
  { id: 'rose', label: 'Rose', hex: '#F43F5E' }
];

export const isNodeColor = (value) => NODE_COLORS.some((choice) => choice.id === value);
export const normalizeNodeColor = (value) => isNodeColor(value) ? value : 'default';

// An omitted color (undefined, null or '') keeps the fallback as stored, so an
// unrelated edit never fails on a legacy value; a supplied color must be listed.
export function nodeColor(value, fallback = 'default') {
  if (value === undefined || value === null || value === '') return fallback;
  if (!isNodeColor(value)) {
    throw badRequest(`Node color must be one of: ${NODE_COLORS.map((choice) => choice.id).join(', ')}.`);
  }
  return value;
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Creation times order roots and break sibling ties as strings, so accept only
// the ISO 8601 form the server stores. undefined takes the fallback.
export function creationTime(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !ISO_TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString() !== value) {
    throw badRequest('Creation times must be ISO 8601 timestamps such as 2026-01-31T12:00:00.000Z.');
  }
  return value;
}

export const MAX_RELATIONSHIP_LABEL_LENGTH = 120;

export function nodeFormatting(input, previous = {}) {
  const result = {};
  /** @type {Array<[string, Array<{id: string, label: string}>, string]>} */
  const fields = [['emphasis', NODE_EMPHASIS, 'default'], ['icon', NODE_ICONS, 'none']];
  for (const [key, choices, fallback] of fields) {
    const value = input[key] === undefined ? previous[key] ?? fallback : input[key];
    if (!choices.some((choice) => choice.id === value)) {
      throw badRequest(`Node ${key} must be one of: ${choices.map((choice) => choice.id).join(', ')}.`);
    }
    result[key] = value;
  }
  return result;
}

export function relationshipLabel(value, kind) {
  if (typeof value !== 'string' || value.length > MAX_RELATIONSHIP_LABEL_LENGTH || /[\r\n]/.test(value)) {
    throw badRequest(`Relationship labels must be a single line of at most ${MAX_RELATIONSHIP_LABEL_LENGTH} characters.`);
  }
  if (kind !== 'cross_link' && value.trim()) {
    throw badRequest('Only cross-links accept relationship labels.');
  }
  return value.trim();
}
