// The product's name and identity, from branding/brand.json: the one place to
// change them. See docs/branding.md.
//
// Identifiers that spell "turbo" are not branding, and stay the same under any
// name: TURBO_* settings, turbo.db, browser storage keys, X-Turbo-* headers,
// turbo-asset:// links, the OPML namespace, the desktop app's id, data folder
// and turbo:// origin. Existing installations, backups and exports use them.
import config from '../branding/brand.json' with { type: 'json' };

export const brand = Object.freeze(config);
