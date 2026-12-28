import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import useDialogFocus from '../utils/useDialogFocus';
import './ImageViewer.css';

// Images that open here: those in a note being read, and those listed with an
// idea. In the editor a click places the cursor, and on the map it selects.
const imageAt = (target) => target?.closest?.('img[data-enlarge]') ?? null;

// Opens an image that is not on the page in this size: { src, alt, background }.
export const viewImage = (image) => window.dispatchEvent(new CustomEvent('turbo:view-image', { detail: image }));

// Shows a clicked image over the whole window, first as large as fits and then
// in its own size. One for the whole app: it listens for the clicks itself.
export default function ImageViewer() {
  const [shown, setShown] = useState(null);

  useEffect(() => {
    const open = (event) => {
      const image = imageAt(event.target);
      if (!image) return;
      setShown({ src: image.currentSrc || image.src, alt: image.alt });
    };
    const keyboard = (event) => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.repeat || !imageAt(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      open(event);
    };
    const show = (event) => setShown(event.detail);
    window.addEventListener('turbo:view-image', show);
    // Before the panels, which keep their clicks to themselves.
    document.addEventListener('click', open, true);
    document.addEventListener('keydown', keyboard, true);
    return () => {
      window.removeEventListener('turbo:view-image', show);
      document.removeEventListener('click', open, true);
      document.removeEventListener('keydown', keyboard, true);
    };
  }, []);

  return shown && <OpenImage image={shown} onClose={() => setShown(null)} />;
}

function OpenImage({ image, onClose }) {
  const [actualSize, setActualSize] = useState(false);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useDialogFocus(true, dialogRef, onClose, closeRef);
  return <div ref={dialogRef} className={`image-viewer${actualSize ? ' actual-size' : ''}`} role="dialog" aria-modal="true" tabIndex={-1}
    aria-label={image.alt ? `Image: ${image.alt}` : 'Image'} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="image-viewer-actions">
      <button type="button" onClick={() => setActualSize(!actualSize)} aria-pressed={actualSize}>
        {actualSize ? <ZoomOut size={18} aria-hidden="true" /> : <ZoomIn size={18} aria-hidden="true" />}
        <span>{actualSize ? 'Fit to screen' : 'Actual size'}</span></button>
      <button ref={closeRef} type="button" onClick={onClose}><X size={18} aria-hidden="true" /><span>Close</span></button>
    </div>
    <img src={image.src} alt={image.alt} style={image.background ? { background: image.background } : undefined} draggable={false} onClick={() => setActualSize(!actualSize)} onError={onClose} />
  </div>;
}
