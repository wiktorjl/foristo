// The system clipboard for menu items and buttons, which get no clipboard event.
// Browsers may refuse either direction, for example over plain HTTP, so the
// result says whether it worked.

/** @param {{text: string, html: string}} data @returns {Promise<boolean>} */
export async function writeClipboard({ text, html }) {
  if (navigator.clipboard?.write && globalThis.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
      return true;
    } catch { /* Try the older way. */ }
  }
  return copyByCommand({ text, html });
}

// Works without a secure context. Safari copies only when something is selected.
function copyByCommand({ text, html }) {
  const focused = document.activeElement;
  const holder = document.createElement('span');
  holder.textContent = '.';
  holder.style.cssText = 'position:fixed;top:0;opacity:0;user-select:text;-webkit-user-select:text';
  document.body.append(holder);
  let written = false;
  const write = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData('text/html', html);
    written = true;
  };
  window.addEventListener('copy', write, true);
  try {
    getSelection().selectAllChildren(holder);
    return document.execCommand('copy') && written;
  } catch { return false; } finally {
    window.removeEventListener('copy', write, true);
    getSelection().removeAllRanges();
    holder.remove();
    focused?.focus?.({ preventScroll: true });
  }
}

/**
 * What the clipboard holds, or null when the browser does not say.
 * @returns {Promise<{text: string, html: string, image: boolean} | null>}
 */
export async function readClipboard() {
  try {
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read();
      const read = async (type) => {
        const item = items.find((entry) => entry.types.includes(type));
        return item ? (await item.getType(type)).text() : '';
      };
      return { text: await read('text/plain'), html: await read('text/html'),
        image: items.some((item) => item.types.some((type) => type.startsWith('image/'))) };
    }
    if (navigator.clipboard?.readText) return { text: await navigator.clipboard.readText(), html: '', image: false };
  } catch { /* Refused, or dismissed by the person. */ }
  return null;
}
