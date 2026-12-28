import { isTaskDueDate } from '../../shared/tasks.mjs';

// A failure the model can act on. It goes back to the model as the tool's
// result, so it can correct the call instead of ending the request.
export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const invalid = (path, message) => { throw new ToolError('INVALID_ARGUMENTS', `${path || 'arguments'} ${message}`); };
const typeOf = (value) => Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;

// Checks a value against the subset of JSON Schema tools use, and returns it
// without the optional properties a model sent as null, unless null has a meaning.
export function validateArguments(schema, value, path = '') {
  const type = schema.type;
  if (value === null && schema.nullable) return null;
  if (type === 'integer' ? !Number.isSafeInteger(value) : typeOf(value) !== type) {
    invalid(path, `must be ${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}.`);
  }
  if (schema.enum && !schema.enum.includes(value)) invalid(path, `must be one of: ${schema.enum.join(', ')}.`);
  if (type === 'string') {
    if (schema.minLength && value.trim().length < schema.minLength) invalid(path, 'must not be empty.');
    if (schema.maxLength && value.length > schema.maxLength) invalid(path, `must be at most ${schema.maxLength} characters.`);
    if (schema.format === 'date' && !isTaskDueDate(value)) invalid(path, 'must be a calendar date such as 2026-01-31.');
  }
  if (type === 'integer') {
    if (value < schema.minimum) invalid(path, `must be at least ${schema.minimum}.`);
    if (value > schema.maximum) invalid(path, `must be at most ${schema.maximum}.`);
  }
  if (type === 'array') {
    if (value.length < schema.minItems) invalid(path, `needs at least ${schema.minItems}.`);
    if (value.length > schema.maxItems) invalid(path, `accepts at most ${schema.maxItems}.`);
    return value.map((item, index) => validateArguments(schema.items, item, `${path}[${index}]`));
  }
  if (type !== 'object') return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    const at = path ? `${path}.${key}` : key;
    if (!Object.hasOwn(schema.properties, key)) invalid(at, `is not supported. Use: ${Object.keys(schema.properties).join(', ') || 'no arguments'}.`);
    if (item === null && !schema.properties[key].nullable && !schema.required?.includes(key)) continue;
    result[key] = validateArguments(schema.properties[key], item, at);
  }
  for (const key of schema.required || []) if (!Object.hasOwn(result, key)) invalid(path ? `${path}.${key}` : key, 'is required.');
  return result;
}

// The tools one surface may use. A tool is { name, description, inputSchema,
// execute(args, context) }, which may return a promise; calls to any other name
// are refused here, whatever the prompt said.
export function createToolRegistry(tools) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return {
    // What the model is told about the tools.
    describe: () => tools.map(({ name, description, inputSchema }) =>
      `- ${name}: ${description}\n  Arguments: ${JSON.stringify(inputSchema.properties)}${inputSchema.required ? ` Required: ${inputSchema.required.join(', ')}.` : ''}`).join('\n'),
    async run(call, context) {
      try {
        const tool = byName.get(call?.name);
        if (!tool) throw new ToolError('UNKNOWN_TOOL', `There is no tool ${JSON.stringify(call?.name ?? null)}. Use: ${[...byName.keys()].join(', ')}.`);
        let input = call.arguments ?? {};
        // Some models encode the arguments a second time.
        if (typeof input === 'string') {
          try { input = JSON.parse(input); } catch { invalid('', 'must be a JSON object.'); }
        }
        return { ok: true, data: await tool.execute(validateArguments(tool.inputSchema, input), context) };
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return { ok: false, error: { code: error.code, message: error.message } };
      }
    },
  };
}
