// Downloads a blob under a name. Safari reads the blob only after the user
// allows downloads from this site, so its URL has to outlive that question.
export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A file name every system accepts, from a title. */
export const fileName = (title, extension) =>
  `${Array.from(title.replace(/[\x00-\x1f\x7f/\\<>:"|?*]/g, '_')).slice(0, 120).join('').trim() || 'project'}.${extension}`;
