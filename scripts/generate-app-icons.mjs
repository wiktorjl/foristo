import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { drawMark, tileFill } from './brandArtwork.mjs';

// Web launcher and favicon artwork, drawn from the brand's logo (branding/).
// Launcher icons fill the whole square, because each platform applies its own
// mask; the maskable one keeps the mark inside Android's central 80% safe circle.
const directory = fileURLToPath(new URL('../public/icons/', import.meta.url));
mkdirSync(directory, { recursive: true });

async function renderIcon(name, size, { mark, radius = 0 }) {
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  <defs>${tileFill('fill')}</defs>
  <rect width="${size}" height="${size}" rx="${size * radius}" fill="url(#fill)"/>
</svg>`);
  const image = sharp(tile).composite([{ input: await drawMark(size, mark), gravity: 'center' }]);
  writeFileSync(`${directory}${name}`, await (radius ? image : image.flatten()).png({ compressionLevel: 9 }).toBuffer());
}

await renderIcon('icon-192.png', 192, { mark: 0.8 });
await renderIcon('icon-512.png', 512, { mark: 0.8 });
await renderIcon('icon-maskable-512.png', 512, { mark: 0.6 });
// Browser tabs and the toolbar show this as small as 16 px, on any background.
await renderIcon('favicon.png', 64, { mark: 0.92, radius: 0.2 });
