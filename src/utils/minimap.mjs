// Map a client-space point on the minimap SVG back to viewBox user units.
// The default SVG preserveAspectRatio ("xMidYMid meet") letterboxes content
// whenever the element's aspect ratio differs from the viewBox, so a linear
// mapping of the whole rectangle would shift clicks toward the center.
export function minimapPointFromClient({ clientX, clientY, rect, viewBox }) {
  const [minX, minY, width, height] = String(viewBox)
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (![minX, minY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    return { x: minX || 0, y: minY || 0 };
  }
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!Number.isFinite(scale) || scale <= 0) return { x: minX, y: minY };
  const offsetX = (rect.width - width * scale) / 2;
  const offsetY = (rect.height - height * scale) / 2;
  const x = Math.min(minX + width, Math.max(minX, minX + (clientX - rect.left - offsetX) / scale));
  const y = Math.min(minY + height, Math.max(minY, minY + (clientY - rect.top - offsetY) / scale));
  return { x, y };
}
