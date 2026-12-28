import { badRequest } from './errors.mjs';

// Zero keeps the automatic, compact size used by existing nodes.
export const MAX_NODE_SIZE = 4096;

export function nodeSize(input, previous = {}) {
  const result = {};
  for (const key of ['width', 'height']) {
    const value = input[key] === undefined ? previous?.[key] ?? 0 : input[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_NODE_SIZE) {
      throw badRequest(`Node ${key} must be a number between 0 and ${MAX_NODE_SIZE}.`);
    }
    result[key] = value;
  }
  return result;
}
