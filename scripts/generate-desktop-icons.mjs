import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { drawMark, tileFill } from './brandArtwork.mjs';

// Desktop app icons, drawn like the web app's icons (generate-app-icons.mjs) from
// the brand's logo and colors (branding/) on a rounded tile:
// - macOS (icon.icns) follows Apple's icon grid: an 824 px tile with a soft
//   shadow centred on a 1024 px canvas, at every size.
// - Windows (icon.ico) and Linux (png/) fill almost the whole canvas without a
//   shadow, as icons there do, so the mark stays legible at 16 px.

const repository = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(repository, 'desktop/icons');

const VARIANTS = {
  // Body, corner radius and shadow as fractions of the canvas.
  mac: { body: 824 / 1024, radius: 185 / 1024, mark: 0.8, shadow: true },
  flat: { body: 0.94, radius: 0.2, mark: 0.86, shadow: false }
};

function tileSvg(size, { body, radius }) {
  const side = size * body;
  const offset = (size - side) / 2;
  const corner = size * radius;
  const stroke = Math.max(1, size / 256);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  <defs>
    ${tileFill('fill')}
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0.1"/>
    </linearGradient>
  </defs>
  <rect x="${offset}" y="${offset}" width="${side}" height="${side}" rx="${corner}" fill="url(#fill)"/>
  <rect x="${offset + stroke / 2}" y="${offset + stroke / 2}" width="${side - stroke}" height="${side - stroke}"
    rx="${corner - stroke / 2}" fill="none" stroke="url(#edge)" stroke-width="${stroke}"/>
</svg>`);
}

async function shadowLayer(size, { body, radius }) {
  const side = size * body;
  const offset = (size - side) / 2;
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
  <rect x="${offset}" y="${offset + size * 0.012}" width="${side}" height="${side}" rx="${size * radius}" fill="#000" fill-opacity="0.45"/>
</svg>`);
  return sharp(svg).blur(Math.max(0.3, size * 0.012)).png().toBuffer();
}

export async function renderDesktopIcon(size, variant) {
  const geometry = VARIANTS[variant];
  const layers = [];
  if (geometry.shadow) layers.push({ input: await shadowLayer(size, geometry) });
  layers.push({ input: tileSvg(size, geometry) });
  layers.push({ input: await drawMark(size, geometry.body * geometry.mark), gravity: 'center' });
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// ICO with PNG-compressed images (Windows Vista and later). A width or height
// of 0 in the directory means 256.
export function encodeIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

// ICNS element types holding PNG data, by pixel size and scale.
export const ICNS_TYPES = [
  ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512],
  ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]
];

export function encodeIcns(pngBySize) {
  const elements = ICNS_TYPES.map(([type, size]) => {
    const png = pngBySize.get(size);
    const element = Buffer.alloc(8);
    element.write(type, 0, 'ascii');
    element.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([element, png]);
  });
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(8 + elements.reduce((total, element) => total + element.length, 0), 4);
  return Buffer.concat([header, ...elements]);
}

export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
export const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

async function main() {
  mkdirSync(resolve(output, 'png'), { recursive: true });

  const macSizes = [...new Set(ICNS_TYPES.map(([, size]) => size))];
  const mac = new Map(await Promise.all(macSizes.map(async (size) => [size, await renderDesktopIcon(size, 'mac')])));
  writeFileSync(resolve(output, 'icon.icns'), encodeIcns(mac));

  const flat = new Map(await Promise.all([...new Set([...ICO_SIZES, ...LINUX_SIZES])]
    .map(async (size) => [size, await renderDesktopIcon(size, 'flat')])));
  writeFileSync(resolve(output, 'icon.ico'), encodeIco(ICO_SIZES.map((size) => ({ size, png: flat.get(size) }))));
  for (const size of LINUX_SIZES) writeFileSync(resolve(output, 'png', `${size}x${size}.png`), flat.get(size));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
