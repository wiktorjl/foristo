import { useRef, useState } from 'react';

// Callbacks that keep one identity while always running their latest version,
// so a memoized component does not redraw whenever its parent does. Pass the
// same names on every render.
export default function useStableCallbacks(callbacks) {
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const [stable] = useState(() => Object.fromEntries(Object.keys(callbacks)
    .map((name) => [name, (...args) => latest.current[name](...args)])));
  return stable;
}
