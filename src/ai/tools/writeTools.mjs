import { MAX_RELATIONSHIP_LABEL_LENGTH, NODE_COLORS, NODE_EMPHASIS, NODE_ICONS } from '../../../shared/formatting.mjs';
import { MAX_IDEA_DESCRIPTION_LENGTH, MAX_IDEA_LABEL_LENGTH } from '../../../shared/ideaFields.mjs';
import { MAX_ASSIGNEE_LENGTH, normalizeTask, TASK_PRIORITIES, TASK_STATUSES } from '../../../shared/tasks.mjs';
import { BORDER_STYLES, CORNERS, LINE_ARROWS, LINE_STYLES, MAX_BORDER_WIDTH, MAX_LINE_WIDTH, mergeNodeStyle, NODE_SHAPES } from '../../../shared/nodeStyle.mjs';
import { MAX_NODE_SIZE } from '../../../shared/nodeSize.mjs';
import { clientId } from '../../utils/randomId.mjs';
import { noteText } from '../workspaceModel.mjs';
import { ToolError } from '../toolRegistry.mjs';
import { FILTERS, filterNodes, requireNode } from './readTools.mjs';
import { isFullyRead } from '../reads.mjs';

// What AI features change the open project with. A tool only stages: its
// context adds { changes }, the working copy the user is asked to approve.
export const CHANGE_LIMIT = 500;

const id = { type: 'string', minLength: 1, maxLength: 200 };
const label = { type: 'string', minLength: 1, maxLength: MAX_IDEA_LABEL_LENGTH };
const note = { type: 'string', maxLength: MAX_IDEA_DESCRIPTION_LENGTH };
const index = { type: 'integer', minimum: 0, maximum: 100_000 };
const linkLabel = { type: 'string', maxLength: MAX_RELATIONSHIP_LABEL_LENGTH };
const choice = (values) => ({ type: 'string', enum: values });
const list = (items, maxItems) => ({ type: 'array', minItems: 1, maxItems, items });
const object = (properties, required) => ({ type: 'object', properties, ...(required && { required }) });
const hex = { type: 'string', maxLength: 7, nullable: true };
const upTo = (maximum) => ({ type: 'integer', minimum: 0, maximum });
const look = {
  style: { ...object({
    shape: choice(NODE_SHAPES.map((item) => item.id)), fill: hex, text_color: hex, border_color: hex, border_style: choice(BORDER_STYLES.map((item) => item.id)),
    border_width: upTo(MAX_BORDER_WIDTH), corners: choice(CORNERS.map((item) => item.id)), line_color: hex, line_style: choice(LINE_STYLES.map((item) => item.id)), line_width: upTo(MAX_LINE_WIDTH), line_arrows: choice(LINE_ARROWS.map((item) => item.id)),
  }), nullable: true },
  width: upTo(MAX_NODE_SIZE), height: upTo(MAX_NODE_SIZE),
};
const style = {
  starred: { type: 'boolean' },
  color: choice(NODE_COLORS.map((item) => item.id)),
  emphasis: choice(NODE_EMPHASIS.map((item) => item.id)),
  icon: choice(NODE_ICONS.map((item) => item.id)),
  task: { ...object({
    status: { ...choice(TASK_STATUSES), nullable: true }, priority: { ...choice(TASK_PRIORITIES), nullable: true },
    due_date: { type: 'string', format: 'date', nullable: true }, assignee: { type: 'string', minLength: 1, maxLength: MAX_ASSIGNEE_LENGTH, nullable: true },
  }), nullable: true },
};
const NEW_IDEA = object({ label, note, ...style, style: { ...look.style, toJSON: () => 'as in nodes.update' } }, ['label']);
// Ideas nest, so the shape refers to itself; the model is told so in words.
NEW_IDEA.properties.children = list({ type: 'object', get properties() { return NEW_IDEA.properties; }, required: ['label'], toJSON: () => 'like nodes[]' }, CHANGE_LIMIT);

// The stored fields for what a tool calls starred, color, emphasis, icon and task.
function storedFields({ starred, task, style: styled, label: name, color, emphasis, icon, width, height }, node) {
  const fields = { label: name?.trim(), color, emphasis, icon, width, height, is_starred: starred === undefined ? undefined : Number(starred) };
  if (styled !== undefined) {
    try { fields.style = styled === null ? {} : mergeNodeStyle(node?.style, styled); }
    catch (error) { throw new ToolError('INVALID_ARGUMENTS', error.message); }
  }
  if (task === null) fields.task = null;
  else if (task) {
    try { fields.task = normalizeTask({ ...node?.task, ...task }); }
    catch (error) { throw new ToolError('INVALID_ARGUMENTS', error.message); }
    if (Object.values(fields.task).every((value) => value === null)) fields.task = null;
  }
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

export function stage(changes, operations) {
  const counted = [...changes.operations, ...operations];
  if (counted.length > CHANGE_LIMIT) {
    throw new ToolError('LIMIT', `One proposal can hold at most ${CHANGE_LIMIT} changes to a project, and this would make ${counted.length}. Do part of it and say what is left.`);
  }
  changes.stage(operations);
}
export const staged = (changes, data) => ({ ...data, waitingForApproval: changes.operations.length });

const createTree = {
  name: 'nodes.create_tree',
  description: 'Adds ideas, each with an optional note and ideas under it. Use one call for a whole outline, plan or other pattern. '
    + 'They go under parentId (default: the project\'s root), after its other children or at index.',
  inputSchema: object({ parentId: id, nodes: list(NEW_IDEA, CHANGE_LIMIT), index }, ['nodes']),
  execute({ parentId, nodes, index: start }, { model, changes }) {
    const parent = parentId ?? model.map.root_node_id;
    requireNode(model, parent);
    const at = new Date().toISOString();
    const operations = [];
    const add = (specs, under, from) => specs.map((spec, position) => {
      const created = clientId('node');
      operations.push({ type: 'create', id: created, edgeId: clientId('edge'), parentId: under, index: from === undefined ? undefined : from + position,
        fields: { description: spec.note ?? '', ...storedFields(spec) }, at });
      return { id: created, label: spec.label.trim(), children: spec.children && add(spec.children, created) };
    });
    const created = add(nodes, parent, start);
    stage(changes, operations);
    // The ids are for later calls; a large tree can be listed when they matter.
    return staged(changes, operations.length <= 60 ? { created } : { created: operations.length, next: 'Use map.get_tree for the new ids.' });
  },
};

const update = {
  name: 'nodes.update',
  description: 'Changes the name, star, color, emphasis, icon, task, style or size of ideas. Name them by ids, or by filters as in nodes.search to change every match. '
    + 'In task, give only what changes; null clears a field, and task null removes the task. '
    + 'style works the same way: colors are like #1e293b, null returns one to the theme, border is the card\'s, corners are those of the rounded shape, and line is the line from the idea above. '
    + 'color is the usual way to color an idea. width and height 0 fit the text. A name can only be set for one idea.',
  inputSchema: object({ ids: list(id, CHANGE_LIMIT), filters: FILTERS, changes: object({ label, ...style, ...look }) }, ['changes']),
  execute({ ids, filters, changes: patch }, { model, changes }) {
    if (Boolean(ids) === Boolean(filters)) throw new ToolError('INVALID_ARGUMENTS', 'Give either ids or filters.');
    if (!Object.keys(patch).length) throw new ToolError('INVALID_ARGUMENTS', 'changes is empty.');
    const nodes = ids ? [...new Set(ids)].map((nodeId) => requireNode(model, nodeId)) : filterNodes(model, filters);
    if (patch.label !== undefined && nodes.length !== 1) throw new ToolError('INVALID_ARGUMENTS', 'A name can only be set for one idea at a time.');
    const operations = nodes.flatMap((node) => {
      const fields = storedFields(patch, node);
      const changed = Object.keys(fields).filter((field) => JSON.stringify(fields[field]) !== JSON.stringify(node[field] ?? null));
      const pick = (from) => Object.fromEntries(changed.map((field) => [field, from[field] ?? null]));
      return changed.length ? [{ type: 'update', id: node.id, patch: pick(fields), base: pick(node) }] : [];
    });
    stage(changes, operations);
    return staged(changes, { matched: nodes.length, changed: operations.length, sample: nodes.slice(0, 10).map((node) => node.label.slice(0, 120)) });
  },
};

const editNotes = {
  name: 'notes.edit',
  description: 'Edits the Markdown of up to 100 notes in one call. For each: edits replaces passages, where find is copied exactly from the note and appears only once in it; '
    + 'prepend and append add text; replace sets the whole note and requires having read all of it.',
  inputSchema: object({ items: list(object({ id, edits: list(object({ find: { type: 'string', minLength: 1 }, replace: { type: 'string' } }, ['find', 'replace']), 50),
    prepend: note, append: note, replace: note }, ['id']), 100) }, ['items']),
  execute({ items }, { model, changes, reads }) {
    const operations = items.map(({ id: nodeId, ...edit }) => {
      const node = requireNode(model, nodeId);
      if (!Object.keys(edit).length) throw new ToolError('INVALID_ARGUMENTS', `Say what to change in ${JSON.stringify(node.label)}: edits, prepend, append or replace.`);
      if (edit.replace !== undefined) {
        if (Object.keys(edit).length > 1) throw new ToolError('INVALID_ARGUMENTS', 'replace cannot be combined with other edits of a note.');
        // What this request wrote itself needs no reading.
        const known = !noteText(node) || changes.state.created.has(nodeId) || isFullyRead(reads.get(nodeId), noteText(node));
        if (!known) throw new ToolError('NOT_READ', `Read all of ${JSON.stringify(node.label)} with notes.read before replacing it, or use edits.`);
        return { type: 'edit', id: nodeId, replace: edit.replace, base: noteText(node) };
      }
      return { type: 'edit', id: nodeId, ...edit };
    });
    stage(changes, operations);
    return staged(changes, { edited: operations.length });
  },
};

const move = {
  name: 'nodes.move',
  description: 'Moves ideas, with everything under them, to the end of parentId\'s children or to index, in the order of ids. Also reorders ideas within their parent.',
  inputSchema: object({ ids: list(id, 200), parentId: id, index }, ['ids', 'parentId']),
  execute({ ids, parentId, index: start }, { model, changes }) {
    requireNode(model, parentId);
    const at = new Date().toISOString();
    const operations = [...new Set(ids)].map((nodeId, position) => {
      requireNode(model, nodeId);
      return { type: 'move', id: nodeId, edgeId: clientId('edge'), parentId, index: start === undefined ? undefined : start + position, at };
    });
    stage(changes, operations);
    return staged(changes, { moved: operations.length });
  },
};

const createLinks = {
  name: 'links.create',
  description: 'Draws cross-links between ideas anywhere on the map, each with an optional short label. Ideas that are already connected cannot be linked again.',
  inputSchema: object({ links: list(object({ fromId: id, toId: id, label: linkLabel }, ['fromId', 'toId']), 100) }, ['links']),
  execute({ links }, { model, changes }) {
    const at = new Date().toISOString();
    const operations = links.map(({ fromId, toId, label: text = '' }) => {
      requireNode(model, fromId);
      requireNode(model, toId);
      if (fromId === toId) throw new ToolError('INVALID_ARGUMENTS', 'An idea cannot be linked to itself.');
      return { type: 'link', id: clientId('edge'), sourceId: fromId, targetId: toId, label: text.replace(/\s+/g, ' ').trim(), at };
    });
    stage(changes, operations);
    return staged(changes, { created: operations.map((link) => ({ linkId: link.id, fromId: link.sourceId, toId: link.targetId })) });
  },
};

const updateLinks = {
  name: 'links.update',
  description: 'Changes the label of cross-links, or removes them with remove true. nodes.get lists the linkId of each.',
  inputSchema: object({ links: list(object({ linkId: id, label: linkLabel, remove: { type: 'boolean' } }, ['linkId']), 100) }, ['links']),
  execute({ links }, { changes }) {
    const operations = links.map(({ linkId, label: text, remove }) => {
      if (Boolean(remove) === (text !== undefined)) throw new ToolError('INVALID_ARGUMENTS', 'Give each link either a label or remove true.');
      if (remove) return { type: 'unlink', id: linkId };
      const link = changes.state.edges.find((edge) => edge.id === linkId);
      return { type: 'relabel', id: linkId, label: text.replace(/\s+/g, ' ').trim(), base: link?.label || '' };
    });
    stage(changes, operations);
    return staged(changes, { changed: operations.length });
  },
};

const discard = {
  name: 'changes.discard',
  description: 'Forgets every change prepared for the project in this request, to start over after a mistake.',
  inputSchema: object({}),
  execute(args, { changes }) {
    changes.discard();
    return staged(changes, {});
  },
};

export const writeTools = [createTree, update, editNotes, move, createLinks, updateLinks, discard];
