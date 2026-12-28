import { useState } from 'react';
import { ideaGroups } from '../../shared/ideaGroups.mjs';
import { descendants } from '../../shared/hierarchy.mjs';
import { clientId } from './randomId.mjs';
import { changeGroup, changeMembers, findGroup, groupName, groupsAround, newGroup, removeGroup } from './groupEdits.mjs';

// Boundaries and summaries of the open project: the one whose label or settings
// are open, and every edit to them. Each edit is one undo step and one version.
export default function useIdeaGroups({ workspace, bulkActions, nodes, edges, showToast }) {
  const { selectedNodeId, selectedNodeIds, setSelection, focusWorkspace } = workspace;
  const { updateIdeas } = bulkActions;
  // { id, naming, focus }: naming edits the label on the map, otherwise the
  // settings are open; focus moves the keyboard there.
  const [opened, setOpened] = useState(null);
  const found = opened && findGroup(nodes, opened.id);

  const apply = ({ changes, problem }, message) => {
    try {
      if (problem) throw new Error(problem);
      for (const groups of changes.values()) ideaGroups(groups);
    } catch (error) {
      showToast(error.message);
      return false;
    }
    return updateIdeas(changes.keys(), (node) => ({ groups: changes.get(node.id) }), message) > 0;
  };
  const close = ({ focus = false } = {}) => {
    setOpened(null);
    if (focus) focusWorkspace();
  };

  const add = (kind) => {
    const chosen = nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (!chosen.length) return;
    const color = chosen.every((node) => node.color === chosen[0].color) ? chosen[0].color : 'default';
    const group = { id: clientId('group'), kind, label: '', color: color || 'default' };
    const what = chosen.length === 1 ? `“${chosen[0].label}”` : `${chosen.length} ideas`;
    if (apply(newGroup(nodes, edges, selectedNodeIds, group), `Added a ${kind} ${kind === 'summary' ? 'of' : 'around'} ${what}`)) {
      setOpened({ id: group.id, naming: true });
    }
  };

  let current = null;
  if (found) {
    const { group } = found;
    const members = nodes.filter((node) => group.node_ids.includes(node.id));
    const covered = new Set(members.flatMap((node) => descendants(edges, node.id)));
    const outside = selectedNodeIds.filter((id) => !covered.has(id));
    current = {
      group, members, naming: opened.naming, focus: opened.focus, addable: outside.length,
      change: (patch) => apply(changeGroup(nodes, group.id, patch)),
      addSelected: () => apply(changeMembers(nodes, edges, group.id, { add: outside }), `Added ${outside.length === 1 ? 'the idea' : `${outside.length} ideas`} to the ${group.kind}`),
      removeMember: (id) => apply(changeMembers(nodes, edges, group.id, { remove: [id] }), `Removed the idea from the ${group.kind}`),
      selectInside: (ids) => { setSelection(ids, ids.includes(selectedNodeId) ? selectedNodeId : ids[0]); close({ focus: true }); },
      remove: () => { if (apply(removeGroup(nodes, group.id), `Deleted the ${group.kind}${group.label ? ` “${group.label}”` : ''}`)) close({ focus: true }); }
    };
  }

  return {
    current, add, close,
    open: (id, { naming = false, focus = false } = {}) => setOpened({ id, naming, focus }),
    // The groups the selected idea is in, for its menu.
    around: () => groupsAround(nodes, edges, selectedNodeId).map((group) => ({ id: group.id, name: groupName(group) }))
  };
}
