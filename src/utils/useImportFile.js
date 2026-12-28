import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { createImportSession } from './importers/importSession.mjs';

const EMPTY = { file: null, reading: false, format: null, preview: null, sheets: [], choice: 'all', built: null, error: '' };
const importId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const changedFile = (file, cause) => new Error(`“${file.name}” has changed or moved since you chose it. Nothing was imported. Choose the file again.`, { cause });

/**
 * The file chosen for an import: opened, and for other formats than OPML
 * converted, as soon as it is chosen, so a preview can show it. Every state has
 * an importId for its contents, which stays the same when an import is retried.
 */
export default function useImportFile() {
  const [state, setState] = useState(EMPTY);
  const sessionRef = useRef(null);
  const openingRef = useRef(null);
  const requestRef = useRef(0);
  useEffect(() => () => { requestRef.current++; sessionRef.current?.close(); }, []);

  // Runs a step for the file, unless another file or choice replaces it first.
  // Resolves to the resulting state, or null.
  const run = (file, step) => {
    const request = ++requestRef.current;
    openingRef.current = step().then((result) => ({ reading: false, ...result }), (error) => {
      const unreadable = ['NotReadableError', 'NotFoundError'].includes(error.name);
      return { ...EMPTY, ...(unreadable ? {} : { file }), error: unreadable ? changedFile(file).message : error.message || 'This file could not be read.' };
    }).then((result) => {
      if (request !== requestRef.current) return null;
      setState((current) => ({ ...current, ...result }));
      return result;
    });
  };
  const build = async (choice) => ({ built: await sessionRef.current.build(choice, await api.getImportLimits()), importId: importId() });

  return {
    ...state,
    choose(file) {
      sessionRef.current?.close();
      sessionRef.current = file && createImportSession();
      setState({ ...EMPTY, file, reading: Boolean(file), importId: importId() });
      if (!file) { requestRef.current++; return; }
      run(file, async () => {
        const { format, sheets = [], preview = null } = await sessionRef.current.open(file);
        return { format, sheets, preview, ...(format === 'OPML' ? {} : await build('all')) };
      });
    },
    chooseSheet(choice) {
      setState((current) => ({ ...current, choice, reading: true, error: '' }));
      run(state.file, () => build(choice));
    },
    forget: () => setState((current) => ({ ...EMPTY, error: current.error })),
    /** Resolves when a file that is still being read has been. */
    opened: () => openingRef.current
  };
}
