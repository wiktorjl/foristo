import { svgDocument, textSvg, parseColor } from './mapPicture.mjs';
import { intersectsViewport } from './viewport.mjs';

// How a map is placed on paper: as large as one page allows, or at a chosen size
// over several pages that share a strip at their edges. Lengths are CSS pixels
// (1/96 inch) unless they say mm.
const PX_PER_MM = 96 / 25.4;

export const PAPER_SIZES = Object.freeze([
  { id: 'a4', label: 'A4', width: 210, height: 297 },
  { id: 'a3', label: 'A3', width: 297, height: 420 },
  { id: 'a2', label: 'A2', width: 420, height: 594 },
  { id: 'a5', label: 'A5', width: 148, height: 210 },
  { id: 'letter', label: 'Letter', width: 215.9, height: 279.4 },
  { id: 'legal', label: 'Legal', width: 215.9, height: 355.6 },
  { id: 'tabloid', label: 'Tabloid', width: 279.4, height: 431.8 }
]);
export const MAX_PAGES = 100;
// A small map is not blown up beyond this to fill its page.
const MAX_FIT_SCALE = 1.5;

/**
 * Pages for a picture. orientation is 'portrait', 'landscape' or 'auto' (what
 * shows the map largest, or on the fewest pages); margin and overlap are in mm;
 * scale (1 is the size on screen) applies when split. Pages with nothing on them
 * are left out. Throws when there would be more than MAX_PAGES.
 */
export function pageLayout(picture, { paper = 'a4', orientation = 'auto', margin = 10, split = false, scale = 1, overlap = 10 } = {}) {
  if (orientation === 'auto') {
    const results = ['landscape', 'portrait'].map((choice) => {
      try { return pageLayout(picture, { paper, orientation: choice, margin, split, scale, overlap }); } catch (error) { return error; }
    });
    const [landscape, portrait] = results;
    if (landscape instanceof Error) { if (portrait instanceof Error) throw landscape; return portrait; }
    if (portrait instanceof Error) return landscape;
    return (split ? portrait.pages.length < landscape.pages.length : portrait.scale > landscape.scale) ? portrait : landscape;
  }
  const size = PAPER_SIZES.find((item) => item.id === paper) || PAPER_SIZES[0];
  const [widthMm, heightMm] = orientation === 'landscape' ? [size.height, size.width] : [size.width, size.height];
  const sheet = { width: widthMm * PX_PER_MM, height: heightMm * PX_PER_MM };
  const inset = margin * PX_PER_MM;
  const area = { x: inset, y: inset, width: sheet.width - 2 * inset, height: sheet.height - 2 * inset };
  const { minX, minY, maxX, maxY } = picture.bounds;
  const width = maxX - minX, height = maxY - minY;
  const shared = { orientation, widthMm, heightMm, sheet, inset, split };

  if (!split) {
    const fit = Math.min(area.width / width, area.height / height, MAX_FIT_SCALE);
    const placed = { width: width * fit, height: height * fit };
    return { ...shared, scale: fit, rows: 1, columns: 1, pages: [{ row: 1, column: 1, view: picture.bounds,
      area: { x: (sheet.width - placed.width) / 2, y: (sheet.height - placed.height) / 2, ...placed } }] };
  }

  const page = { width: area.width / scale, height: area.height / scale };
  const strip = Math.min(overlap * PX_PER_MM / scale, page.width / 2, page.height / 2);
  const count = (length, step) => Math.max(1, Math.ceil((length - strip) / (step - strip) - 1e-6));
  const columns = count(width, page.width), rows = count(height, page.height);
  const tooMany = () => new Error(`This would take more than ${MAX_PAGES} pages. Choose a smaller size, larger paper or one page.`);
  if (rows * columns > MAX_PAGES * 20) throw tooMany();
  // The map is centered on the sheets together.
  const left = minX - (columns * (page.width - strip) + strip - width) / 2;
  const top = minY - (rows * (page.height - strip) + strip - height) / 2;
  const pages = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const x = left + column * (page.width - strip), y = top + row * (page.height - strip);
    const view = { minX: x, minY: y, maxX: x + page.width, maxY: y + page.height };
    if (!picture.items.some(({ bounds }) => intersectsViewport(bounds, view))) continue;
    if (pages.length === MAX_PAGES) throw tooMany();
    pages.push({ row: row + 1, column: column + 1, view, area });
  }
  return { ...shared, scale, rows, columns, pages };
}

export const pageLabel = (layout, index) => layout.pages.length < 2 ? ''
  : `Page ${index + 1} of ${layout.pages.length} · row ${layout.pages[index].row}, column ${layout.pages[index].column}`;

/** One sheet of paper as an SVG document, with its page number in the margin. */
export function sheetSvg(picture, layout, index, { background, unit = 'mm', pixelScale = 1, fontCss = '' }) {
  const { sheet, inset } = layout;
  const { view, area } = layout.pages[index];
  const label = pageLabel(layout, index);
  const { hex } = parseColor(background);
  const dark = [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0) < 384;
  return svgDocument(picture, {
    width: unit === 'mm' ? `${layout.widthMm}mm` : Math.round(sheet.width * pixelScale),
    height: unit === 'mm' ? `${layout.heightMm}mm` : Math.round(sheet.height * pixelScale),
    viewBox: [0, 0, sheet.width, sheet.height], layers: [{ view, ...area }], background, fontCss,
    overlay: label && textSvg([label], { x: sheet.width / 2, y: sheet.height - inset / 2, size: 10, color: dark ? '#cbd5e1' : '#475569', align: 'middle' })
  });
}

const MAX_CANVAS_SIDE = 16_384;
/** The pixel size of a drawing at `scale`, or at the largest smaller one that a canvas of maxPixels can hold. */
export function fitCanvas(width, height, scale, maxPixels) {
  const fitted = Math.min(scale, MAX_CANVAS_SIDE / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
  return { scale: fitted, width: Math.max(1, Math.floor(width * fitted)), height: Math.max(1, Math.floor(height * fitted)) };
}
