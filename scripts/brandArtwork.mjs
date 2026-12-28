import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { brand } from '../shared/branding.mjs';

// The brand's logo for the icon generators. Both files are square SVGs with a
// transparent background; the small one is simplified to stay legible.
const SMALL_MARK_LIMIT = 64;
const read = (file) => readFileSync(new URL(`../branding/${file}`, import.meta.url));
const logo = read('logo.svg');
const smallLogo = read('logo-small.svg');

// The mark for an icon `size` pixels wide, filling `ratio` of it.
export function drawMark(size, ratio) {
  const side = Math.max(1, Math.round(size * ratio));
  // Rasterize the vector above the target size, then reduce it smoothly.
  return sharp(size <= SMALL_MARK_LIMIT ? smallLogo : logo, { density: 288 }).resize(side, side, { kernel: 'lanczos3' }).png().toBuffer();
}

export function tileFill(id) {
  const [from, to] = brand.iconColors;
  return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
}
