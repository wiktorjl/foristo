import { openDocument } from './openDocument.mjs';

// Reading and converting a large map takes seconds, so it runs here.
let opened = null;
self.onmessage = async ({ data: { id, file, choice, limits } }) => {
  try {
    let result;
    if (file) {
      opened = await openDocument(file);
      const { format, sheets, preview } = opened;
      result = { format, sheets, preview };
    } else result = await opened.build(choice, limits);
    self.postMessage({ id, result });
  } catch (error) { self.postMessage({ id, error: { name: error.name, message: error.message } }); }
};
self.postMessage({ ready: true });
