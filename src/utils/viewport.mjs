// Culling only limits mounted elements. Visibility, navigation and editing
// continue to use the complete graph after collapse/focus have been applied.
export const CULLING_THRESHOLD = 200;

export function worldViewport(camera, size, overscan = 200) {
  return {
    minX: (-camera.x - overscan) / camera.zoom,
    minY: (-camera.y - overscan) / camera.zoom,
    maxX: (size.width - camera.x + overscan) / camera.zoom,
    maxY: (size.height - camera.y + overscan) / camera.zoom
  };
}

export function intersectsViewport(bounds, viewport) {
  return bounds.maxX >= viewport.minX && bounds.minX <= viewport.maxX &&
    bounds.maxY >= viewport.minY && bounds.minY <= viewport.maxY;
}

export function containsViewport(outer, inner) {
  return outer.minX <= inner.minX && outer.minY <= inner.minY &&
    outer.maxX >= inner.maxX && outer.maxY >= inner.maxY;
}

export function bufferedViewport(previous, camera, size) {
  const padded = worldViewport(camera, size);
  // Zooming in can keep the camera inside an old overview-sized buffer.
  // Discard that excess scene instead of retaining hundreds of distant cards.
  if (previous && containsViewport(previous, worldViewport(camera, size, 0)) &&
    previous.maxX - previous.minX <= (padded.maxX - padded.minX) * 1.5 &&
    previous.maxY - previous.minY <= (padded.maxY - padded.minY) * 1.5) return previous;
  return padded;
}

export function nodeBounds(node, dimensions) {
  return { minX: node.x - dimensions.width / 2, maxX: node.x + dimensions.width / 2,
    minY: node.y - dimensions.height / 2, maxY: node.y + dimensions.height / 2 };
}

// The router emits absolute M/L/Q/C commands. Their endpoints and control
// points form a conservative bounding hull, including curves whose endpoints
// are both offscreen. Include fullHitPath to retain shared trunk hit targets.
export function pathBounds(path) {
  const coordinates = path.match(/-?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi) || [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < coordinates.length; i += 2) {
    const x = Number(coordinates[i]), y = Number(coordinates[i + 1]);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}
