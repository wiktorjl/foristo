import { useEffect, useState } from 'react';
import { api, subscribeToAIConfig } from './api';

// Whether the model in a slot, or 'webSearch', is set up, so a panel can say what is missing
// before a request fails; null until known. Follows changes made in AI models.
export default function useAIReady(slot) {
  const [ready, setReady] = useState(null);
  useEffect(() => {
    let current = true;
    const accept = (data) => { if (current) setReady(Boolean((slot === 'webSearch' ? data.webSearch : data.configs.find((item) => item.id === slot))?.ready)); };
    // If the settings cannot be read, the request itself reports the problem.
    api.getAIConfig().then(accept).catch(() => { if (current) setReady(true); });
    const unsubscribe = subscribeToAIConfig(accept);
    return () => { current = false; unsubscribe(); };
  }, [slot]);
  return ready;
}
