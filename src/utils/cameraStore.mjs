export function createCameraStore(initial) {
  let snapshot = Object.freeze({ ...initial });
  const listeners = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(update) {
      const next = typeof update === 'function' ? update(snapshot) : update;
      if (!next || ![next.x, next.y, next.zoom].every(Number.isFinite) || next.zoom <= 0) return;
      if (next.x === snapshot.x && next.y === snapshot.y && next.zoom === snapshot.zoom) return;
      snapshot = Object.freeze({ x: next.x, y: next.y, zoom: next.zoom });
      for (const listener of listeners) listener();
    }
  };
}

// The map's zoom range, from a whole-project overview to close reading.
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2.4;
export const clampZoom = (zoom) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

// The camera that shows world point (worldX, worldY) at screen point
// (screenX, screenY) at the given zoom.
export function cameraShowing(worldX, worldY, screenX, screenY, zoom) {
  return { zoom, x: screenX - worldX * zoom, y: screenY - worldY * zoom };
}

// How much larger than its card the button that collapses a branch is drawn, so
// that it can still be pressed on a map zoomed far out: at least 24 px wide for a
// finger and 20 px for a mouse, down to about a third of the usual zoom. It never fills
// the gap to the next column, where the grip that reconnects a branch sits. In
// steps, because each new value restyles every card.
const BRANCH_BUTTON_ROOM = 72;
export function branchButtonScale(zoom, touch) {
  const [width, wanted] = touch ? [44, 24] : [28, 20];
  const scale = Math.ceil((wanted / (width * zoom)) * 5) / 5;
  return Math.max(1, Math.min(scale, Math.floor((BRANCH_BUTTON_ROOM / width) * 5) / 5));
}

// Below this zoom an idea's label is under 11.5 px, too small to read on a phone.
export const READABLE_ZOOM = 0.85;

// The camera for a map too large to show whole at a readable zoom: centered on
// one idea, but without panning past the map's edges into empty canvas.
export function cameraWithin(bounds, focus, area, zoom, margin) {
  const place = (min, max, center, size) => {
    if ((max - min) * zoom + margin * 2 <= size) return size / 2 - (min + max) / 2 * zoom;
    return Math.min(margin - min * zoom, Math.max(size - margin - max * zoom, size / 2 - center * zoom));
  };
  return { zoom, x: place(bounds.minX, bounds.maxX, focus.x, area.width), y: place(bounds.minY, bounds.maxY, focus.y, area.height) };
}

// Zoom by a factor within the zoom range, keeping the world point under
// (screenX, screenY) in place: the cursor for a wheel, the center for a button.
export function zoomCameraAt(camera, screenX, screenY, factor) {
  return cameraShowing((screenX - camera.x) / camera.zoom, (screenY - camera.y) / camera.zoom,
    screenX, screenY, clampZoom(camera.zoom * factor));
}
