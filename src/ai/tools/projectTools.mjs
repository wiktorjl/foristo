import { TASK_PRIORITIES, TASK_STATUSES } from '../../../shared/tasks.mjs';
import { sliceText } from '../../utils/sliceText.mjs';
import { searchTerms } from '../searchIndex.mjs';
import { ToolError } from '../toolRegistry.mjs';
import { createWorkspaceModel, foldText } from '../workspaceModel.mjs';
import { createWorkingCopy } from '../changeSet.mjs';
import { definedTask, page, paging, readCursor } from './readTools.mjs';

// How AI features reach the other projects of the person who asks. Everything
// comes from the API under that person's session, and the server answers only
// for projects their account owns; nothing here decides whose project it is.
const id = { type: 'string', minLength: 1, maxLength: 200 };
const flag = { type: 'boolean' };
const date = { type: 'string', format: 'date' };
const some = (values) => ({ type: 'array', minItems: 1, maxItems: values.length, items: { type: 'string', enum: values } });

// A failed request is a result the model can answer about, not the end of it.
async function ask(request, missing) {
  try { return await request(); }
  catch (error) {
    if (missing && error.status === 404) throw new ToolError('NOT_FOUND', missing);
    throw new ToolError('UNAVAILABLE', error.message);
  }
}

// What tools work on in one project: { model, state, reads, changes }, and
// { canvas, setView } for the one on screen. images is whether cards show their
// images, which is a setting for all projects. The model includes the changes
// staged so far, and original has the ideas without them.
function projectContext(graph, { state = {}, canvas, setView, images }) {
  const changes = createWorkingCopy({ ...graph, showThumbnails: images });
  let current = { state: changes.state, model: createWorkspaceModel(changes.graph) };
  return { state, changes, canvas, setView, original: current.model.byId, reads: new Map(), get model() {
    if (current.state !== changes.state) current = { state: changes.state, model: createWorkspaceModel(changes.graph) };
    return current.model;
  } };
}

// The projects one request works with: the open one as this tab shows it, and
// others as the server has them, each read once.
export function createProjectSet({ api, graph, state, canvas, setView }) {
  const images = canvas?.images;
  const openId = graph.map.id;
  const contexts = new Map([[openId, projectContext(graph, { state, canvas, setView, images })]]);
  return {
    api, openId,
    current: contexts.get(openId),
    async project(projectId = openId) {
      if (!contexts.has(projectId)) {
        const loaded = await ask(() => api.getMap(projectId), `The user has no project with the id ${JSON.stringify(projectId)}. Use ids from projects.list or projects.search.`);
        contexts.set(projectId, projectContext(loaded, { images }));
      }
      return contexts.get(projectId);
    },
    // Every project used so far, the open one first.
    used: () => [...contexts].map(([projectId, context]) => ({ projectId, isOpen: projectId === openId, title: context.model.map.title,
      changes: context.changes, original: context.original, reads: context.reads })),
  };
}

// The same tools for any of those projects: each also takes a projectId.
export function acrossProjects(tools) {
  return tools.map((tool) => ({ ...tool,
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, projectId: id } },
    execute: async ({ projectId, ...args }, projects) => tool.execute(args, await projects.project(projectId)) }));
}

const list = {
  name: 'projects.list',
  description: 'All projects of the user, the last changed first, or those with every word of query in their name or description.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 512 }, ...paging(100) } },
  async execute({ query = '', limit = 50, cursor }, { api, openId }) {
    const { maps } = await ask(() => api.getMaps());
    const words = searchTerms(query);
    const found = maps.filter((map) => {
      const text = foldText(`${map.title}\n${map.description || ''}`);
      return words.every((word) => text.includes(word));
    });
    return page(found, { limit, cursor }, (map) => ({ projectId: map.id, title: map.title, open: map.id === openId || undefined,
      description: sliceText(map.description || '', 0, 200) || undefined, ideas: map.node_count, starred: map.starred_count || undefined, updated: map.updated_at }));
  },
};

const search = {
  name: 'projects.search',
  description: 'Finds ideas in all projects of the user at once, by words in their names and notes, by filters, or both. projects counts the matches in each project. '
    + 'match "any" means no idea has all the words, so these have only some. Changes prepared in this request are not included. '
    + 'To go on with a result, give its projectId to the other tools.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 512 }, filters: { type: 'object', properties: {
    starred: flag, hasNote: flag, hasTask: flag, taskStatus: some(TASK_STATUSES), taskPriority: some(TASK_PRIORITIES), assignee: { type: 'string', minLength: 1, maxLength: 120 },
    hasAssignee: flag, hasDueDate: flag, dueAfter: date, dueBefore: date, updatedAfter: date, updatedBefore: date } }, ...paging(50) } },
  async execute({ query = '', filters, limit = 20, cursor }, { api }) {
    const words = searchTerms(query);
    if (!words.length && !Object.keys(filters || {}).length) throw new ToolError('INVALID_ARGUMENTS', 'Give a query, filters or both. projects.list names the projects.');
    const offset = readCursor(cursor);
    const { match, total, projectCount, projects, matches } = await ask(() => api.searchProjects({ words, filters, limit, offset }));
    const shown = page(matches, { limit }, (node) => ({ projectId: node.map_id, project: node.map_title, id: node.id, label: node.label,
      path: node.path.map((label) => sliceText(label, 0, 60)).join(' / ') || undefined, noteLength: node.note_length || undefined, starred: node.is_starred ? true : undefined,
      task: definedTask(node.task), updated: node.updated_at, snippet: node.snippet || undefined })).items;
    const next = offset + shown.length;
    return { match, total, projectCount, projects: projects.slice(0, 20).map(({ id: projectId, title, count }) => ({ projectId, title, matches: count })),
      items: shown, nextCursor: shown.length && next < total ? String(next) : undefined };
  },
};

export const projectTools = [list, search];
