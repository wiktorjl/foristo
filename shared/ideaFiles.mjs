import { assetLinks, formatAssetLink, replaceAssetLinks } from './assetLinks.mjs';

/** The files some ideas use: attached, or linked in their notes. @param {any[]} nodes @returns {Set<string>} */
export const usedFiles = (nodes) => new Set(nodes.flatMap((node) => [...(node.asset_ids || []), ...assetLinks(node.description || '').keys()]));

/**
 * An idea whose files have other ids in the project or template it is copied
 * to. Files without a new id are gone: they are detached, but a link in the
 * notes stays, because it is part of the text.
 * @param {any} node @param {Record<string, string>} ids
 */
export function withFiles(node, ids) {
  return { ...node,
    description: replaceAssetLinks(node.description, (id) => ids[id] && formatAssetLink(ids[id])),
    asset_ids: node.asset_ids.map((id) => ids[id]).filter(Boolean),
    images: node.images.filter((image) => ids[image.asset_id]).map((image) => ({ ...image, asset_id: ids[image.asset_id] })),
    attachment_labels: Object.fromEntries(Object.entries(node.attachment_labels).filter(([id]) => ids[id]).map(([id, label]) => [ids[id], label])) };
}
