import { NODE_COLORS } from '../../../shared/formatting.mjs';
import { TASK_PRIORITIES, TASK_STATUSES } from '../../../shared/tasks.mjs';
import { foldText, noteExcerpt, noteSections, noteText } from '../workspaceModel.mjs';
import { searchNodes, searchSnippet } from '../searchIndex.mjs';
import { ToolError } from '../toolRegistry.mjs';
import { sliceText } from '../../utils/sliceText.mjs';

// What AI features read the open project with. Every result fits RESULT_LIMIT
// and says what it leaves out, so an answer never rests on a silent cut.
// A tool's context is { model, state, reads }: state is what the person is
// looking at, and reads collects the note passages the model has been shown.
export const RESULT_LIMIT = 12_000;
const LISTED = 20;

const id = { type: 'string', minLength: 1, maxLength: 200 };
const flag = { type: 'boolean' };
const date = { type: 'string', format: 'date' };
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const choice = (values) => ({ type: 'string', enum: values });
const choices = (values) => ({ type: 'array', minItems: 1, maxItems: values.length, items: choice(values) });
const object = (properties, required) => ({ type: 'object', properties, ...(required && { required }) });

export function requireNode(model, nodeId) {
  const node = model.byId.get(nodeId);
  if (!node) throw new ToolError('NOT_FOUND', `No idea has the id ${JSON.stringify(nodeId)}. Use ids from the context or from tool results, with the projectId of the project the idea is in when it is not the open one.`);
  return node;
}

const isEmptyTask = (task) => !task || !Object.values(task).some((value) => value !== null);
export const definedTask = (task) => isEmptyTask(task) ? undefined : Object.fromEntries(Object.entries(task).filter(([, value]) => value !== null));

// The facts lists share about an idea. Undefined ones are left out of the JSON.
function summary(model, node) {
  return {
    id: node.id,
    label: node.label,
    parentId: model.parentId(node.id) ?? undefined,
    depth: model.depth(node.id),
    childCount: model.childCount(node.id) || undefined,
    noteLength: noteText(node).length || undefined,
    starred: node.is_starred ? true : undefined,
    color: node.color && node.color !== 'default' ? node.color : undefined,
    task: definedTask(node.task),
  };
}

const pathOf = (model, nodeId) => model.ancestors(nodeId).map((node) => sliceText(node.label, 0, 60)).join(' / ') || undefined;

export function readCursor(cursor) {
  if (cursor === undefined) return 0;
  if (!/^\d{1,9}$/.test(cursor)) throw new ToolError('INVALID_ARGUMENTS', 'cursor must be a nextCursor from the same tool.');
  return Number(cursor);
}

// As many items as fit, from a cursor on, and where the next page starts.
export function page(items, { cursor, limit }, describe) {
  const start = readCursor(cursor);
  const shown = [];
  let size = 0;
  let next = start;
  for (; next < items.length && shown.length < limit; next++) {
    const item = describe(items[next]);
    size += JSON.stringify(item).length + 1;
    if (shown.length && size > RESULT_LIMIT) break;
    shown.push(item);
  }
  return { total: items.length, items: shown, nextCursor: next < items.length ? String(next) : undefined };
}

export const paging = (maximum) => ({ limit: integer(1, maximum), cursor: { type: 'string', maxLength: 20 } });

const overview = {
  name: 'project.get_overview',
  description: 'Counts, top-level branches, recently edited ideas, and what the user has open.',
  inputSchema: object({}),
  execute(args, { model, state }) {
    const taskCounts = {};
    let notes = 0;
    let starred = 0;
    for (const node of model.nodes) {
      if (noteText(node).trim()) notes++;
      if (node.is_starred) starred++;
      if (!isEmptyTask(node.task)) {
        const status = node.task.status || 'no_status';
        taskCounts[status] = (taskCounts[status] || 0) + 1;
      }
    }
    const branches = [...model.childIds(model.map.root_node_id), ...model.rootIds.filter((root) => root !== model.map.root_node_id)];
    return {
      title: model.map.title, description: sliceText(model.map.description || '', 0, 2000) || undefined, rootId: model.map.root_node_id, ...state,
      counts: { ideas: model.nodes.length, notesWithText: notes, starred, crossLinks: model.crossLinkCount, tasks: taskCounts },
      branchCount: branches.length,
      branches: branches.slice(0, LISTED).map((branch) => ({ id: branch, label: sliceText(model.byId.get(branch).label, 0, 120),
        ideasUnder: model.subtree(branch).length - 1 })),
      recent: [...model.nodes].sort(byUpdated).slice(0, 10).map((node) => ({ id: node.id, label: sliceText(node.label, 0, 120), updated: node.updated_at })),
    };
  },
};

const tree = {
  name: 'map.get_tree',
  description: 'The hierarchy as a list, each idea before the ideas under it. Starts at rootId, or at the top of the project. levels is how many levels to show below the start (default 2).',
  inputSchema: object({ rootId: id, levels: integer(1, 6), ...paging(300) }),
  execute({ rootId, levels = 2, limit = 150, cursor }, { model }) {
    if (rootId) requireNode(model, rootId);
    const deepest = (rootId ? model.depth(rootId) : 0) + levels;
    const ids = (rootId ? model.subtree(rootId) : model.order).filter((nodeId) => model.depth(nodeId) <= deepest);
    return page(ids, { cursor, limit }, (nodeId) => summary(model, model.byId.get(nodeId)));
  },
};

const byUpdated = (a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0);

// The ideas a filter keeps, in map order.
export function filterNodes(model, filters = {}) {
  if (filters.parentId) requireNode(model, filters.parentId);
  if (filters.subtreeId) requireNode(model, filters.subtreeId);
  const ids = filters.parentId ? model.childIds(filters.parentId) : filters.subtreeId ? model.subtree(filters.subtreeId).slice(1) : model.order;
  const inBranch = filters.parentId && filters.subtreeId ? new Set(model.subtree(filters.subtreeId).slice(1)) : null;
  const assignee = filters.assignee && foldText(filters.assignee.trim());
  const wants = (name, actual) => filters[name] === undefined || filters[name] === Boolean(actual);
  return ids.filter((nodeId) => !inBranch || inBranch.has(nodeId)).map((nodeId) => model.byId.get(nodeId)).filter((node) => {
    const task = isEmptyTask(node.task) ? null : node.task;
    const due = task?.due_date || '';
    return (filters.maxDepth === undefined || model.depth(node.id) <= filters.maxDepth)
      && wants('hasChildren', model.childCount(node.id)) && wants('hasNote', noteText(node).trim())
      && wants('starred', node.is_starred) && wants('hasTask', task) && wants('hasAttachments', node.asset_ids?.length)
      && (!filters.color || (node.color || 'default') === filters.color)
      && (!filters.updatedAfter || node.updated_at >= filters.updatedAfter)
      && (!filters.updatedBefore || node.updated_at < filters.updatedBefore)
      && (!filters.taskStatus || filters.taskStatus.includes(task?.status))
      && (!filters.taskPriority || filters.taskPriority.includes(task?.priority))
      && wants('hasAssignee', task?.assignee) && (!assignee || foldText(task?.assignee || '').includes(assignee))
      && wants('hasDueDate', due)
      && (!filters.dueAfter || due >= filters.dueAfter)
      && (!filters.dueBefore || Boolean(due) && due < filters.dueBefore);
  });
}

export const FILTERS = object({
  parentId: id, subtreeId: id, maxDepth: integer(0, 1000), hasChildren: flag, starred: flag, color: choice(NODE_COLORS.map((color) => color.id)),
  hasNote: flag, hasAttachments: flag, updatedAfter: date, updatedBefore: date,
  hasTask: flag, taskStatus: choices(TASK_STATUSES), taskPriority: choices(TASK_PRIORITIES), assignee: { type: 'string', minLength: 1, maxLength: 120 },
  hasAssignee: flag, hasDueDate: flag, dueAfter: date, dueBefore: date,
});

const search = {
  name: 'nodes.search',
  description: 'Finds ideas by words in their names and notes, by filters, or both. Without query it lists what the filters keep. '
    + 'parentId keeps direct children and subtreeId everything below an idea. After dates include that day; Before dates do not. '
    + 'total counts every match. match "any" means no idea has all the words, so these have only some. order defaults to relevance with a query, else map order.',
  inputSchema: object({ query: { type: 'string', maxLength: 512 }, fields: choices(['label', 'note']), filters: FILTERS,
    order: choice(['relevance', 'tree', 'updated', 'label']), ...paging(50) }),
  execute({ query = '', fields, filters, order, limit = 20, cursor }, { model }) {
    let nodes = filterNodes(model, filters);
    let match;
    if (query.trim()) {
      const found = searchNodes(nodes, query, { fields });
      const kept = new Set(found.results.map(({ node }) => node));
      if (found.results.length) match = found.match;
      nodes = order && order !== 'relevance' ? nodes.filter((node) => kept.has(node)) : found.results.map(({ node }) => node);
    }
    if (order === 'updated') nodes = [...nodes].sort(byUpdated);
    if (order === 'label') nodes = [...nodes].sort((a, b) => a.label.localeCompare(b.label));
    return { match, ...page(nodes, { cursor, limit }, (node) => ({ ...summary(model, node), path: pathOf(model, node.id), updated: node.updated_at,
      snippet: query.trim() && (!fields || fields.includes('note')) ? searchSnippet(node, query) || undefined : undefined })) };
  },
};

// A list cut to LISTED entries, with its full length when it is longer.
const some = (items, describe) => items.length ? { count: items.length, first: items.slice(0, LISTED).map(describe) } : undefined;

const get = {
  name: 'nodes.get',
  description: 'Details of up to 20 ideas: path, children, cross-links, [[wiki links]] and backlinks, task, attachments, and the start and headings of the note. Lists show the first 20 entries with the full count. For note text use notes.read.',
  inputSchema: object({ ids: { type: 'array', minItems: 1, maxItems: 20, items: id } }, ['ids']),
  execute({ ids }, { model }) {
    const wanted = [...new Set(ids)];
    const known = wanted.filter((nodeId) => model.byId.has(nodeId));
    if (!known.length) requireNode(model, wanted[0]);
    const named = (nodeId) => ({ id: nodeId, label: sliceText(model.byId.get(nodeId).label, 0, 120) });
    const found = page(known, { limit: 20 }, (nodeId) => {
      const node = model.byId.get(nodeId);
      return {
        ...summary(model, node), path: pathOf(model, nodeId), created: node.created_at, updated: node.updated_at,
        icon: node.icon && node.icon !== 'none' ? node.icon : undefined,
        children: some(model.childIds(nodeId), named),
        crossLinks: some(model.crossLinks(nodeId), (edge) => ({ linkId: edge.id, ...named(edge.source_node_id === nodeId ? edge.target_node_id : edge.source_node_id),
          direction: edge.source_node_id === nodeId ? 'to' : 'from', linkLabel: edge.label ? sliceText(edge.label, 0, 160) : undefined })),
        wikiLinks: some(model.linksTo(nodeId), (link) => ({ id: link.id ?? undefined, label: sliceText(link.title, 0, 120), missing: link.id ? undefined : true })),
        backlinks: some(model.backlinks(nodeId), named),
        attachments: some(node.asset_ids || [], (assetId) => ({ id: assetId, label: node.attachment_labels?.[assetId] || undefined,
          image: node.images?.some((image) => image.asset_id === assetId) || undefined })),
        excerpt: noteExcerpt(node) || undefined,
        headings: some(noteSections(node), ({ title }) => sliceText(title, 0, 120)),
      };
    });
    const missing = wanted.filter((nodeId) => !model.byId.has(nodeId));
    return { items: found.items, notFound: missing.length ? missing : undefined,
      // Too much for one result: these need another call.
      omittedIds: found.nextCursor ? known.slice(Number(found.nextCursor)) : undefined };
  },
};

// The part of a note under a heading, up to the next one of its level.
function findSection(node, heading) {
  const wanted = foldText(heading.replace(/^#+\s*/, '').trim());
  const headings = noteSections(node);
  const titles = headings.map(({ title }) => foldText(title));
  let matches = titles.flatMap((title, index) => title === wanted ? [index] : []);
  if (!matches.length) matches = titles.flatMap((title, index) => wanted && title.includes(wanted) ? [index] : []);
  if (matches.length !== 1) {
    throw new ToolError(matches.length ? 'AMBIGUOUS' : 'NOT_FOUND', `${matches.length || 'No'} headings match ${JSON.stringify(heading)}. `
      + 'Use mode "outline" to see the headings, then mode "range" with a heading\'s offset.');
  }
  const [at] = matches;
  const next = headings.slice(at + 1).find(({ level }) => level <= headings[at].level);
  return { from: headings[at].offset, to: next?.offset ?? noteText(node).length };
}

const read = {
  name: 'notes.read',
  description: 'The Markdown of one note. mode "full" (default) starts at the beginning, "range" starts at offset or shortly before the first place find appears, '
    + '"section" returns the part under heading, and "outline" lists headings with their offsets. When truncated is true, continue with mode "range" and offset nextOffset.',
  inputSchema: object({ nodeId: id, mode: choice(['full', 'range', 'section', 'outline']), heading: { type: 'string', minLength: 1, maxLength: 512 },
    find: { type: 'string', minLength: 1, maxLength: 512 }, offset: integer(0, 10_000_000), limit: integer(1, RESULT_LIMIT) }, ['nodeId']),
  execute({ nodeId, mode, heading, find, offset, limit = RESULT_LIMIT }, { model, reads }) {
    const node = requireNode(model, nodeId);
    const text = noteText(node);
    const kind = mode ?? (heading === undefined ? 'full' : 'section');
    const about = { id: node.id, label: node.label, totalLength: text.length };
    if (kind === 'outline') {
      const { items, nextCursor } = page(noteSections(node), { limit: 200 }, ({ level, title, offset: at }) => ({ level, title: sliceText(title, 0, 160), offset: at }));
      return { ...about, headings: items, truncated: Boolean(nextCursor) };
    }
    let from;
    let to = text.length;
    if (kind === 'section') {
      if (heading === undefined) throw new ToolError('INVALID_ARGUMENTS', 'heading is required with mode "section".');
      ({ from, to } = findSection(node, heading));
    } else if (find !== undefined) {
      const at = foldText(text).indexOf(foldText(find));
      if (at < 0) throw new ToolError('NOT_FOUND', 'That text is not in this note. Try nodes.search, or read the note from the start.');
      from = Math.max(0, at - 200);
    } else from = Math.min(offset ?? 0, text.length);
    let passage = sliceText(text, from, Math.min(to, from + limit));
    // Quotes and line breaks take more room once they are encoded.
    for (let size; (size = JSON.stringify(passage).length) > RESULT_LIMIT * 1.2;) passage = sliceText(passage, 0, Math.floor(passage.length * RESULT_LIMIT / size));
    // sliceText steps over half an emoji at the start and before one at the end.
    const start = passage ? text.indexOf(passage, from) : from;
    const end = start + passage.length;
    if (!reads.has(nodeId)) reads.set(nodeId, []);
    reads.get(nodeId).push({ node, from: start, text: passage });
    return { ...about, offset: start, text: passage, truncated: end < to, nextOffset: end < to ? end : undefined };
  },
};

export const readTools = [overview, tree, search, get, read];
