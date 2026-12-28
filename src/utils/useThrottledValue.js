import { useEffect, useRef, useState } from 'react';

// A value that changes on every keystroke, passed on at most once per interval
// for work that need not keep up with typing.
export default function useThrottledValue(value, interval) {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  const timer = useRef(null);
  useEffect(() => {
    if (value === shown || timer.current) return;
    timer.current = setTimeout(() => { timer.current = null; setShown(latest.current); }, interval);
  }, [value, shown, interval]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return shown;
}
