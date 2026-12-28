// Surfaces reserve their keyboard scope explicitly for their mounted lifetime.
// Modal changes preserve ordering, so a responsive parent cannot overtake its child.
const scopes = [];

export function registerKeyboardScope(kind, elementRef) {
  const entry = { kind, elementRef };
  scopes.push(entry);
  return {
    setKind(nextKind) { entry.kind = nextKind; },
    deactivate() {
      const index = scopes.indexOf(entry);
      if (index !== -1) scopes.splice(index, 1);
    }
  };
}

export function activeKeyboardScope(kind) {
  return scopes.findLast((entry) => (!kind || entry.kind === kind || (kind === 'dialog' && entry.kind === 'modal'))
    && entry.elementRef.current)?.elementRef.current || null;
}

export const hasKeyboardScope = (kind) => Boolean(activeKeyboardScope(kind));
