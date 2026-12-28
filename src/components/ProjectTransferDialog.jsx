import { useEffect, useRef, useState } from 'react';
import { Download, TriangleAlert, Upload } from 'lucide-react';
import ImportPreview from './ImportPreview';
import useDialogFocus from '../utils/useDialogFocus';
import useImportFile, { changedFile } from '../utils/useImportFile';
import { droppedFiles, pickedFiles } from '../utils/pickedFiles.mjs';
import { fileName, saveFile } from '../utils/saveFile';
import { OPML_IMPORT_LIMIT, OPML_IMPORT_MAX_BYTES } from '../../shared/opml.mjs';
import './ProjectTransferDialog.css';
import { brand } from '../../shared/branding.mjs';

// What to upload for a chosen file. A file that changed on disk since then
// cannot be uploaded: Chromium and WebKit refuse to read it, and Firefox sends
// the new text under the old length. So read it first, unless it is too large to
// hold in memory, and fail with a message instead of a network error.
const READ_FIRST_BYTES = 64 * 1024 * 1024;
async function readChosenFile(file) {
  try {
    if (file.size <= READ_FIRST_BYTES) return new Blob([await file.arrayBuffer()]);
    await file.slice(0, 1).arrayBuffer();
    return file;
  } catch (cause) { throw changedFile(file, cause); }
}

// Phones offer only the types they know for a list like this and would grey out
// mind maps, so there every file can be chosen. The contents decide anyway.
const ACCEPT = '.zip,.opml,.xml,.xmind,.md,.markdown,.txt,.mm,.mmap,.xmmap,text/x-opml,application/xml,text/xml,text/markdown,text/plain';
const FORMATS = {
  opml: { name: 'OPML', extension: 'opml' },
  markdown: { name: 'Markdown', extension: 'md' },
  notes: { name: 'notes', extension: 'zip' }
};
const canChooseFolder = () => !isTouch() && 'webkitdirectory' in document.createElement('input');
const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

export default function ProjectTransferDialog({ mode, map, onImport, onExport, onClose }) {
  const dialogRef = useRef(null);
  const initialRef = useRef(null);
  const doneRef = useRef(null);
  const fileRef = useRef(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const chosen = useImportFile();
  const { file, built } = chosen;
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notices, setNotices] = useState([]);
  const folderRef = useRef(null);
  const [format, setFormat] = useState('opml');
  const importing = mode === 'import';
  // OPML goes to the server as it is, which has the last word on it. Files of
  // other formats are imported as the preview shows them.
  const isOpml = chosen.format === 'OPML' || (!chosen.format && !file?.entries && /\.(?:opml|xml)$/i.test(file?.name ?? ''));
  const shown = built ?? chosen.preview;
  const canImport = Boolean(file) && !busy && (isOpml || (built && !chosen.reading));
  const close = () => { if (!busyRef.current) onClose(); };
  useDialogFocus(true, dialogRef, close, initialRef);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  useEffect(() => { if (notices.length) doneRef.current?.focus(); }, [notices]);

  const submit = async (event) => {
    event.preventDefault();
    if (busyRef.current || (importing && !canImport)) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    let received;
    try {
      if (importing) {
        if (isOpml && file.size > OPML_IMPORT_MAX_BYTES) throw new Error(`Choose an OPML file of at most ${OPML_IMPORT_LIMIT}, including attachments.`);
        // Import was pressed before the file was read. If it is no OPML after
        // all, its preview or what is wrong with it comes first.
        if (isOpml && !chosen.format && (await chosen.opened())?.format !== 'OPML') return;
        let contents = built?.opml;
        if (isOpml) try { contents = await readChosenFile(file); } catch (error) { if (mountedRef.current) chosen.forget(); throw error; }
        received = await onImport(contents, chosen.importId, built?.folded);
      } else {
        const { blob, notices: exportNotices } = await onExport(map.id, format);
        received = exportNotices;
        if (!mountedRef.current) return;
        saveFile(blob, fileName(map.title, FORMATS[format].extension));
      }
      if (!mountedRef.current) return;
      if (received.length) setNotices(received);
      else onClose();
    } catch (error) {
      if (mountedRef.current) setError(error.message || 'Project transfer failed. Please try again.');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  // Something was left out or adjusted: stay open until the person has seen it.
  if (notices.length) return <div className="confirm-modal-backdrop">
    <div ref={dialogRef} className="confirm-modal project-transfer-dialog" role="dialog" aria-modal="true" tabIndex={-1}
      aria-labelledby="project-transfer-title" aria-describedby="project-transfer-notices">
      <TriangleAlert size={24} aria-hidden="true" />
      <h2 id="project-transfer-title" className="confirm-modal-title">{importing ? 'Project imported, with notes' : 'Project exported, with notes'}</h2>
      <ul id="project-transfer-notices" className="project-transfer-notices">{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
      <div className="confirm-modal-actions"><button ref={doneRef} type="button" className="confirm-btn primary" onClick={onClose}>Done</button></div>
    </div>
  </div>;

  const choose = (next) => { setError(''); chosen.choose(next); };
  const dropTarget = importing ? {
    onDragOver: (event) => { event.preventDefault(); setDropping(!busy); },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropping(false); },
    onDrop: (event) => {
      event.preventDefault();
      setDropping(false);
      const { files } = event.dataTransfer;
      if (busy || !files.length) return;
      void droppedFiles(event.dataTransfer).then((dropped) => { if (mountedRef.current && dropped) choose(dropped); },
        () => { if (mountedRef.current) setError('These files could not be read. Use Choose file or Choose folder instead.'); });
    }
  } : {};
  const problem = error || chosen.error;

  return <div className="confirm-modal-backdrop" onClick={close} {...dropTarget}>
    <form ref={dialogRef} className={`confirm-modal project-transfer-dialog${importing && shown ? ' with-preview' : ''}${dropping ? ' dropping' : ''}`} role="dialog" aria-modal="true" tabIndex={-1}
      aria-labelledby="project-transfer-title" aria-describedby="project-transfer-description" aria-busy={busy}
      onClick={(event) => event.stopPropagation()} onSubmit={submit}>
      {importing ? <Upload size={24} aria-hidden="true" /> : <Download size={24} aria-hidden="true" />}
      <h2 id="project-transfer-title" className="confirm-modal-title">{importing ? 'Import project' : 'Export project'}</h2>
      <p id="project-transfer-description" className="confirm-modal-desc">{importing
        ? `Open a mind map or outline as a new project. Choose a file${isTouch() ? '' : ' or drop it here'}, and see what it holds before importing it. Several Markdown files${isTouch() ? '' : ' or a folder of them'} become one project, with a note for each file and their links intact.`
        : format === 'notes'
          ? `Download “${map.title}” as a zip of Markdown files, one for each idea. Pending edits will be saved first.`
          : format === 'markdown'
          ? `Download “${map.title}” as a Markdown file with every idea and its notes. Pending edits will be saved first.`
          : `Download “${map.title}” as OPML, including all ideas, notes, images and attached files. Pending edits will be saved first.`}</p>
      {importing && <div className="project-transfer-file">
        <label htmlFor="project-import-file">Xmind, MindManager, FreeMind, Freeplane, OPML, Markdown or plain text file</label>
        <div className="project-transfer-file-choice">
          <button ref={initialRef} type="button" onClick={() => {
            // Choosing the same file again only counts as a change after a reset.
            fileRef.current.value = '';
            fileRef.current.click();
          }} disabled={busy}>Choose file</button>
          {canChooseFolder() && <button type="button" onClick={() => { folderRef.current.value = ''; folderRef.current.click(); }} disabled={busy}>Choose folder</button>}
          <span role="status" className="project-transfer-filename">{file ? chosen.reading ? `Reading ${file.name}…` : file.name : 'No file selected'}</span>
        </div>
        <input ref={folderRef} hidden type="file" webkitdirectory="" aria-label="Folder of Markdown files" disabled={busy}
          onChange={(event) => { const picked = pickedFiles(event.target.files); if (picked) choose(picked); }} />
        <input id="project-import-file" ref={fileRef} hidden type="file" multiple accept={isTouch() ? undefined : ACCEPT} disabled={busy}
          onChange={(event) => choose(pickedFiles(event.target.files))} />
      </div>}
      {importing && shown && <ImportPreview title={shown.title} ideas={shown.ideas} notices={built?.notices}>
        {chosen.sheets.length > 1 && <label className="import-sheet">Sheet
          <select value={chosen.choice} disabled={busy} onChange={(event) => { setError(''); chosen.chooseSheet(event.target.value === 'all' ? 'all' : Number(event.target.value)); }}>
            <option value="all">All {chosen.sheets.length} sheets in one project</option>
            {chosen.sheets.map((sheet, index) => <option key={index} value={index}>{sheet}</option>)}
          </select>
        </label>}
      </ImportPreview>}
      {!importing && <fieldset className="project-transfer-format" disabled={busy}>
        <legend>Format</legend>
        <label className={format === 'opml' ? 'selected' : ''}>
          <input type="radio" name="project-export-format" value="opml" checked={format === 'opml'}
            onChange={() => { setFormat('opml'); setError(''); }} />
          <span><strong>OPML project</strong><small>Reimport with files, tasks and tours</small></span>
        </label>
        <label className={format === 'markdown' ? 'selected' : ''}>
          <input type="radio" name="project-export-format" value="markdown" checked={format === 'markdown'}
            onChange={() => { setFormat('markdown'); setError(''); }} />
          <span><strong>Markdown notes</strong><small>One text file of every idea and its notes</small></span>
        </label>
        <label className={format === 'notes' ? 'selected' : ''}>
          <input type="radio" name="project-export-format" value="notes" checked={format === 'notes'}
            onChange={() => { setFormat('notes'); setError(''); }} />
          <span><strong>Folder of notes</strong><small>A Markdown file for each idea, with files and links</small></span>
        </label>
      </fieldset>}
      <p className="project-transfer-help">{importing
        ? built ? `${brand.name} arranges the ideas and uses your own theme. Colors, shapes and connections it knows are kept.`
          : `Up to ${OPML_IMPORT_LIMIT}, including files. Attachments must meet this server’s upload limits.`
        : format === 'notes'
          ? 'Unpack it to use the notes in Obsidian or any text editor, or import the zip here again. [[Links]] keep working. The order of ideas, visual formatting, tours and version history are not included.'
          : format === 'markdown'
          ? 'Includes ideas, notes, tasks, cross-links and the names of images and files. The files themselves, visual formatting, tours and version history are not included.'
          : 'Includes images in notes, cross-links, formatting, tasks and tours. Version history and collapsed branches are not included. Other OPML apps may only read the ideas and notes.'}</p>
      {problem && <p role="alert" className="rail-form-error">{problem}</p>}
      <div className="confirm-modal-actions">
        <button type="button" className="confirm-btn cancel" onClick={close} disabled={busy}>Cancel</button>
        <button ref={importing ? undefined : initialRef} type="submit" className="confirm-btn primary" disabled={importing ? !canImport : busy}>
          {busy ? importing ? 'Importing…' : 'Preparing export…' : importing ? 'Import project' : `Download ${FORMATS[format].name}`}
        </button>
      </div>
      {busy && <p role="status" className="project-transfer-help">{importing ? 'Importing ideas and files…' : 'Saving changes and preparing your download…'}</p>}
    </form>
  </div>;
}
