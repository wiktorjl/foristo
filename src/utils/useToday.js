import { useEffect, useState } from 'react';
import { localDay } from './taskList.mjs';

/** Today's date, also in a tab that stays open past midnight. */
export default function useToday() {
  const [today, setToday] = useState(() => localDay());
  useEffect(() => {
    const update = () => setToday(localDay());
    const timer = setInterval(update, 60_000);
    // Timers can stand still in a sleeping computer or a hidden tab.
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return today;
}
