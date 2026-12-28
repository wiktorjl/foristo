import { useLayoutEffect } from 'react';
import { registerKeyboardScope } from './keyboardScope.mjs';

export default function useKeyboardScope(active, elementRef, kind = 'popover') {
  useLayoutEffect(() => {
    if (!active) return;
    const scope = registerKeyboardScope(kind, elementRef);
    return () => scope.deactivate();
  }, [active, elementRef, kind]);
}
