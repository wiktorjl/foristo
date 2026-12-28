// Desktop node details open as a drawer docked to the right of the canvas or,
// when maximized, as a centered modal. Each layout remembers its own size on
// this device. styles.css applies the same bounds, so a smaller window narrows
// the panel without forgetting its size.

export const DETAIL_PANEL_SIZE_KEY = 'turbo_detail_panel_size';

export const DRAWER_DEFAULT_WIDTH = 432;
const DRAWER_MIN_WIDTH = 360;
// A wide drawer leaves room for the canvas toolbar, which does not wrap on
// wide screens (656px, its 32px padding and a 6px gap to the drawer).
const DRAWER_CANVAS_ROOM = 700;

// The modal is 1200px wide and fills the window height until resized. It
// stays wide enough for its toolbar, which labels each tool (about 530px).
const MODAL_MIN_WIDTH = 560;
const MODAL_MIN_HEIGHT = 320;
const MODAL_GUTTER = 48;

export const RESIZE_STEP = 10;
export const RESIZE_STEP_LARGE = 40;

const CSS_VARIABLES = {
  drawerWidth: '--detail-drawer-width',
  modalWidth: '--detail-modal-width',
  modalHeight: '--detail-modal-height'
};

// Resetting a layout returns it to the stylesheet's default size.
export const DEFAULT_LAYOUT_SIZE = {
  drawer: { drawerWidth: undefined },
  modal: { modalWidth: undefined, modalHeight: undefined }
};

const clamp = (value, { min, max }) => Math.round(Math.min(max, Math.max(min, value)));

export function detailPanelBounds(layout, { viewportWidth, viewportHeight }) {
  if (layout === 'drawer') {
    return { width: { min: DRAWER_MIN_WIDTH, max: Math.max(DRAWER_DEFAULT_WIDTH, viewportWidth - DRAWER_CANVAS_ROOM) } };
  }
  const maxWidth = viewportWidth - MODAL_GUTTER;
  const maxHeight = viewportHeight - MODAL_GUTTER;
  return {
    width: { min: Math.min(MODAL_MIN_WIDTH, maxWidth), max: maxWidth },
    height: { min: Math.min(MODAL_MIN_HEIGHT, maxHeight), max: maxHeight }
  };
}

// The drawer's rendered width for a saved size.
export function drawerWidth(size, viewport) {
  return clamp(size.drawerWidth ?? DRAWER_DEFAULT_WIDTH, detailPanelBounds('drawer', viewport).width);
}

// Pointer movement on an edge ('w', 'se', ...) as a change in size. The drawer
// is anchored to the right. The modal stays centered and grows on both sides,
// so the dragged edge keeps up with the pointer.
export function pointerResizeChange(layout, edge, dx, dy) {
  if (layout === 'drawer') return { width: -dx };
  const change = {};
  if (/[ew]/.test(edge)) change.width = (edge.includes('e') ? 2 : -2) * dx;
  if (/[ns]/.test(edge)) change.height = (edge.includes('s') ? 2 : -2) * dy;
  return change;
}

// Returns only the dimensions that changed, so a width-only resize keeps a
// modal that has never been resized vertically at the full window height.
export function resizedDetailPanel(layout, start, change, bounds) {
  if (layout === 'drawer') return { drawerWidth: clamp(start.width + (change.width ?? 0), bounds.width) };
  const size = {};
  if (change.width !== undefined) size.modalWidth = clamp(start.width + change.width, bounds.width);
  if (change.height !== undefined) size.modalHeight = clamp(start.height + change.height, bounds.height);
  return size;
}

export function mergeDetailPanelSize(size, patch) {
  return Object.fromEntries(Object.entries({ ...size, ...patch }).filter(([, value]) => value !== undefined));
}

export function detailPanelStyle(size) {
  return Object.fromEntries(Object.entries(CSS_VARIABLES)
    .filter(([key]) => size[key] !== undefined)
    .map(([key, name]) => [name, `${size[key]}px`]));
}

export function applyDetailPanelStyle(element, size) {
  for (const [key, name] of Object.entries(CSS_VARIABLES)) {
    if (size[key] === undefined) element.style.removeProperty(name);
    else element.style.setProperty(name, `${size[key]}px`);
  }
}

// Storage is looked up inside the try: reading localStorage itself can throw.
export function readDetailPanelSize(storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(DETAIL_PANEL_SIZE_KEY) || '{}');
    return Object.fromEntries(Object.keys(CSS_VARIABLES)
      .filter((key) => Number.isFinite(saved?.[key]) && saved[key] > 0)
      .map((key) => [key, Math.round(saved[key])]));
  } catch {
    return {};
  }
}

export function writeDetailPanelSize(size, storage) {
  try {
    const target = storage ?? localStorage;
    if (Object.keys(size).length) target.setItem(DETAIL_PANEL_SIZE_KEY, JSON.stringify(size));
    else target.removeItem(DETAIL_PANEL_SIZE_KEY);
  } catch {
    // Resizing still works for this visit when storage is unavailable.
  }
}
