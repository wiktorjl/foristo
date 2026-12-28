// Notes show an uploaded image through a link to its file: turbo-asset://<id>.
// Such a link protects its file from deletion wherever it stands in the text,
// also in code and in Markdown the app does not render, so exports and imports
// recognise it in the same places.
const LINK = /turbo-asset:\/\/(asset_[a-f0-9]{32})/g;

/** @param {string} assetId */
export const formatAssetLink = (assetId) => `turbo-asset://${assetId}`;

/**
 * The files a text links to, each once, with the image description of the first
 * link that has one.
 * @param {string} text
 * @returns {Map<string, string>} descriptions by file id
 */
export function assetLinks(text) {
  const links = new Map();
  for (const match of text.matchAll(LINK)) {
    const alt = /!\[([^[\]\n]*)\]\([ \t]*<?$/.exec(text.slice(Math.max(0, match.index - 300), match.index))?.[1].trim();
    if (!links.get(match[1])) links.set(match[1], alt || '');
  }
  return links;
}

/**
 * Gives links other addresses. A link whose address is undefined stays as written.
 * @param {string} text
 * @param {(assetId: string) => string | undefined} address
 */
export const replaceAssetLinks = (text, address) => text.replace(LINK, (link, id) => address(id) ?? link);

// A Markdown image or link to an uploaded file, with its optional title.
const MARKDOWN_LINK = /!?\[([^[\]\n]*)\]\([ \t]*<?turbo-asset:\/\/asset_[a-f0-9]{32}>?(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)/g;

/**
 * The text for a copy that leaves the files behind: an image becomes its
 * description and a link its own text, without a size such as "|300". Links to
 * the files `keep` accepts stay.
 * @param {string} text
 * @param {(assetId: string) => boolean} [keep]
 */
export const withoutAssetLinks = (text, keep = () => false) => text
  .replace(MARKDOWN_LINK, (link, label) => [...assetLinks(link).keys()].every(keep) ? link : label.replace(/\|\d+(?:x\d+)?$/, '').trim())
  .replace(LINK, (link, id) => keep(id) ? link : '');
