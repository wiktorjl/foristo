// Links and images in Markdown may use only web and mail addresses or relative
// paths. Schemes such as javascript:, vbscript: or data: would run code or show
// disguised content when opened. Browsers ignore control characters and spaces
// inside a scheme, so those are removed before it is read.
export function isSafeHref(href) {
  const cleaned = String(href || '').replace(/[\u0000- ]/g, '');
  const scheme = cleaned.match(/^([a-z][a-z0-9+.-]*):/i);
  return !scheme || ['http', 'https', 'mailto'].includes(scheme[1].toLowerCase());
}

// Images may also be embedded PNG, GIF, JPEG or WebP data.
export const isSafeImageSource = (src) => /^data:image\/(?:png|gif|jpe?g|webp);/i.test(src) || isSafeHref(src);
