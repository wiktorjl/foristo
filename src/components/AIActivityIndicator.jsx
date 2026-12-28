import { useSyncExternalStore } from 'react';
import { Loader2 } from 'lucide-react';
import { getAIActivity, subscribeToAIActivity } from '../utils/api';
import './AISettings.css';

export default function AIActivityIndicator() {
  const count = useSyncExternalStore(subscribeToAIActivity, getAIActivity);
  return count > 0 ? <div className="ai-activity" role="status" aria-live="polite">
    <Loader2 size={16} className="ai-spinner" aria-hidden="true" />
    <span>AI request in progress{count > 1 ? ` · ${count}` : ''}</span>
  </div> : null;
}
