import { AlignStartVertical, Braces, ClipboardPaste, Copy, CopyPlus, FileText, FolderInput, GitBranch, ImageDown, ListTree, Network, Paintbrush, Palette, Pencil, Plus, Scissors, Settings2, SquareDashed, Star, Trash2, X } from 'lucide-react';
import { ALT_MODIFIER_KEY, MODIFIER_KEY } from './modifierKey.mjs';

export { MODIFIER_KEY };

// What the menu of the selected ideas offers, in sections. Everything here acts
// on workspace.selectedNodeIds, which includes the idea the menu opened on.
export default function useIdeaActions({ workspace, ui, dialogs, focus, graphActions, selection, openAlignMenu, clipboard, formatting, ideaGroups, templateActions, nodes }) {
  const { currentMap, selectedNodeId, selectedNodeIds } = workspace;
  const { setEditingNodeId, setDetailNodeId, setFormatPanelOpen } = ui;
  const { handleAddChildNode, handleAddSiblingNode, handleToggleStar } = graphActions;
  const { visibility } = focus;
  const node = nodes.find((item) => item.id === selectedNodeId);
  if (!currentMap || !node) return [];
  const isRoot = Boolean(node.is_root) || node.id === currentMap.root_node_id;
  const single = selectedNodeIds.length < 2;
  return [
    single ? [
      { id: 'child', label: 'Add child', icon: Plus, shortcut: 'Tab', onSelect: () => handleAddChildNode(node.id, 'New Idea', true) },
      { id: 'sibling', label: 'Add sibling', icon: Plus, shortcut: 'Enter', disabled: isRoot, onSelect: () => handleAddSiblingNode(node.id) },
      { id: 'sibling-before', label: 'Add sibling above', icon: Plus, shortcut: '⇧Enter', disabled: isRoot, onSelect: () => handleAddSiblingNode(node.id, { before: true }) },
      { id: 'rename', label: 'Rename', icon: Pencil, shortcut: 'E', onSelect: () => setEditingNodeId(node.id) },
      { id: 'details', label: 'Open details', icon: FileText, shortcut: 'D', onSelect: () => setDetailNodeId(node.id) },
      { id: 'star', label: node.is_starred ? 'Remove star' : 'Star', icon: Star, shortcut: 'S', onSelect: () => handleToggleStar(node.id) }
    ] : [
      { id: 'star', label: 'Star or remove star', icon: Star, shortcut: 'S', onSelect: selection.toggleStar },
      { id: 'align', label: 'Align…', icon: AlignStartVertical, onSelect: openAlignMenu }
    ],
    [
      { id: 'cut', label: 'Cut', icon: Scissors, shortcut: `${MODIFIER_KEY}X`, disabled: selectedNodeIds.includes(currentMap.root_node_id), onSelect: clipboard.cut },
      ...(clipboard.cutNodeIds ? [{ id: 'cancel-cut', label: 'Cancel cut', icon: X, shortcut: 'Esc', onSelect: clipboard.cancelCut }] : []),
      { id: 'copy', label: 'Copy', icon: Copy, shortcut: `${MODIFIER_KEY}C`, onSelect: clipboard.copy },
      { id: 'paste', label: 'Paste', icon: ClipboardPaste, shortcut: `${MODIFIER_KEY}V`, onSelect: clipboard.paste },
      { id: 'duplicate', label: 'Duplicate', icon: CopyPlus, shortcut: `${MODIFIER_KEY}D`, disabled: selectedNodeIds.includes(currentMap.root_node_id), onSelect: clipboard.duplicate },
      { id: 'paste-text', label: 'Paste text as branches…', icon: ListTree, onSelect: () => clipboard.openTextDialog() }
    ],
    [
      { id: 'format', label: 'Format…', icon: Palette, onSelect: () => setFormatPanelOpen(true) },
      { id: 'copy-style', label: 'Copy style', icon: Paintbrush, shortcut: `${ALT_MODIFIER_KEY}C`, onSelect: () => formatting.copyStyle() },
      { id: 'paste-style', label: 'Paste style', icon: ClipboardPaste, shortcut: `${ALT_MODIFIER_KEY}V`, disabled: !formatting.canPaste, onSelect: () => formatting.pasteStyle() }
    ],
    [
      { id: 'move', label: 'Move to…', icon: FolderInput, disabled: single && isRoot, onSelect: selection.requestMove }
    ],
    [
      { id: 'select-branch', label: single ? 'Select branch' : 'Select branches', icon: GitBranch,
        disabled: !selection.hasBranches, onSelect: () => selection.selectRelated('branch') },
      { id: 'select-children', label: 'Select children', icon: ListTree,
        disabled: !selection.hasBranches, onSelect: () => selection.selectRelated('children') },
      { id: 'select-siblings', label: 'Select siblings', icon: Network,
        disabled: !selectedNodeIds.some((id) => visibility.parents.has(id)), onSelect: () => selection.selectRelated('siblings') }
    ],
    [
      { id: 'boundary', label: 'Add boundary', icon: SquareDashed, onSelect: () => ideaGroups.add('boundary') },
      { id: 'summary', label: 'Add summary', icon: Braces, onSelect: () => ideaGroups.add('summary') },
      ...(single ? ideaGroups.around() : []).map(({ id, name }) => ({ id: `group-${id}`, label: `Edit ${name}…`, icon: Settings2,
        onSelect: () => ideaGroups.open(id, { focus: 'menu' }) }))
    ],
    templateActions.branchActions,
    [
      { id: 'export-image', label: single ? 'Export branch…' : 'Export branches…', keywords: 'image pdf png svg print picture', icon: ImageDown, onSelect: () => dialogs.setVisualExport({ scope: 'selection' }) }
    ],
    [
      { id: 'delete', label: single ? 'Delete…' : `Delete ${selectedNodeIds.length} ideas…`, icon: Trash2, shortcut: 'Del', danger: true, disabled: single && isRoot, onSelect: selection.requestDelete }
    ]
  ];
}
