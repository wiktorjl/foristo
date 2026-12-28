import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import { api, trackPendingMutation } from '../utils/api';
import { randomId } from '../utils/randomId.mjs';
import { ENLARGEABLE } from '../utils/enlargeable.mjs';
import './NodeImages.css';

const ImagesContext = createContext(null);
const ImageLoadingContext = createContext(null);
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const IMAGE_ACCEPT = TYPES.join(',');
export function imageFiles(transfer) {
  return [...(transfer?.files || [])].filter((file) => TYPES.includes(file.type) || /\.(png|jpe?g|gif|webp)$/i.test(file.name));
}

export function ImageWorkspace({ children, onAttach, onAttachFile }) {
  const [jobs, setJobs] = useState([]);
  const jobsRef = useRef([]);
  const running = useRef(false);
  const mounted = useRef(true);
  const thumbnails = useRef(new Map());
  const lifetime = useRef(new AbortController());
  const visibilityObserver = useRef(null);
  const visibilityCallbacks = useRef(new Map());
  const attachRef = useRef(onAttach);
  attachRef.current = onAttach;
  const attachFileRef = useRef(onAttachFile);
  attachFileRef.current = onAttachFile;
  const update = () => { if (mounted.current) setJobs([...jobsRef.current]); };
  useEffect(() => {
    mounted.current = true;
    const thumbnailCache = thumbnails.current;
    const callbacks = visibilityCallbacks.current;
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const leaving = (event) => {
      if (!jobsRef.current.some((job) => job.file)) return;
      event.preventDefault(); event.returnValue = '';
    };
    window.addEventListener('beforeunload', leaving);
    return () => {
      mounted.current = false; lifetime.current.abort(); thumbnailCache.clear();
      visibilityObserver.current?.disconnect(); visibilityObserver.current = null; callbacks.clear();
      window.removeEventListener('beforeunload', leaving);
    };
  }, []);
  const getThumbnail = useCallback((mapId, assetId) => {
    const key = `${mapId}:${assetId}`;
    if (thumbnails.current.has(key)) return thumbnails.current.get(key);
    const promise = scheduledThumbnail(mapId, assetId, lifetime.current.signal).then((blob) => {
      if (!blob) thumbnails.current.delete(key);
      return blob;
    }).catch((error) => { thumbnails.current.delete(key); throw error; });
    thumbnails.current.set(key, promise);
    if (thumbnails.current.size > 128) thumbnails.current.delete(thumbnails.current.keys().next().value);
    return promise;
  }, []);
  async function drain() {
    if (running.current) return;
    running.current = true;
    try {
      let job;
      while (mounted.current && (job = jobsRef.current.find((item) => item.status === 'queued'))) {
        job.status = 'uploading'; update();
        try {
          const { assets, limits } = await api.getAssets(job.mapId);
          // An unattached upload can be reclaimed while a failed job is open.
          // Reuse its bytes only while the server still knows the asset.
          if (job.asset && !assets.some((asset) => asset.id === job.asset.id)) job.asset = null;
          if (job.file.size > limits.maxBytes) throw new Error(`Choose a file no larger than ${limits.maxBytes.toLocaleString()} bytes.`);
          const { asset } = job.asset ? { asset: job.asset } : await api.uploadAsset(job.mapId, job.file, {
            uploadId: job.id, onProgress: (percent) => { job.percent = percent; update(); }
          });
          job.asset = asset;
          job.percent = 100; job.status = 'processing'; update();
          if (job.kind === 'image') {
            if (!TYPES.includes(asset.media_type)) throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
            // Decode and cache a bounded first-frame derivative before attaching the source.
            await getThumbnail(job.mapId, asset.id);
          }
          if (!mounted.current) break;
          if (job.kind === 'file') attachFileRef.current(job.mapId, job.nodeId, asset, limits.maxPerNode);
          else attachRef.current(job.mapId, job.nodeId, asset, job.replaceId, limits.maxPerNode);
          job.status = 'done'; job.file = null;
        } catch (error) { job.status = 'error'; job.error = error.message; }
        update();
      }
    } finally { running.current = false; }
  }
  const enqueue = (mapId, nodeId, files, replaceId = null, kind = 'image') => {
    for (const file of kind === 'file' ? [...files] : [...files].slice(0, replaceId ? 1 : 32)) {
      const supported = kind === 'file' || TYPES.includes(file.type) || (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name));
      jobsRef.current.push({ id: randomId(), mapId, nodeId, replaceId, kind, name: file.name, file, size: file.size, type: file.type,
        percent: 0, status: supported ? 'queued' : 'error', error: supported ? '' : 'Choose a PNG, JPEG, GIF or WebP image.' });
    }
    update(); void trackPendingMutation(drain());
  };
  const retry = (id) => {
    const job = jobsRef.current.find((item) => item.id === id);
    if (job) { job.status = 'queued'; job.percent = 0; update(); void trackPendingMutation(drain()); }
  };
  const dismiss = (id) => { jobsRef.current = jobsRef.current.filter((job) => job.id !== id); update(); };
  const observeVisibility = useCallback((element, callback) => {
    if (!visibilityObserver.current) visibilityObserver.current = new IntersectionObserver((entries) => {
      for (const entry of entries) visibilityCallbacks.current.get(entry.target)?.(entry.isIntersecting);
    }, { rootMargin: '200px' });
    visibilityCallbacks.current.set(element, callback);
    visibilityObserver.current.observe(element);
    return () => { visibilityObserver.current?.unobserve(element); visibilityCallbacks.current.delete(element); };
  }, []);
  const loading = useMemo(() => ({ getThumbnail, observeVisibility }), [getThumbnail, observeVisibility]);
  return <ImageLoadingContext.Provider value={loading}>
    <ImagesContext.Provider value={{ jobs, enqueue, retry, dismiss }}>{children}</ImagesContext.Provider>
  </ImageLoadingContext.Provider>;
}

export function useImageUploads() { return useContext(ImagesContext); }

export function useFileUploads() {
  const { jobs, enqueue, retry, dismiss } = useContext(ImagesContext);
  return { jobs: jobs.filter((job) => job.kind === 'file'), retry, dismiss,
    enqueue: (mapId, nodeId, files) => enqueue(mapId, nodeId, files, null, 'file') };
}

// Thumbnails load only when their card approaches the viewport. A small global
// scheduler bounds simultaneous authenticated decodes/downloads; each mounted
// image owns and revokes its object URL, including on map/account changes.
let active = 0;
const waiting = [];
function scheduledThumbnail(mapId, assetId, signal) {
  return new Promise((resolve, reject) => {
    waiting.push(async () => {
      if (signal.aborted) { resolve(null); return; }
      active++;
      try { resolve(await api.getThumbnail(mapId, assetId)); } catch (error) { reject(error); }
      finally { active--; pump(); }
    });
    pump();
  });
}
function pump() { while (active < 4 && waiting.length) void waiting.shift()(); }

export function AssetImage({ mapId, image, thumbnail = false }) {
  const { getThumbnail, observeVisibility } = useContext(ImageLoadingContext);
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({});
  useEffect(() => {
    if (!ref.current) return;
    return observeVisibility(ref.current, setVisible);
  }, [observeVisibility]);
  useEffect(() => {
    if (!visible) { setState({}); return; }
    const controller = new AbortController();
    let url;
    setState({});
    // The thumbnail is an endpoint of its own, not a free step in front of a
    // full download. Requesting it only to discard it made every detail image
    // pay for a server-side sharp decode plus an extra round trip.
    const request = thumbnail
      ? getThumbnail(mapId, image.asset_id)
      : api.downloadAsset(mapId, image.asset_id);
    request.then((blob) => {
      if (controller.signal.aborted || !blob) return;
      // Downloads stay inert octet-stream on the wire; only allowlisted raster
      // references enter an img element. No token is ever put into an img URL.
      url = URL.createObjectURL(blob);
      setState({ url });
    }).catch((error) => { if (!controller.signal.aborted) setState({ error: error.message }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [mapId, image.asset_id, thumbnail, visible, attempt, getThumbnail]);
  return <div ref={ref} className={thumbnail ? 'node-thumbnail' : 'detail-image-preview'}>
    {state.error ? <div className="image-recovery" role="status">
      <span>{thumbnail ? 'Image unavailable' : state.error}</span>
      <button type="button" aria-label="Retry image" onMouseDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); setAttempt((value) => value + 1); }}><RefreshCw size={12} />Retry</button>
    </div> : state.url ? <img src={state.url} alt={image.alt} {...(!thumbnail && ENLARGEABLE)} draggable={false} decoding="async"
      onError={() => setState({ error: 'Image could not be displayed. Retry or replace it.' })} />
      : <span className="image-loading" role="status">{visible ? 'Loading image…' : 'Image'}</span>}
  </div>;
}

export function ImageUploadNotice({ onOpen }) {
  const { jobs, dismiss } = useImageUploads();
  const activeJobs = jobs.filter((job) => job.status !== 'done');
  if (!activeJobs.length) return null;
  const failed = activeJobs.find((job) => job.status === 'error');
  const job = failed || activeJobs[0];
  const kind = job.kind === 'file' ? 'file' : 'image';
  return <div className="image-upload-notice" role="status">
    {failed ? `${failed.name}: ${failed.error}` : `Uploading ${kind}s… Keep this tab open until they save.`}
    <button type="button" className="btn-secondary-sm" onClick={() => onOpen(job)}>Open {kind} uploads</button>
    {failed && <button type="button" className="btn-secondary-sm" onClick={() => dismiss(failed.id)}>Dismiss upload</button>}
  </div>;
}

export default function NodeImages({ node, onUpdateNode }) {
  const { jobs, enqueue, retry, dismiss } = useImageUploads();
  const picker = useRef(null);
  const replace = useRef(null);
  const [dragging, setDragging] = useState(false);
  const images = node.images || [];
  const saveImages = (next, detachedId) => onUpdateNode(node.id, {
    images: next, asset_ids: (node.asset_ids || []).filter((id) => id !== detachedId),
    attachment_labels: Object.fromEntries(Object.entries(node.attachment_labels || {}).filter(([id]) => id !== detachedId))
  });
  const pick = (id = null) => { replace.current = id; picker.current.multiple = !id; picker.current.value = ''; picker.current.click(); };
  const receive = (files) => enqueue(node.map_id, node.id, files);
  return <section tabIndex={-1} className={`detail-field-group node-images ${dragging ? 'dragging' : ''}`} aria-label="Node images"
    onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
    onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setDragging(false); receive(event.dataTransfer.files); }}
    onPaste={(event) => { const files = imageFiles(event.clipboardData); if (files.length) { event.preventDefault(); event.stopPropagation(); receive(files); } }}>
    <div className="detail-label-row"><span className="detail-label"><ImagePlus size={13} />Images</span>
      <button type="button" className="btn-secondary-sm" onClick={() => pick()}><ImagePlus size={14} />Add images</button></div>
    <input ref={picker} className="sr-only" type="file" accept={IMAGE_ACCEPT} multiple aria-label="Choose node images"
      onChange={(event) => enqueue(node.map_id, node.id, event.target.files, replace.current)} />
    {!images.length && <details className="media-help"><summary>Image types &amp; ways to add</summary>
      <p>Choose images, paste, or drop PNG, JPEG, GIF or WebP files here.</p></details>}
    {images.map((image, index) => <figure key={image.asset_id} className="node-image-entry">
      <AssetImage mapId={node.map_id} image={image} />
      <figcaption>
        <label htmlFor={`image-alt-${image.asset_id}`}>Alternative text {images.length > 1 ? `(${index + 1})` : ''}</label>
        <input id={`image-alt-${image.asset_id}`} type="text" maxLength={2000} value={image.alt} placeholder="Describe the image"
          onChange={(event) => onUpdateNode(node.id, { images: images.map((item) => item.asset_id === image.asset_id ? { ...item, alt: event.target.value } : item) }, `image-alt:${image.asset_id}`)} />
        <div className="image-actions"><button type="button" className="btn-secondary-sm" onClick={() => pick(image.asset_id)}>Replace image</button>
          <button type="button" className="btn-danger-sm" onClick={() => saveImages(images.filter((item) => item.asset_id !== image.asset_id), image.asset_id)}><Trash2 size={13} />Remove image</button></div>
      </figcaption>
    </figure>)}
    {jobs.filter((job) => job.kind === 'image' && job.mapId === node.map_id && job.nodeId === node.id).map((job) => <div key={job.id} className="image-upload-job" role={job.status === 'error' ? 'alert' : 'status'}>
      <span>{job.name}</span>
      {['uploading', 'queued', 'processing'].includes(job.status) && <><progress aria-label={`Uploading ${job.name}`} max="100" value={job.percent} />
        <span>{job.status === 'queued' ? 'Queued' : job.percent === 100 ? 'Preparing image…' : `Uploading ${job.percent}%`}</span></>}
      {job.status === 'done' && <span>Uploaded</span>}
      {job.status === 'error' && <><span>{job.error}</span><button type="button" className="btn-secondary-sm" onClick={() => retry(job.id)}>Retry upload</button></>}
      {['done', 'error'].includes(job.status) && <button type="button" className="btn-secondary-sm" onClick={() => dismiss(job.id)}>Dismiss</button>}
    </div>)}
  </section>;
}
