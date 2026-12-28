import { useEffect, useRef, useState } from 'react';
import { Download, Paperclip, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../utils/api';
import { saveFile } from '../utils/saveFile';
import { useFileUploads } from './NodeImages';
import './NodeAttachments.css';

const TYPE_NAMES = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/gif': 'GIF', 'image/webp': 'WebP',
  'application/pdf': 'PDF', 'text/plain': 'Text', 'text/html': 'HTML', 'image/svg+xml': 'SVG' };
const typeName = (type) => TYPE_NAMES[type] || type || 'File';

function fileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${Math.round(bytes / 1024 * 10) / 10} KiB`;
  return `${Math.round(bytes / 1048576 * 10) / 10} MiB`;
}

function Attachment({ asset, label, onRename, onRemove, onDownload, downloading, error }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const [labelError, setLabelError] = useState('');
  const renameButton = useRef(null);
  const finish = () => { setEditing(false); requestAnimationFrame(() => renameButton.current?.focus()); };
  return <li className="node-attachment" data-asset-id={asset.id}>
    {editing ? <form className="attachment-rename" data-escape-scope onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); finish(); }
    }} onSubmit={(event) => {
      event.preventDefault();
      if (!draft.trim() || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(draft)) {
        setLabelError('Enter a label without control characters.'); return;
      }
      onRename(draft.trim()); finish();
    }}>
      <label htmlFor={`attachment-label-${asset.id}`}>Display label</label>
      <input id={`attachment-label-${asset.id}`} autoFocus type="text" value={draft} maxLength={180} required
        onChange={(event) => { setDraft(event.target.value); setLabelError(''); }} />
      {labelError && <span role="alert">{labelError}</span>}
      <div className="attachment-actions"><button type="submit" className="btn-secondary-sm">Save label</button>
        <button type="button" className="btn-secondary-sm" onClick={finish}>Cancel</button></div>
    </form> : <span className="attachment-name">{label}</span>}
    {(editing || label !== asset.name) && <span className="attachment-filename">{asset.name}</span>}
    <span className="attachment-meta">{typeName(asset.media_type)} · {fileSize(asset.size)} · Attached</span>
    <div className="attachment-actions">
      <button type="button" className="btn-secondary-sm" disabled={downloading} aria-label={`Download ${label}`} onClick={onDownload}>
        <Download size={13} />{downloading ? 'Downloading…' : 'Download'}</button>
      {!editing && <button ref={renameButton} type="button" className="btn-secondary-sm" aria-label={`Rename ${label}`} onClick={() => {
        setDraft(label); setLabelError(''); setEditing(true);
      }}><Pencil size={13} />Rename</button>}
      <button type="button" className="btn-danger-sm" aria-label={`Remove attachment ${label}`} onClick={onRemove}>
        <Trash2 size={13} />Remove</button>
    </div>
    {error && <div className="attachment-error" role="alert"><span>{error}</span>
      <button type="button" className="btn-secondary-sm" onClick={onDownload}>Retry download</button></div>}
  </li>;
}

export default function NodeAttachments({ node, onUpdateNode, focusRequest }) {
  const { jobs, enqueue, retry, dismiss } = useFileUploads();
  const section = useRef(null);
  const picker = useRef(null);
  const alive = useRef(true);
  const [listing, setListing] = useState({ assets: [], loading: true });
  const [attempt, setAttempt] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [downloads, setDownloads] = useState({});
  const ids = node.asset_ids || [];
  const referenceKey = ids.join(',');
  useEffect(() => {
    let active = true;
    setListing((current) => ({ ...current, loading: true, error: null }));
    api.getAssets(node.map_id).then((data) => {
      if (active) setListing({ ...data, loading: false });
    }).catch((error) => {
      if (active) setListing((current) => ({ ...current, loading: false, error: error.message }));
    });
    return () => { active = false; };
  }, [node.map_id, referenceKey, attempt]);
  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => {
      section.current?.focus({ preventScroll: true });
      section.current?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const nodeJobs = jobs.filter((job) => job.mapId === node.map_id && job.nodeId === node.id);
  const assets = new Map([...listing.assets, ...nodeJobs.filter((job) => job.asset).map((job) => job.asset)].map((asset) => [asset.id, asset]));
  const missing = ids.some((id) => !assets.has(id));
  const receive = (files) => enqueue(node.map_id, node.id, files);
  const remove = (id) => {
    onUpdateNode(node.id, {
      asset_ids: ids.filter((item) => item !== id),
      images: (node.images || []).filter((image) => image.asset_id !== id),
      attachment_labels: Object.fromEntries(Object.entries(node.attachment_labels || {}).filter(([key]) => key !== id))
    });
    // The reference is removed through content history; the stored file remains
    // available to undo/redo and version restoration.
    requestAnimationFrame(() => section.current?.focus({ preventScroll: true }));
  };
  const download = async (asset) => {
    setDownloads((current) => ({ ...current, [asset.id]: { loading: true } }));
    try {
      const bytes = await api.downloadAsset(node.map_id, asset.id);
      if (!alive.current) return;
      saveFile(new Blob([bytes], { type: 'application/octet-stream' }), asset.name);
      setDownloads((current) => ({ ...current, [asset.id]: {} }));
    } catch (error) {
      if (alive.current) setDownloads((current) => ({ ...current, [asset.id]: { error: error.message } }));
    }
  };
  return <section ref={section} tabIndex={-1} className={`detail-field-group node-attachments ${dragging ? 'dragging' : ''}`}
    aria-label="Node attachments" onDragOver={(event) => {
      if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.stopPropagation(); setDragging(true); }
    }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={(event) => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault(); event.stopPropagation(); setDragging(false); receive(event.dataTransfer.files);
    }}>
    <div className="detail-label-row"><span className="detail-label"><Paperclip size={13} />Attached files {ids.length ? `(${ids.length})` : ''}</span>
      <button type="button" className="btn-secondary-sm" onClick={() => { picker.current.value = ''; picker.current.click(); }}><Plus size={14} />Add files</button></div>
    <input ref={picker} className="sr-only" tabIndex={-1} type="file" multiple aria-label="Choose node attachments"
      accept={listing.limits?.allowedTypes.join(',')} onChange={(event) => receive(event.target.files)} />
    {listing.limits && <details className="media-help"><summary>File types &amp; limits</summary>
      <p>Add supporting files, or drop them here. Up to {fileSize(listing.limits.maxBytes)} per file · {listing.limits.maxPerNode} files per idea.<br />
        Allowed: {listing.limits.allowedTypes.map(typeName).join(', ')}.</p></details>}
    {listing.loading && missing && <p role="status" className="attachment-hint">Loading file list…</p>}
    {(listing.error || (!listing.loading && missing)) && <div className="attachment-error" role="alert">
      <span>{listing.error || 'File metadata is unavailable. Retry the file list.'}</span>
      <button type="button" className="btn-secondary-sm" onClick={() => setAttempt((value) => value + 1)}>Retry file list</button>
    </div>}
    <ul className="attachment-list">
      {ids.map((id) => {
        const asset = assets.get(id);
        if (!asset) return <li key={id} className="node-attachment"><span>{listing.loading ? 'Loading file…' : 'File metadata unavailable'}</span>
          <button type="button" className="btn-danger-sm" onClick={() => remove(id)}>Remove attachment</button></li>;
        return <Attachment key={id} asset={asset} label={node.attachment_labels?.[id] || asset.name}
          downloading={downloads[id]?.loading} error={downloads[id]?.error} onDownload={() => download(asset)} onRemove={() => remove(id)}
          onRename={(label) => {
            const labels = { ...node.attachment_labels };
            if (label === asset.name) delete labels[id]; else labels[id] = label;
            onUpdateNode(node.id, { attachment_labels: labels });
          }} />;
      })}
    </ul>
    {nodeJobs.filter((job) => job.status !== 'done').map((job) => <div key={job.id} className="attachment-upload-job" role={job.status === 'error' ? 'alert' : 'status'}>
      <span className="attachment-name">{job.name}</span><span className="attachment-meta">{typeName(job.type)} · {fileSize(job.size)}</span>
      {job.status !== 'error' ? <><progress aria-label={`Uploading ${job.name}`} max="100" value={job.percent} />
        <span>{job.status === 'queued' ? 'Queued' : job.status === 'processing' ? 'Attaching…' : `Uploading ${job.percent}%`}</span></>
        : <><span>{job.error}</span><div className="attachment-actions">
          <button type="button" className="btn-secondary-sm" onClick={() => retry(job.id)}>Retry upload</button>
          <button type="button" className="btn-secondary-sm" onClick={() => dismiss(job.id)}>Dismiss upload</button></div></>}
    </div>)}
  </section>;
}
