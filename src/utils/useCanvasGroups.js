import { useEffect, useMemo, useRef } from 'react';
import { groupName } from './groupEdits.mjs';
import { READABLE_ZOOM, zoomCameraAt } from './cameraStore.mjs';
import { isMobileLayout } from './responsiveLayout.mjs';
import useStableCallbacks from './useStableCallbacks';

const MARGIN = 16;

// How the canvas opens, names and leaves boundaries and summaries. ideaGroups
// (useIdeaGroups) holds which one is open and saves the edits; placedGroups are
// those with something to draw.
export default function useCanvasGroups({ ideaGroups, placedGroups, nodes, selectedNodeId, starredOnlyFilter, containerRef, setCamera, onUndo, onRedo }) {
  const { current, open, close } = ideaGroups;
  const shown = current && placedGroups.find((item) => item.group.id === current.group.id);
  const starredIds = useMemo(() => starredOnlyFilter ? new Set(nodes.filter((node) => node.is_starred).map((node) => node.id)) : null, [starredOnlyFilter, nodes]);

  // A press elsewhere on the map closes it, once a label being written is saved.
  const closeRef = useRef(close);
  closeRef.current = close;
  const isOpen = Boolean(shown);
  useEffect(() => {
    const canvas = containerRef.current;
    if (!isOpen || !canvas) return;
    const leave = (event) => {
      if (event.target.closest('[data-group-part]')) return;
      const active = document.activeElement;
      if (active?.closest('[data-group-part]')) active.blur();
      closeRef.current();
    };
    canvas.addEventListener('pointerdown', leave, true);
    return () => canvas.removeEventListener('pointerdown', leave, true);
  }, [isOpen, containerRef]);

  // Returns the keyboard to what opened the settings.
  const leaveByKeyboard = (groupId) => {
    const label = current?.focus === 'label' ? containerRef.current?.querySelector(`[data-group-label="${CSS.escape(groupId)}"]`) : null;
    close({ focus: !label });
    label?.focus({ preventScroll: true });
  };
  const onKey = (event, groupId) => {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y')) (key === 'y' || event.shiftKey ? onRedo : onUndo)();
    else if (event.metaKey || event.ctrlKey || event.altKey) return;
    else if (event.target.dataset.groupLabel === undefined) return;
    else if (key === 'f2') open(groupId, { naming: true });
    else if (key === 'escape') close({ focus: true });
    else if ((key === 'delete' || key === 'backspace') && current?.group.id === groupId) current.remove();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const actions = useStableCallbacks({
    onOpen: (id, by) => open(id, { focus: by === 'keyboard' ? 'label' : false }),
    onRename: (id) => open(id, { naming: true }),
    onKey,
    onCommitLabel: (id, text, byKeyboard) => {
      if (text !== null && current?.group.id === id) current.change({ label: text.trim() });
      close({ focus: byKeyboard });
    },
    // Moves the map just far enough to show the label being written: on touch
    // screens in the half that the keyboard leaves free, on phones at a readable size.
    onReveal: (element) => {
      const view = containerRef.current.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const bottom = window.matchMedia('(pointer: coarse)').matches ? view.top + view.height * 0.45 : view.bottom - 90;
      const x = Math.max(view.left + MARGIN - box.left, Math.min(0, view.right - MARGIN - box.right));
      const y = Math.max(view.top + MARGIN - box.top, Math.min(0, bottom - box.bottom));
      setCamera((camera) => {
        const near = isMobileLayout() && camera.zoom < READABLE_ZOOM
          ? zoomCameraAt(camera, box.left - view.left, box.top - view.top, READABLE_ZOOM / camera.zoom) : camera;
        return x || y ? { ...near, x: near.x + x, y: near.y + y } : near;
      });
    }
  });

  const around = placedGroups.filter((item) => item.memberIds.includes(selectedNodeId)).map((item) => groupName(item.group));
  return {
    actions, starredIds,
    openId: shown && !current.naming ? current.group.id : null,
    namingId: shown && current.naming ? current.group.id : null,
    popover: shown ? { current, memberIds: shown.memberIds, onClose: () => leaveByKeyboard(current.group.id), onKey: (event) => onKey(event, current.group.id) } : null,
    announcement: around.length ? `. In ${around.reverse().join(', ')}` : ''
  };
}
