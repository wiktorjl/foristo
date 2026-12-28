// What happened to an image or an @ai instruction in the open note.
export default function NoteBanners({ noteId, images, ai, onSetUpAI }) {
  return <>
    {ai.notice?.noteId === noteId && <div className="note-banner" role="status">
      <span>{ai.notice.text}</span>
      {ai.notice.setup && <button type="button" onClick={() => { ai.dismiss(); onSetUpAI(); }}>Set up AI models</button>}
      <button type="button" onClick={ai.dismiss}>Dismiss</button>
    </div>}
    {images.uploading > 0 && <div className="note-banner" role="status" aria-live="polite">
      <span>{images.uploading === 1 ? 'Uploading image…' : `Uploading ${images.uploading} images…`}</span>
    </div>}
    {images.error && <div className="note-banner error" role="alert">
      <span>{images.error}</span>
      <button type="button" onClick={images.dismiss}>Dismiss</button>
    </div>}
  </>;
}
