import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { moveBranch } from './branchMove.mjs';
import { branchVisibility, revealAncestors } from './branchVisibility.mjs';
import { openCutChannel } from './cutChannel.mjs';
import { copyBranches, outlineBranches, placeBranches, readBranches } from './ideaBranches.mjs';
import { clipHtml, clipInHtml, clipText, createClip, fileName, readClip, unchangedSince } from './ideaClipboard.mjs';
import { canRestoreIdeas } from './nodeContentUndo.mjs';
import { clientId } from './randomId.mjs';
import { readClipboard, writeClipboard } from './systemClipboard.mjs';
import { childrenEdges, descendants, isHierarchy } from '../../shared/hierarchy.mjs';
import { usedFiles, withFiles } from '../../shared/ideaFiles.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { outlineRows, parseTextOutline } from '../../shared/textOutline.mjs';
import { brand } from '../../shared/branding.mjs';

// An idea's notes hold at most this much text.
export const MAX_PASTED_TEXT = 2_000_000;
// Pasted text with more ideas than this is shown before it is added.
const MAX_UNSEEN_IDEAS = 50;

const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;
const lines = (text) => text.replace(/\r\n?/g, '\n').trim();

function describe({ rootIds, nodes }) {
  const inside = nodes.length - rootIds.length;
  const name = rootIds.length === 1 ? `“${nodes.find((node) => node.id === rootIds[0]).label}”` : `${rootIds.length} ideas`;
  return inside ? `${name} with ${inside} inside` : name;
}

function listNames(names) {
  const shown = [...new Set(names)].slice(0, 3);
  return names.length > shown.length ? `${shown.join(', ')} and ${names.length - shown.length} more` : shown.join(', ');
}

// Copying, cutting, pasting and duplicating the selected ideas, and pasting
// text as ideas.
//
// A cut changes nothing until it is pasted. Within the project, pasting moves
// the ideas themselves, so they keep their history and connections. In another
// project it adds copies with their files, and only when those are saved are the
// originals removed, unless they changed since the cut. One undo reverses both.
export default function useIdeaClipboard({ workspace, persistence, ui, undo, camera, bulkActions, showToast }) {
  const { user, currentMap, currentMapIdRef, selectedNodeId, selectedNodeIds, setSelection, collapsedBranches, setCollapsedBranches } = workspace;
  const { hierarchySaveRef, accountEpochRef, getSaveLifecycle, persistBranchMove, savePositions, acceptWriteResponse } = persistence;
  const { undoStackRef, redoStackRef, writeUndoStacks, pushUndoAction } = undo;
  const { insertIdeas, deleteIdeas } = bulkActions;

  // The last copy made in this tab, for browsers that keep the clipboard from
  // the app or strip what it does not know.
  const copiedRef = useRef(null);
  const [cut, setCutState] = useState(null);
  const cutRef = useRef(null);
  const setCut = (value) => { cutRef.current = value; setCutState(value); };
  // Cuts that were pasted or cancelled. Pasting them again makes copies.
  const spentRef = useRef(new Set());
  const channelRef = useRef(null);
  const lastPasteRef = useRef(null);
  const copyingFilesRef = useRef(false);
  const [textDialog, setTextDialog] = useState(null);

  const graphOf = (mapId) => hierarchySaveRef.current.graph(mapId);
  const isRoot = (node) => Boolean(node?.is_root) || node?.id === currentMap?.root_node_id;

  const finishCut = (id, { tell = true } = {}) => {
    spentRef.current.add(id);
    if (cutRef.current?.id === id) setCut(null);
    if (tell) channelRef.current?.spend(id);
  };

  // --- Copy and cut ---

  const take = (cutting) => {
    const graph = graphOf(currentMap?.id);
    const present = new Set(graph?.nodes.map((node) => node.id));
    const ids = topmostIdeas(graph?.edges || [], selectedNodeIds.filter((id) => present.has(id)));
    if (!ids.length) return null;
    if (cutting && graph.nodes.some((node) => ids.includes(node.id) && isRoot(node))) {
      showToast('The root idea can be copied, but not cut.');
      return null;
    }
    const branches = readBranches(graph.nodes, graph.edges, ids);
    if (!canRestoreIdeas([...branches.nodes, ...branches.edges])) {
      showToast(`These branches are too large to ${cutting ? 'cut' : 'copy'} in one step. Select fewer ideas at a time.`);
      return null;
    }
    const clip = createClip(graph, ids, { id: clientId('clip'), cut: cutting, source: { mapId: currentMap.id, title: currentMap.title } });
    if (cutRef.current) finishCut(cutRef.current.id);
    if (cutting) setCut({ id: clip.id, mapId: currentMap.id, clip, nodeIds: new Set(clip.nodes.map((node) => node.id)) });
    copiedRef.current = { clip, text: clipText(clip), html: clipHtml(clip) };
    lastPasteRef.current = null;
    return copiedRef.current;
  };
  const taken = ({ clip }) => clip.cut ? `Cut ${describe(clip)}. It stays here until you paste it.` : `Copied ${describe(clip)}`;
  // From a clipboard event, whose data must be set before it returns.
  const takeInto = (cutting) => (transfer) => {
    const copied = take(cutting);
    if (!copied) return false;
    transfer.setData('text/plain', copied.text);
    transfer.setData('text/html', copied.html);
    showToast(taken(copied));
    return true;
  };
  const takeFromMenu = (cutting) => async () => {
    const copied = take(cutting);
    if (!copied) return;
    const written = await writeClipboard(copied);
    showToast(written ? taken(copied) : `${taken(copied).replace(/\.$/, '')}. You can paste it in this tab only, because the browser did not let ${brand.name} use the clipboard.`);
  };
  const cancelCut = () => {
    if (!cutRef.current) return false;
    finishCut(cutRef.current.id);
    showToast('The cut was cancelled');
    return true;
  };

  // --- Paste ---

  // Below the selected idea. Pasting the same again right away adds a sibling
  // instead of nesting it in what was just pasted.
  const pasteParent = (key) => {
    const { nodes } = graphOf(currentMap.id);
    const last = lastPasteRef.current;
    const again = last && last.key === key && last.mapId === currentMap.id && last.rootIds.length === selectedNodeIds.length
      && last.rootIds.every((id) => selectedNodeIds.includes(id));
    return nodes.find((node) => node.id === (again ? last.parentId : selectedNodeId)) || nodes.find(isRoot) || nodes[0];
  };
  const add = (branch, parentId, key, message) => {
    const graph = graphOf(currentMap.id);
    const nodes = placeBranches(graph.nodes, branch, { parentId, edges: graph.edges, showThumbnails: ui.showThumbnails });
    const added = insertIdeas({ ...branch, nodes }, { message });
    if (!added) return null;
    lastPasteRef.current = { key, mapId: currentMap.id, parentId, rootIds: branch.rootIds };
    const first = nodes.find((node) => node.id === branch.rootIds[0]);
    camera.centerOnWorldPoint(first.x, first.y);
    return added;
  };

  const moveHere = (clip) => {
    const mapId = currentMap.id;
    const graph = graphOf(mapId);
    const parent = pasteParent(clip.id);
    const moving = readBranches(graph.nodes, graph.edges, clip.rootIds);
    const movingIds = new Set(moving.nodes.map((node) => node.id));
    if (movingIds.has(parent.id)) {
      showToast('Select an idea outside the cut branch to paste it there.');
      return;
    }
    let edges = graph.edges;
    const moves = [];
    try {
      for (const nodeId of clip.rootIds) {
        const change = moveBranch(graph.nodes, edges, currentMap.root_node_id, nodeId, parent.id, undefined, clientId('edge'));
        edges = change.edges;
        moves.push({ type: 'MOVE_BRANCH', mapId, nodeId, beforeEdge: change.beforeEdge, afterEdge: change.afterEdge });
      }
    } catch (error) { showToast(error.message); return; }
    finishCut(clip.id);
    const placed = placeBranches(graph.nodes.filter((node) => !movingIds.has(node.id)), { ...moving, rootIds: clip.rootIds },
      { parentId: parent.id, edges: graph.edges.filter((edge) => !movingIds.has(edge.target_node_id)), showThumbnails: ui.showThumbnails });
    const position = ({ id, x, y }) => ({ id, x, y });
    const positions = new Map(placed.map((node) => [node.id, position(node)]));
    const message = `Moved ${describe({ rootIds: clip.rootIds, nodes: moving.nodes })}`;
    hierarchySaveRef.current.editNodes(mapId, (rows) => rows.map((node) => positions.has(node.id) ? { ...node, ...positions.get(node.id) } : node));
    hierarchySaveRef.current.editEdges(mapId, edges);
    pushUndoAction({ type: 'COMPOUND', mapId, message, entries: [...moves,
      { type: 'MOVE_NODES', mapId, beforePositions: moving.nodes.map(position), afterPositions: [...positions.values()] }] });
    const { parents } = branchVisibility(graph.nodes, edges, collapsedBranches);
    setCollapsedBranches((current) => revealAncestors(current, parent.id, parents));
    setSelection(clip.rootIds);
    const first = positions.get(clip.rootIds[0]);
    camera.centerOnWorldPoint(first.x, first.y);
    showToast(message, true);
    for (const move of moves) persistBranchMove(mapId, move.nodeId, move.beforeEdge, move.afterEdge).then(acceptWriteResponse).catch(() => {});
    savePositions(mapId, [...positions.values()]).catch(() => {});
  };

  // Copies the files that pasted ideas use into this project. Returns their new
  // ids and the names of those that are gone, or null when nothing can be pasted.
  const bringFiles = async (clip) => {
    const mapId = currentMap.id;
    const files = [...usedFiles(clip.nodes)];
    const here = clip.source.mapId === mapId ? usedFiles(graphOf(mapId).nodes) : new Set();
    if (files.every((id) => here.has(id))) return { ids: Object.fromEntries(files.map((id) => [id, id])), missing: [] };
    if (copyingFilesRef.current) { showToast(`${brand.name} is still copying the files of your last paste.`); return null; }
    copyingFilesRef.current = true;
    const epoch = accountEpochRef.current;
    showToast(`Copying ${count(files.length, 'file')}…`);
    try {
      const { assets, missing } = await api.copyAssets(mapId, { sourceMapId: clip.source.mapId }, files);
      if (accountEpochRef.current !== epoch) return null;
      if (currentMapIdRef.current === mapId) return { ids: assets, missing: missing.map(({ id, name }) => name || fileName(clip, id)) };
      discardFiles(mapId, clip, assets);
      showToast('Nothing was pasted, because you opened another project meanwhile.');
    } catch (error) {
      if (accountEpochRef.current !== epoch) return null;
      if (error.code === 'SOURCE_NOT_FOUND') return { ids: {}, missing: files.map((id) => fileName(clip, id)) };
      showToast(`Nothing was pasted. ${error.message}`);
    } finally { copyingFilesRef.current = false; }
    return null;
  };
  // The server refuses to delete a file that a saved idea or version uses.
  const discardFiles = (mapId, clip, ids) => {
    if (clip.source.mapId === mapId) return;
    const used = usedFiles(graphOf(mapId)?.nodes || []);
    for (const id of Object.values(ids)) if (!used.has(id)) api.deleteAsset(mapId, id).catch(() => {});
  };

  // After waiting for files, this must act on the workspace as it is then.
  const addClipRef = useRef(null);
  addClipRef.current = (clip, { ids, missing }, moving, note) => {
    const { edges } = graphOf(currentMap.id);
    const parent = pasteParent(clip.id);
    const branch = copyBranches({ ...clip, nodes: clip.nodes.map((node) => withFiles(node, ids)) },
      { mapId: currentMap.id, parentId: parent.id, order: childrenEdges(edges, parent.id).length });
    const left = missing.length ? ` ${count(missing.length, 'file')} could not be copied, because ${missing.length === 1 ? 'it no longer exists' : 'they no longer exist'}: ${listNames(missing)}.` : '';
    const message = `Pasted ${describe(clip)}${left || note ? '.' : ''}${left}${note ? ` ${note}` : ''}`;
    const added = add(branch, parent.id, clip.id, message);
    if (!added) { discardFiles(currentMap.id, clip, ids); return; }
    if (moving && !spentRef.current.has(clip.id)) finishMove(clip, added, left);
  };

  const pasteClip = async (clip, note = '') => {
    const mapId = currentMap.id;
    const moving = clip.cut && !spentRef.current.has(clip.id);
    if (moving && clip.source.mapId === mapId) {
      const present = new Set(graphOf(mapId).nodes.map((node) => node.id));
      if (clip.rootIds.every((id) => present.has(id))) return moveHere(clip);
    }
    if (!canRestoreIdeas([...clip.nodes, ...clip.edges])) {
      showToast('These branches are too large to paste in one step. Copy fewer ideas at a time.');
      return;
    }
    const files = await bringFiles(clip);
    if (files) addClipRef.current(clip, files, moving && clip.source.mapId !== mapId, note);
  };

  // --- The other half of moving ideas to another project ---

  const finishMove = async (clip, { action, saved }, left) => {
    const own = cutRef.current?.id === clip.id ? cutRef.current : null;
    // Other tabs are told only when no removal will be asked of them.
    finishCut(clip.id, { tell: Boolean(own) });
    const epoch = accountEpochRef.current;
    const from = clip.source.title ? `“${clip.source.title}”` : 'the other project';
    const name = describe(clip);
    try { await saved; } catch {
      if (accountEpochRef.current === epoch) showToast(`Pasted ${name}, but it is not saved yet, so the originals stay in ${from}.`);
      return;
    }
    const pasted = () => accountEpochRef.current === epoch && undoStackRef.current.includes(action);
    if (!pasted()) return;
    const message = `Moved ${name} from ${from}`;
    const removed = own ? await removeOriginals(own, (entry) => {
      // One undo takes the copies away and brings the originals back.
      if (!pasted()) { pushUndoAction(entry); return; }
      writeUndoStacks(undoStackRef.current.map((item) => item !== action ? item
        : { type: 'COMPOUND', mapId: action.mapId, message, entries: [action, entry] }), redoStackRef.current);
    }, pasted) : await channelRef.current?.removeElsewhere(clip.id);
    if (accountEpochRef.current !== epoch) return;
    if (removed) showToast(`${message}.${left}${removed.links ? ` ${count(removed.links, 'link')} to ideas that stayed there ${removed.links === 1 ? 'was' : 'were'} removed.` : ''}`, currentMapIdRef.current === action.mapId);
    else if (removed === false) showToast(`Pasted ${name}. The originals stay in ${from}, because they changed after you cut them or could not be checked.${left}`);
    else { channelRef.current?.spend(clip.id); showToast(`Pasted ${name}. The originals stay in ${from}, because the tab you cut them in was closed or reloaded.${left}`); }
  };

  // Removes cut ideas from the project they were in, if they are still exactly
  // what was pasted. Resolves with false when they stay.
  const removeOriginals = async ({ mapId, clip }, record, wanted = () => true) => {
    if (!await getSaveLifecycle().flushAll()) return false;
    let saved;
    try { saved = await api.getMap(mapId); } catch { return false; }
    const local = graphOf(mapId);
    if (!wanted() || !local || !unchangedSince(clip, local) || !unchangedSince(clip, saved)) return false;
    const inside = new Set(clip.nodes.map((node) => node.id));
    const links = local.edges.filter((edge) => !isHierarchy(edge) && inside.has(edge.source_node_id) !== inside.has(edge.target_node_id)).length;
    return await deleteIdeas(clip.rootIds, { mapId, message: null, record }) && { links };
  };

  const removeForOtherTab = useRef(null);
  removeForOtherTab.current = (id) => {
    const own = cutRef.current;
    if (own?.id !== id) return null;
    finishCut(id, { tell: false });
    return removeOriginals(own, pushUndoAction).then((removed) => {
      if (removed) showToast(`Moved ${describe(own.clip)} to another project`, currentMapIdRef.current === own.mapId);
      return Boolean(removed);
    });
  };
  const spentElsewhere = useRef(null);
  spentElsewhere.current = (id) => finishCut(id, { tell: false });

  useEffect(() => {
    if (!user?.id) return undefined;
    const channel = openCutChannel(`turbo-cut:${document.baseURI}:${user.id}`, {
      remove: (id) => removeForOtherTab.current(id), spent: (id) => spentElsewhere.current(id) });
    channelRef.current = channel;
    return () => {
      // Another account must not find this one's ideas.
      channel.close();
      channelRef.current = null;
      copiedRef.current = null;
      lastPasteRef.current = null;
      setCut(null);
      setTextDialog(null);
    };
  }, [user?.id]);

  // --- Text ---

  const addOutline = (ideas, parentId, key) => {
    const { nodes, edges } = graphOf(currentMap.id);
    const parent = nodes.find((node) => node.id === parentId) || nodes.find(isRoot) || nodes[0];
    const branch = outlineBranches(ideas, { mapId: currentMap.id, parentId: parent.id, order: childrenEdges(edges, parent.id).length,
      color: isRoot(parent) ? 'default' : parent.color || 'default' });
    return Boolean(add(branch, parent.id, key, `Added ${branch.nodes.length === 1 ? `“${branch.nodes[0].label}”` : `${branch.nodes.length} ideas`}`));
  };
  const pasteText = (text) => {
    if (text.length > MAX_PASTED_TEXT) {
      showToast(`This text is too long to paste. Paste at most ${MAX_PASTED_TEXT.toLocaleString()} characters at a time.`);
      return;
    }
    const key = `text:${text}`;
    const parent = pasteParent(key);
    const { ideas, notices } = parseTextOutline(text);
    if (notices.length || outlineRows(ideas).length > MAX_UNSEEN_IDEAS) openTextDialog({ text, parentId: parent.id });
    else if (ideas.length) addOutline(ideas, parent.id, key);
  };
  const openTextDialog = ({ text = '', parentId = selectedNodeId, refused = false } = {}) => {
    const { nodes } = graphOf(currentMap.id);
    const parent = nodes.find((node) => node.id === parentId) || nodes.find(isRoot) || nodes[0];
    setTextDialog({ mapId: currentMap.id, text, parentId: parent.id, parentLabel: parent.label, refused });
  };

  const paste = ({ text, html }, note) => {
    if (!graphOf(currentMap?.id)?.nodes.length) return;
    const own = copiedRef.current;
    const json = clipInHtml(html) || (own && text && lines(text) === lines(own.text) ? clipInHtml(own.html) : null);
    if (json) {
      let clip;
      try { clip = readClip(json); } catch (error) { showToast(error.message); return; }
      return pasteClip(clip, note);
    }
    if (text?.trim()) pasteText(text);
  };

  const pasteFromMenu = async () => {
    const mapId = currentMap?.id;
    const found = await readClipboard();
    if (currentMapIdRef.current !== mapId) return;
    if (found?.html || found?.text?.trim()) pasteRef.current(found);
    else if (found) showToast(found.image ? 'Add images under Files in the idea’s details, or paste them on the map with the keyboard.' : 'The clipboard has nothing to paste.');
    else if (copiedRef.current) pasteRef.current({ html: copiedRef.current.html, text: '' }, `The browser did not let ${brand.name} read the clipboard, so this is what you last copied in this tab.`);
    else openTextDialog({ refused: true });
  };
  const pasteRef = useRef(null);
  pasteRef.current = paste;

  // --- Duplicate ---

  const duplicate = () => {
    const mapId = currentMap?.id;
    const graph = graphOf(mapId);
    if (!graph) return;
    const ids = topmostIdeas(graph.edges, graph.nodes.filter((node) => selectedNodeIds.includes(node.id)).map((node) => node.id));
    if (!ids.length) return;
    if (graph.nodes.some((node) => ids.includes(node.id) && isRoot(node))) {
      showToast('The root idea cannot be duplicated. Copy it and paste it below another idea.');
      return;
    }
    const source = readBranches(graph.nodes, graph.edges, ids);
    const branch = copyBranches(source, { mapId });
    // Each copy follows its original. The last goes first, so that it does not
    // move the places of the others.
    const places = graph.edges.filter((edge) => isHierarchy(edge) && source.rootIds.includes(edge.target_node_id))
      .sort((a, b) => b.sort_order - a.sort_order)
      .map((edge) => ({ id: clientId('edge'), map_id: mapId, source_node_id: edge.source_node_id, target_node_id: branch.ids.get(edge.target_node_id),
        kind: 'hierarchy', sort_order: edge.sort_order + 1, label: '', created_at: new Date().toISOString() }));
    const placed = [];
    for (const rootId of source.rootIds) {
      const original = graph.nodes.find((node) => node.id === rootId);
      const copyId = branch.ids.get(rootId);
      const inside = new Set(descendants(branch.edges, copyId));
      placed.push(...placeBranches([...graph.nodes, ...placed], { nodes: branch.nodes.filter((node) => inside.has(node.id)), edges: branch.edges, rootIds: [copyId] },
        { at: { x: original.x, y: original.y }, keepShape: true, showThumbnails: ui.showThumbnails }));
    }
    if (!insertIdeas({ nodes: placed, edges: [...places, ...branch.edges], rootIds: branch.rootIds }, { message: `Duplicated ${describe(source)}` })) return;
    const first = placed.find((node) => node.id === branch.rootIds[0]);
    camera.centerOnWorldPoint(first.x, first.y);
  };

  const cutNodeIds = useMemo(() => cut && cut.mapId === currentMap?.id ? cut.nodeIds : null, [cut, currentMap?.id]);
  return {
    // For clipboard events on the map.
    onCopy: takeInto(false), onCut: takeInto(true), onPaste: paste,
    // For menus and buttons.
    copy: takeFromMenu(false), cut: takeFromMenu(true), paste: pasteFromMenu, duplicate,
    cutNodeIds, cancelCut,
    textDialog: textDialog?.mapId === currentMap?.id ? textDialog : null, openTextDialog, closeTextDialog: () => setTextDialog(null),
    addText: (ideas) => addOutline(ideas, textDialog.parentId, null)
  };
}
