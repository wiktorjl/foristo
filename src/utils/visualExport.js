import { api } from './api';
import { pictureSvg } from './mapPicture.mjs';
import { fitCanvas, sheetSvg } from './pageLayout.mjs';
import { createPdf } from './pdfWriter.mjs';

// The browser's part of visual export: measuring and embedding fonts, fetching
// thumbnails, and turning the pictures of mapPicture.mjs into files and paper.

const PDF_DPI = 300;
// Browsers refuse or silently blank a canvas past their own limit; iOS has the
// lowest, and phones have the least memory.
const maxCanvasPixels = () => window.matchMedia('(pointer: coarse)').matches ? 4096 * 4096 : 8000 * 8000;

/** A width × height drawing scaled by at most `scale`, as large as a canvas can be. */
export const rasterSize = (width, height, scale) => fitCanvas(width, height, scale, maxCanvasPixels());

let measureContext = null;
/** measure() for buildMapPicture, with the canvas's font and letter spacing. */
export function textMeasure({ fontStack, letterSpacingEm }) {
  measureContext ||= document.createElement('canvas').getContext('2d');
  const tracksSpacing = 'letterSpacing' in measureContext;
  return (text, { size, weight, italic }) => {
    measureContext.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${fontStack}`;
    if (tracksSpacing) measureContext.letterSpacing = `${letterSpacingEm * size}px`;
    return measureContext.measureText(text).width + (tracksSpacing ? 0 : Array.from(text).length * letterSpacingEm * size);
  };
}

/** The theme as shown, including the accent and contrast chosen in Settings, as plain colors. */
export function screenPalette(tokens) {
  const shown = getComputedStyle(document.body);
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  return Object.fromEntries(Object.entries(tokens).map(([name, fallback]) => {
    const value = shown.getPropertyValue(name).trim();
    if (!value.startsWith('color-mix(')) return [name, value || fallback];
    // Only drawing it resolves a mixed color the same way in every browser.
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    return [name, `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`];
  }));
}

const dataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const inRange = (range, points) => {
  const [from, to = from] = range.trim().replace(/^U\+/i, '').split('-');
  const low = parseInt(from.replaceAll('?', '0'), 16), high = parseInt(to.replaceAll('?', 'f'), 16);
  return points.some((point) => point >= low && point <= high);
};

const fontFiles = new Map();
/**
 * @font-face rules, with their files inside, for the bundled fonts a picture
 * uses. A font that cannot be fetched is left out: the text stays, in the next
 * font of the list.
 */
export async function embeddedFonts(picture, signal) {
  const family = picture.look.fontStack.split(',')[0].trim().replace(/['"]/g, '');
  const points = [...new Set(picture.items.map(({ svg }) => svg).join(''))].map((character) => character.codePointAt(0));
  const faces = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule) || rule.style.getPropertyValue('font-family').replace(/['"]/g, '') !== family) continue;
      const range = rule.style.getPropertyValue('unicode-range');
      const url = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue('src'))?.[1];
      if (!url || (range && !range.split(',').some((part) => inRange(part, points)))) continue;
      faces.push({ url: new URL(url, sheet.href || document.baseURI).href, range, weight: Number(rule.style.getPropertyValue('font-weight')) || 400 });
    }
  }
  const weights = [...new Set(faces.map((face) => face.weight))].sort((a, b) => a - b);
  // Like a browser, use the next heavier file for a bold weight that has none.
  const used = new Set([400, 500, 600, 700].map((weight) => weights.find((value) => value >= weight) ?? weights.at(-1)));
  const css = await Promise.all(faces.filter((face) => used.has(face.weight)).map(async ({ url, range, weight }) => {
    if (!fontFiles.has(url)) {
      fontFiles.set(url, fetch(url).then(async (response) => {
        if (!response.ok) throw new Error('Font unavailable.');
        return dataUrl(new Blob([await response.arrayBuffer()], { type: 'font/woff2' }));
      }));
      fontFiles.get(url).catch(() => fontFiles.delete(url));
    }
    const file = await fontFiles.get(url).catch(() => null);
    return file && `@font-face{font-family:'${family}';font-weight:${weight};src:url(${file}) format('woff2')${range ? `;unicode-range:${range}` : ''}}`;
  }));
  signal?.throwIfAborted();
  return css.filter(Boolean).join('');
}

/**
 * Loads thumbnails into `images`: a PNG data URL, which every program can show,
 * or null for one that could not be loaded.
 */
export async function loadThumbnails(mapId, assetIds, images, signal) {
  const waiting = assetIds.filter((id) => !images.get(id));
  const worker = async () => {
    while (waiting.length && !signal.aborted) {
      const id = waiting.shift();
      try {
        const url = URL.createObjectURL(await api.getThumbnail(mapId, id));
        try {
          const image = await loadImage(url);
          const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
          canvas.getContext('2d').drawImage(image, 0, 0);
          images.set(id, canvas.toDataURL('image/png'));
        } finally { URL.revokeObjectURL(url); }
      } catch { images.set(id, null); }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  signal.throwIfAborted();
}

const loadImage = (url) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('The browser could not draw this map. Try a smaller size or fewer branches.'));
  image.src = url;
});

// Draws an SVG document on a canvas of this size, or returns null when the
// browser cannot provide such a canvas.
async function rasterize(svg, width, height, signal) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  // Some browsers hand out a canvas past their limit that ignores all drawing.
  context?.fillRect(width - 1, height - 1, 1, 1);
  let usable = false;
  try { usable = context?.getImageData(width - 1, height - 1, 1, 1).data[3] === 255; } catch { /* Too large to read back. */ }
  if (!usable) { canvas.width = canvas.height = 0; return null; }
  context.clearRect(0, 0, width, height);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = await loadImage(url);
    // Safari starts decoding fonts and images inside an SVG only when it is
    // first drawn, and leaves them out of that drawing.
    if (/^((?!chrome|chromium|android).)*safari/i.test(navigator.userAgent)) {
      context.drawImage(image, 0, 0, 1, 1);
      await new Promise((resolve) => { setTimeout(resolve, 150); });
      context.clearRect(0, 0, width, height);
    }
    signal.throwIfAborted();
    context.drawImage(image, 0, 0, width, height);
    return { canvas, context };
  } finally { URL.revokeObjectURL(url); }
}

const TOO_LARGE = 'The browser does not have enough memory to draw this map. Try a smaller size or fewer branches.';

const canvasBlob = (canvas, type, quality) => new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });

/** A PNG of the picture, and the scale it was drawn at, which a browser's limits can lower. */
export async function pngFile(picture, { scale, background, fontCss, signal }) {
  const width = picture.bounds.maxX - picture.bounds.minX, height = picture.bounds.maxY - picture.bounds.minY;
  for (let size = rasterSize(width, height, scale), tries = 0; tries < 4; tries++, size = rasterSize(width, height, size.scale / 2)) {
    signal.throwIfAborted();
    const drawn = await rasterize(pictureSvg(picture, { scale: size.scale, background, fontCss }), size.width, size.height, signal);
    const blob = drawn && await canvasBlob(drawn.canvas, 'image/png');
    if (drawn) drawn.canvas.width = drawn.canvas.height = 0;
    signal.throwIfAborted();
    if (blob) return { blob, ...size };
  }
  throw new Error(TOO_LARGE);
}

/** A PDF with a page for each sheet of the layout. onProgress(done, total) follows each page. */
export async function pdfFile(picture, layout, { title, background, fontCss, signal, onProgress }) {
  const pdf = createPdf({ title });
  const { sheet, pages } = layout;
  let scale = PDF_DPI / 96;
  for (let index = 0; index < pages.length; index++) {
    onProgress(index, pages.length);
    // Lets the progress show and a click on Cancel arrive.
    await new Promise((resolve) => { setTimeout(resolve); });
    let drawn = null;
    while (!drawn) {
      signal.throwIfAborted();
      if (scale < 0.5) throw new Error(TOO_LARGE);
      const size = rasterSize(sheet.width, sheet.height, scale);
      drawn = await rasterize(sheetSvg(picture, layout, index, { background, unit: 'px', pixelScale: size.scale, fontCss }), size.width, size.height, signal);
      scale = drawn ? size.scale : size.scale / 2;
    }
    const { width, height } = drawn.canvas;
    // JPEG, because browsers dither the cards' gradients: without loss, a page
    // full of them takes many megabytes. At this resolution its loss is invisible.
    const jpeg = await canvasBlob(drawn.canvas, 'image/jpeg', 0.92);
    drawn.canvas.width = drawn.canvas.height = 0;
    signal.throwIfAborted();
    if (!jpeg) throw new Error(TOO_LARGE);
    pdf.addPage({ width: layout.widthMm / 25.4 * 72, height: layout.heightMm / 25.4 * 72, jpeg: { width, height, data: jpeg } });
  }
  onProgress(pages.length, pages.length);
  return new Blob(pdf.finish(), { type: 'application/pdf' });
}

export const canPrint = () => typeof window.print === 'function';

const PRINT_ID = 'turbo-print-sheets';

/**
 * Opens the browser's print dialog with a page for each sheet. The sheets are
 * part of this page, shown only on paper: phones print the whole page even when
 * a frame asks. Returns a function that takes them away again.
 */
export function printSheets(picture, layout, { title, background }) {
  document.getElementById(PRINT_ID)?.remove();
  const container = document.createElement('div');
  container.id = PRINT_ID;
  const style = document.createElement('style');
  // A hair under the page's height, or rounding adds an empty page after each.
  style.textContent = `#${PRINT_ID} { display: none; }
@page { size: ${layout.widthMm}mm ${layout.heightMm}mm; margin: 0; }
@media print {
  html, body { width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; overflow: visible !important; background: none !important; }
  body > :not(#${PRINT_ID}) { display: none !important; }
  #${PRINT_ID} { display: block; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #${PRINT_ID} > svg { display: block; width: ${layout.widthMm}mm; height: ${layout.heightMm - 0.2}mm; max-width: 100%; break-inside: avoid; break-after: page; }
  #${PRINT_ID} > svg:last-child { break-after: auto; }
}`;
  container.append(style);
  const parser = new DOMParser();
  for (let index = 0; index < layout.pages.length; index++) {
    const parsed = parser.parseFromString(sheetSvg(picture, layout, index, { background }), 'image/svg+xml');
    if (parsed.querySelector('parsererror')) throw new Error('This map could not be prepared for printing.');
    container.append(document.importNode(parsed.documentElement, true));
  }
  document.body.append(container);
  // "Save as PDF" suggests the page's title as the file name.
  const previousTitle = document.title;
  document.title = title;
  const restoreTitle = () => { if (document.title === title) document.title = previousTitle; };
  window.addEventListener('afterprint', restoreTitle, { once: true });
  const cleanUp = () => {
    window.removeEventListener('afterprint', restoreTitle);
    restoreTitle();
    container.remove();
  };
  try { window.print(); } catch (error) { cleanUp(); throw error; }
  return cleanUp;
}
