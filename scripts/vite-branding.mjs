import { brand } from '../shared/branding.mjs';

const MANIFEST = 'manifest.webmanifest';
const icon = (name, sizes, purpose) => ({ src: `icons/${name}`, sizes, type: 'image/png', purpose });

export const webManifest = () => ({
  name: `${brand.name} — ${brand.category}`,
  short_name: brand.name,
  description: brand.description,
  lang: 'en',
  // Relative to the manifest, so the app installs under any TURBO_BASE_PATH.
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: brand.backgroundColor,
  theme_color: brand.backgroundColor,
  prefer_related_applications: false,
  icons: [
    icon('icon-192.png', '192x192', 'any'),
    icon('icon-512.png', '512x512', 'any'),
    icon('icon-maskable-512.png', '512x512', 'maskable')
  ]
});

const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

// Fills in the page's title and colors and makes the web app manifest, in builds
// and on the development server, from branding/brand.json.
export default function branding() {
  const source = () => `${JSON.stringify(webManifest(), null, 2)}\n`;
  const values = { NAME: brand.name, TAGLINE: brand.tagline, BACKGROUND: brand.backgroundColor };
  return {
    name: 'branding',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace(/%BRAND_([A-Z]+)%/g, (match, key) => (key in values ? escapeHtml(values[key]) : match))
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: MANIFEST, source: source() });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (new URL(req.url, 'http://localhost').pathname !== `/${MANIFEST}`) return next();
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(source());
      });
    }
  };
}
