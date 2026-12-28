import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, ZoomIn } from 'lucide-react';
import { viewImage } from './ImageViewer';
import useDialogFocus from '../utils/useDialogFocus';
import useFontMetrics from '../utils/useFontMetrics';
import { computeSmartRoutedEdges, getCompactNodeHeight, getNodeDimensions } from '../utils/edgeRouter';
import { branchVisibility } from '../utils/branchVisibility.mjs';
import { getUiTypographyMetrics } from '../utils/uiSettings.mjs';
import { fileName, saveFile } from '../utils/saveFile';
import { buildMapPicture, pictureSvg } from '../utils/mapPicture.mjs';
import { PAPER_SIZES, pageLayout } from '../utils/pageLayout.mjs';
import { canPrint, embeddedFonts, loadThumbnails, pdfFile, pngFile, printSheets, rasterSize, screenPalette, textMeasure } from '../utils/visualExport';
import { childrenEdges, descendants } from '../../shared/hierarchy.mjs';
import { topmostIdeas } from '../../shared/ideaGroups.mjs';
import { getTheme, THEMES, THEME_CATEGORIES } from '../themes.mjs';
import './VisualExportDialog.css';

const FORMATS = [
  { id: 'png', label: 'PNG', help: 'An image for documents, slides and chats.' },
  { id: 'svg', label: 'SVG', help: 'A drawing that stays sharp at any size, with text you can edit in a drawing program.' },
  { id: 'pdf', label: 'PDF', help: 'Pages to send or archive. Each page is a 300 dpi picture. For text you can select and search, choose Print and save as PDF there.' },
  { id: 'print', label: 'Print', help: 'Opens your browser’s print dialog. Choose the same paper size there.' }
];
const BACKGROUNDS = [{ id: 'theme', label: 'Theme color' }, { id: 'white', label: 'White' }, { id: 'transparent', label: 'Transparent' }];
const NO_BRANCHES = new Set();
const count = (number, one, many = `${one}s`) => `${number.toLocaleString()} ${number === 1 ? one : many}`;
const usesLetterPaper = () => /^(en-(US|CA|PH)|es-(MX|US|CO|CL|VE))\b/i.test(navigator.language || '');

function Choice({ label, value, onChange, options, children }) {
  const id = useId();
  return <div className="visual-export-field"><label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
      {children || options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select></div>;
}

function Radios({ legend, name, value, onChange, options, className = '' }) {
  return <fieldset className={`visual-export-radios ${className}`}>
    <legend>{legend}</legend>
    <div>{options.map((option) => <label key={option.id} className={value === option.id ? 'selected' : ''}>
      <input type="radio" name={`visual-export-${name}`} value={option.id} checked={value === option.id} disabled={option.disabled} onChange={() => onChange(option.id)} />
      <span>{option.label}</span>
    </label>)}</div>
  </fieldset>;
}

// The map as it will be exported. On paper, with the outline of every page:
// neighboring pages overlap by the strip they share.
function Preview({ picture, layout, background, url, summary }) {
  const { minX, minY, maxX, maxY } = picture.bounds;
  let frame = picture.bounds;
  if (layout?.split) {
    frame = layout.pages.reduce((all, { view }) => ({ minX: Math.min(all.minX, view.minX), minY: Math.min(all.minY, view.minY), maxX: Math.max(all.maxX, view.maxX), maxY: Math.max(all.maxY, view.maxY) }), frame);
  } else if (layout) {
    const [{ area }] = layout.pages;
    frame = { minX: minX - area.x / layout.scale, minY: minY - area.y / layout.scale };
    frame.maxX = frame.minX + layout.sheet.width / layout.scale;
    frame.maxY = frame.minY + layout.sheet.height / layout.scale;
  }
  const width = frame.maxX - frame.minX, height = frame.maxY - frame.minY;
  const percent = (value, whole) => `${value / whole * 100}%`;
  return <div className={`visual-export-preview${background ? '' : ' transparent'}`} role="img" aria-label={`Preview. ${summary}`}
    style={{ '--preview-ratio': width / height, aspectRatio: `${width} / ${height}`, backgroundColor: background || undefined }}>
    {url && <img src={url} alt="" draggable={false} style={{ left: percent(minX - frame.minX, width), top: percent(minY - frame.minY, height), width: percent(maxX - minX, width), height: percent(maxY - minY, height) }} />}
    {layout?.split && layout.pages.map(({ view, row, column }, index) => <span key={`${row}:${column}`} className="visual-export-page"
      style={{ left: percent(view.minX - frame.minX, width), top: percent(view.minY - frame.minY, height), width: percent(view.maxX - view.minX, width), height: percent(view.maxY - view.minY, height) }}>
      <b>{index + 1}</b></span>)}
  </div>;
}

export default function VisualExportDialog({ map, nodes, edges, selectedNodeIds, collapsedBranches, initialScope = 'project', showThumbnails, routingStyle, theme, uiSettings, onClose }) {
  const dialogRef = useRef(null);
  const initialRef = useRef(null);
  const exportRef = useRef(null);
  const cleanUpPrintRef = useRef(null);
  const fontRevision = useFontMetrics();

  const mainBranches = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return childrenEdges(edges, map.root_node_id).map((edge) => byId.get(edge.target_node_id)).filter(Boolean);
  }, [nodes, edges, map.root_node_id]);
  const [mainBranchId, setMainBranchId] = useState(null);
  const mainBranch = mainBranches.find((node) => node.id === mainBranchId) || mainBranches[0];
  const [format, setFormat] = useState('png');
  const [scope, setScope] = useState(initialScope);
  const selectedIds = useMemo(() => topmostIdeas(edges, selectedNodeIds).filter((id) => nodes.some((node) => node.id === id)), [nodes, edges, selectedNodeIds]);
  const branchIds = useMemo(() => scope === 'main-branch' && mainBranch ? [mainBranch.id] : selectedIds, [scope, mainBranch, selectedIds]);
  const [includeCollapsed, setIncludeCollapsed] = useState(false);
  // Null follows the format: paper gets dark ink on white unless told otherwise.
  const [chosenTheme, setChosenTheme] = useState(null);
  const [chosenBackground, setChosenBackground] = useState(null);
  const [pngScale, setPngScale] = useState('2');
  const [paper, setPaper] = useState(() => usesLetterPaper() ? 'letter' : 'a4');
  const [orientation, setOrientation] = useState('auto');
  const [margin, setMargin] = useState('10');
  const [pages, setPages] = useState('one');
  const [pageScale, setPageScale] = useState('1');
  const [overlap, setOverlap] = useState('10');
  const [images, setImages] = useState(() => new Map());
  const [preview, setPreview] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const busy = Boolean(progress);

  const onPaper = format === 'pdf' || format === 'print';
  const themeId = chosenTheme ?? (onPaper && theme.mode === 'dark' ? 'light' : 'screen');
  const background = onPaper && chosenBackground === 'transparent' ? 'white' : chosenBackground ?? (onPaper ? 'white' : 'theme');
  const selection = scope !== 'project' && branchIds.length > 0;

  const close = () => {
    if (exportRef.current) exportRef.current.abort();
    else onClose();
  };
  useDialogFocus(true, dialogRef, close, initialRef);
  useEffect(() => () => {
    exportRef.current?.abort();
    cleanUpPrintRef.current?.();
  }, []);

  // The ideas to draw, and where their connections run.
  const graph = useMemo(() => {
    // Sizes depend on the fonts that have loaded.
    void fontRevision;
    const ids = selection ? new Set(branchIds.flatMap((id) => descendants(edges, id))) : null;
    const inScope = ids ? nodes.filter((node) => ids.has(node.id)) : nodes;
    const within = ids ? edges.filter((edge) => ids.has(edge.source_node_id) && ids.has(edge.target_node_id)) : edges;
    const all = branchVisibility(inScope, within, includeCollapsed ? NO_BRANCHES : collapsedBranches);
    const shown = all.nodes;
    return { nodes: shown, edges: all.edges, project: { nodes, edges }, leftOut: inScope.length - shown.length,
      collapsedCount: includeCollapsed ? inScope.length - branchVisibility(inScope, within, collapsedBranches).nodes.length : inScope.length - shown.length,
      hiddenCounts: new Map(includeCollapsed ? [] : shown.filter((node) => collapsedBranches.has(node.id) && all.descendantCounts.get(node.id)).map((node) => [node.id, all.descendantCounts.get(node.id)])),
      routed: computeSmartRoutedEdges(shown, all.edges, { routingStyle, showThumbnails }) };
  }, [nodes, edges, selection, branchIds, includeCollapsed, collapsedBranches, routingStyle, showThumbnails, fontRevision]);

  const look = useMemo(() => ({ ...getUiTypographyMetrics(uiSettings), radiusScale: uiSettings.cornerRadius / 100, edgeWidth: uiSettings.edgeWidth }), [uiSettings]);
  const palette = useMemo(() => themeId === 'screen' ? screenPalette(theme.tokens) : getTheme(themeId).tokens, [themeId, theme]);
  const backdrop = background === 'theme' ? palette['--bg-canvas'] : background === 'white' ? '#ffffff' : null;
  const buildPicture = useCallback((thumbnails) => buildMapPicture({
    ...graph, rootId: map.root_node_id, palette, look, backdrop, measure: textMeasure(look), images: showThumbnails ? thumbnails : null,
    dimensions: (node) => getNodeDimensions(node, showThumbnails, fontRevision),
    compactHeight: (node) => getCompactNodeHeight(node, showThumbnails, fontRevision)
  }), [graph, map.root_node_id, palette, look, backdrop, showThumbnails, fontRevision]);
  const picture = useMemo(() => buildPicture(images), [buildPicture, images]);

  const [layout, layoutError] = useMemo(() => {
    if (!onPaper) return [null, ''];
    try {
      return [pageLayout(picture, { paper, orientation, margin: Number(margin), split: pages === 'split', scale: Number(pageScale), overlap: Number(overlap) }), ''];
    } catch (cause) { return [null, cause.message]; }
  }, [onPaper, picture, paper, orientation, margin, pages, pageScale, overlap]);

  // The page may not have needed these weights yet, as in Notes.
  useEffect(() => {
    for (const weight of [400, 500, 600, 700]) document.fonts?.load(`${weight} 14px ${look.fontStack}`).catch(() => {});
  }, [look.fontStack]);

  const thumbnailIds = useMemo(() => showThumbnails ? [...new Set(graph.nodes.flatMap((node) => node.images?.length ? [node.images[0].asset_id] : []))] : [], [graph.nodes, showThumbnails]);
  useEffect(() => {
    if (thumbnailIds.every((id) => images.has(id))) return undefined;
    const controller = new AbortController();
    const loaded = new Map(images);
    loadThumbnails(map.id, thumbnailIds, loaded, controller.signal).then(() => setImages(loaded)).catch(() => {});
    return () => controller.abort();
  }, [thumbnailIds, images, map.id]);

  useEffect(() => {
    const controller = new AbortController();
    let url;
    embeddedFonts(picture, controller.signal).then((fontCss) => {
      url = URL.createObjectURL(new Blob([pictureSvg(picture, { fontCss })], { type: 'image/svg+xml' }));
      setPreview(url);
    }).catch(() => {});
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [picture]);

  const width = picture.bounds.maxX - picture.bounds.minX, height = picture.bounds.maxY - picture.bounds.minY;
  const png = rasterSize(width, height, Number(pngScale));
  const pngLimited = png.scale < Number(pngScale) - 0.001;
  const summary = [
    count(graph.nodes.length, 'idea'),
    format === 'svg' && `${width} × ${height}`,
    format === 'png' && `${png.width.toLocaleString()} × ${png.height.toLocaleString()} pixels`,
    layout && `${count(layout.pages.length, 'page')}, ${PAPER_SIZES.find((size) => size.id === paper).label} ${layout.orientation}`,
    layout?.split && layout.pages.length > 1 && `${layout.columns} across, ${layout.rows} down`,
    layout && !layout.split && `at ${Math.max(1, Math.round(layout.scale * 100))}% size`
  ].filter(Boolean).join(' · ');

  const title = !selection ? map.title : branchIds.length === 1 ? nodes.find((node) => node.id === branchIds[0]).label || map.title : `${map.title} – ${branchIds.length} branches`;

  const submit = async (event) => {
    event.preventDefault();
    if (busy || layoutError) return;
    const controller = new AbortController();
    const { signal } = controller;
    exportRef.current = controller;
    setError('');
    setNotice('');
    setProgress({ text: 'Preparing the map…' });
    try {
      let current = picture;
      let loaded = images;
      if (thumbnailIds.some((id) => !images.get(id))) {
        setProgress({ text: 'Loading images…' });
        loaded = new Map(images);
        await loadThumbnails(map.id, thumbnailIds, loaded, signal);
        setImages(loaded);
        current = buildPicture(loaded);
      }
      const missing = thumbnailIds.filter((id) => !loaded.get(id)).length;
      const notices = missing ? [`${count(missing, 'image')} could not be loaded; ${missing === 1 ? 'its card says' : 'their cards say'} “Image unavailable”.`] : [];
      if (format === 'print') {
        cleanUpPrintRef.current?.();
        cleanUpPrintRef.current = printSheets(current, layout, { title, background: backdrop });
        setNotice(notices.join(' '));
        return;
      }
      const fontCss = await embeddedFonts(current, signal);
      let blob;
      if (format === 'svg') blob = new Blob([pictureSvg(current, { background: backdrop, fontCss, title })], { type: 'image/svg+xml' });
      else if (format === 'png') {
        setProgress({ text: 'Drawing the image…' });
        const result = await pngFile(current, { scale: Number(pngScale), background: backdrop, fontCss, signal });
        blob = result.blob;
        if (result.scale < png.scale - 0.001) notices.push(`This browser could not draw the size you chose, so the image is ${result.width.toLocaleString()} × ${result.height.toLocaleString()} pixels.`);
      } else {
        blob = await pdfFile(current, layout, { title, background: backdrop, fontCss, signal,
          onProgress: (done, total) => setProgress({ text: total === 1 ? 'Drawing the page…' : `Drawing page ${Math.min(done + 1, total)} of ${total}…`, done, total }) });
      }
      signal.throwIfAborted();
      saveFile(blob, fileName(title, format));
      if (notices.length) setNotice(`Exported. ${notices.join(' ')}`);
      else { exportRef.current = null; onClose(); }
    } catch (cause) {
      if (signal.aborted) setNotice('Export canceled.');
      else setError(cause.message || 'The export failed. Please try again.');
    } finally {
      exportRef.current = null;
      setProgress(null);
    }
  };

  const printable = canPrint();
  return <div className="confirm-modal-backdrop" onClick={() => { if (!busy) onClose(); }}>
    <form ref={dialogRef} className="confirm-modal visual-export-dialog" role="dialog" aria-modal="true" tabIndex={-1}
      aria-labelledby="visual-export-title" aria-describedby="visual-export-help" aria-busy={busy} onClick={(event) => event.stopPropagation()} onSubmit={submit}>
      <h2 id="visual-export-title" className="confirm-modal-title"><ImageIcon size={18} aria-hidden="true" />Export image or PDF</h2>
      <div className="visual-export-body">
        <fieldset className="visual-export-options" disabled={busy}>
          <legend className="sr-only">Options</legend>
          <fieldset className="visual-export-radios formats">
            <legend>Format</legend>
            <div>{FORMATS.map((option) => <label key={option.id} className={format === option.id ? 'selected' : ''}>
              <input ref={option.id === format ? initialRef : undefined} type="radio" name="visual-export-format" value={option.id} checked={format === option.id}
                disabled={option.id === 'print' && !printable} onChange={() => { setFormat(option.id); setError(''); setNotice(''); }} />
              <span>{option.label}</span></label>)}</div>
          </fieldset>
          <p id="visual-export-help" className="visual-export-help">{FORMATS.find((option) => option.id === format).help}{!printable && ' This browser cannot print; export a PDF instead.'}</p>

          <Radios legend="Include" name="scope" className="stacked" value={selection ? scope : 'project'} onChange={setScope} options={[
            { id: 'project', label: 'Whole project' },
            { id: 'selection', disabled: !selectedIds.length, label: selectedIds.length > 1 ? `${selectedIds.length} selected branches`
              : selectedIds.length ? `Branch “${nodes.find((node) => node.id === selectedIds[0]).label || 'Untitled'}”` : 'Selected branch (select an idea first)' },
            ...(mainBranches.length > 1 ? [{ id: 'main-branch', label: 'One main branch, for a slide or page of its own' }] : [])]} />
          {scope === 'main-branch' && mainBranch && <Choice label="Main branch" value={mainBranch.id} onChange={setMainBranchId} options={mainBranches.map((node) => ({ id: node.id, label: node.label || 'Untitled' }))} />}
          {graph.collapsedCount > 0 && <label className="confirm-modal-option">
            <input type="checkbox" checked={includeCollapsed} onChange={(event) => setIncludeCollapsed(event.target.checked)} />
            <span>Include collapsed branches<small>{includeCollapsed ? `${count(graph.collapsedCount, 'idea')} hidden on the map will be shown.`
              : `${count(graph.leftOut, 'idea')} hidden on the map will be left out. Their number is shown beside the branch.`}</small></span>
          </label>}

          <div className="visual-export-fields">
            <Choice label="Theme" value={themeId} onChange={setChosenTheme}>
              <option value="screen">As on screen ({theme.name})</option>
              {THEME_CATEGORIES.map((category) => <optgroup key={category} label={category}>
                {THEMES.filter((item) => item.category === category).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </optgroup>)}
            </Choice>
            <Choice label="Background" value={background} onChange={setChosenBackground} options={onPaper ? BACKGROUNDS.slice(0, 2) : BACKGROUNDS} />
            {format === 'png' && <Choice label="Size" value={pngScale} onChange={setPngScale} options={['1', '2', '3', '4'].map((id) => ({ id, label: id === '1' ? '1× (as on screen)' : `${id}×` }))} />}
            {onPaper && <>
              <Choice label="Paper" value={paper} onChange={setPaper} options={PAPER_SIZES} />
              <Choice label="Orientation" value={orientation} onChange={setOrientation} options={[{ id: 'auto', label: 'Automatic' }, { id: 'portrait', label: 'Portrait' }, { id: 'landscape', label: 'Landscape' }]} />
              <Choice label="Margins" value={margin} onChange={setMargin} options={[{ id: '6', label: 'Narrow (6 mm)' }, { id: '10', label: 'Normal (10 mm)' }, { id: '20', label: 'Wide (20 mm)' }]} />
              <Choice label="Pages" value={pages} onChange={setPages} options={[{ id: 'one', label: 'Fit on one page' }, { id: 'split', label: 'Split over pages' }]} />
              {pages === 'split' && <>
                <Choice label="Map size" value={pageScale} onChange={setPageScale} options={['0.25', '0.5', '0.75', '1', '1.5', '2'].map((id) => ({ id, label: `${Number(id) * 100}%` }))} />
                <Choice label="Overlap" value={overlap} onChange={setOverlap} options={[{ id: '0', label: 'None' }, { id: '10', label: '10 mm' }, { id: '20', label: '20 mm' }]} />
              </>}
            </>}
          </div>
        </fieldset>

        <div className="visual-export-result">
          <div className="visual-export-stage">
            {layoutError ? <p role="alert" className="rail-form-error">{layoutError}</p>
              : <Preview picture={picture} layout={layout} background={backdrop} url={preview} summary={summary} />}
          </div>
          {!layoutError && <p className="visual-export-summary" role="status">{summary}</p>}
          {preview && <button type="button" className="visual-export-larger" onClick={() => viewImage({ src: preview, alt: `Preview of ${title}`, background: backdrop })}><ZoomIn size={14} aria-hidden="true" />View larger</button>}
          {['png', 'svg'].includes(format) && !selection && graph.nodes.length > 12 && height > width * 2 && <p className="visual-export-help">This map is much taller than it is wide, so it will be small on a slide. Arrange it with Layout, such as Radial, or export one main branch at a time.</p>}
          {format === 'png' && pngLimited && <p className="visual-export-help">This map is too large for {pngScale}× in a browser. It will be drawn at {png.scale.toFixed(png.scale < 0.1 ? 3 : 2)}×. Export an SVG, or fewer branches, for more detail.</p>}
          {layout && !layout.split && layout.scale < 0.4 && <p className="visual-export-help">Text will be small. Split the map over several pages, or choose larger paper, to make it easier to read.</p>}
          <p className="visual-export-help">Notes and attached files are not part of the picture; cards show a marker for them.</p>
        </div>
      </div>
      {error && <p role="alert" className="rail-form-error">{error}</p>}
      {notice && <p role="status" className="visual-export-help">{notice}</p>}
      {progress && <div className="visual-export-progress"><span role="status">{progress.text}</span>
        <progress aria-label="Export progress" max={progress.total || undefined} value={progress.total ? progress.done : undefined} /></div>}
      <div className="confirm-modal-actions">
        <button type="button" className="confirm-btn cancel" onClick={close}>{busy ? 'Cancel export' : 'Close'}</button>
        <button type="submit" className="confirm-btn primary" disabled={busy || Boolean(layoutError)}>{format === 'print' ? 'Print…' : `Download ${format.toUpperCase()}`}</button>
      </div>
    </form>
  </div>;
}
