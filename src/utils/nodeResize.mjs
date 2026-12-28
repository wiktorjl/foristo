import { MAX_NODE_SIZE } from '../../shared/nodeSize.mjs';
import { getNodeDimensions } from './edgeRouter.js';

export function nodeGeometry(node) {
  return { x: node.x, y: node.y, width: node.width || 0, height: node.height || 0 };
}

// Keep the opposite corner fixed, using world coordinates rather than screen pixels.
export function resizeNode(node, dx, dy, showThumbnails = true) {
  const initial = getNodeDimensions(node, showThumbnails);
  const minimum = getNodeDimensions({ ...node, width: 0, height: 0 }, showThumbnails);
  const width = Math.min(MAX_NODE_SIZE, Math.max(minimum.width, Math.round(initial.width + dx)));
  const requested = { ...node, width, height: 0 };
  const height = Math.min(MAX_NODE_SIZE, Math.max(getNodeDimensions(requested, showThumbnails).height, Math.round(initial.height + dy)));
  const size = getNodeDimensions({ ...requested, height }, showThumbnails);
  if (size.width === initial.width && size.height === initial.height) return nodeGeometry(node);
  return {
    width,
    height,
    x: node.x + (size.width - initial.width) / 2,
    y: node.y + (size.height - initial.height) / 2
  };
}
