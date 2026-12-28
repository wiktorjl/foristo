import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const SOURCE = new URL('../src/offline/serviceWorker.js', import.meta.url);
const ICONS = new URL('../public/icons/', import.meta.url);

// Writes sw.js, the service worker that opens the app without a connection,
// with the list of files in this build. Fonts are kept as WOFF2 only, which
// every browser with service workers reads.
export default function offline() {
  return {
    name: 'offline',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = Object.values(bundle).find((item) => item.type === 'chunk' && item.isEntry);
        const files = [...Object.keys(bundle).filter((name) => /^assets\/.+\.(?:js|css|woff2)$/.test(name)),
          'manifest.webmanifest', ...readdirSync(ICONS).map((name) => `icons/${name}`)].sort();
        const source = readFileSync(SOURCE, 'utf8');
        const page = String(bundle['index.html']?.source ?? '');
        const version = createHash('sha256').update(JSON.stringify([files, source, page])).digest('hex').slice(0, 16);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: source.replace(/^\/\* global .*\n/m, '')
          .replace('__FILES__', () => JSON.stringify(files))
          .replace('__ENTRY__', () => JSON.stringify(entry.fileName))
          .replace('__VERSION__', () => JSON.stringify(version)) });
      }
    }
  };
}
