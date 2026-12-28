import { useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import { IMAGE_ACCEPT } from '../NodeImages';

// Chooses images to put into the note's text, where pasting is not possible.
export default function InsertImageButton({ className, uploading, onFiles }) {
  const inputRef = useRef(null);
  return <>
    <input ref={inputRef} type="file" accept={IMAGE_ACCEPT} multiple hidden aria-label="Choose images to insert" onChange={(event) => {
      const files = [...(event.target.files || [])];
      event.target.value = '';
      if (files.length) onFiles(files);
    }} />
    <button type="button" className={className} aria-label="Insert image" disabled={uploading}
      title="Insert image (or paste / drop an image into the note)" onClick={() => inputRef.current?.click()}>
      <ImagePlus size={16} aria-hidden="true" />
    </button>
  </>;
}
