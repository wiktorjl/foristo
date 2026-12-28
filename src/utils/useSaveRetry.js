import { useEffect, useRef } from 'react';

const RETRY_DELAYS = [1000, 2000, 5000, 10000, 30000];

// Retries failed saves on its own, less and less often, and at once when the
// browser is back online. waiting says a save failed in a way that can pass;
// pending that anything is still unsaved, which is when the waits start over.
export default function useSaveRetry({ waiting, pending, retry }) {
  const attempts = useRef(0);
  const retryRef = useRef(retry);
  retryRef.current = retry;
  useEffect(() => { if (!pending) attempts.current = 0; }, [pending]);
  useEffect(() => {
    if (!waiting) return undefined;
    let timer = null;
    let active = true;
    const online = () => { attempts.current = 0; run(); };
    const run = async () => {
      clearTimeout(timer);
      try { await retryRef.current(); } catch { /* The save lane reports it. */ }
      if (active) schedule();
    };
    const schedule = () => {
      clearTimeout(timer);
      // A manual save can cancel this timer. Only advance the backoff when
      // the automatic retry actually starts.
      timer = setTimeout(() => {
        attempts.current += 1;
        run();
      }, RETRY_DELAYS[Math.min(attempts.current, RETRY_DELAYS.length - 1)]);
    };
    schedule();
    window.addEventListener('online', online);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('online', online); };
  }, [waiting]);
}
