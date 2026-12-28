// Settings this browser remembers between visits, kept in localStorage: view
// and panel choices, collapsed branches, the last project and its camera.
// Browsers may refuse storage (blocked site data, private modes, a full quota),
// and some throw on any use of localStorage, even reading the property. The app
// then keeps these settings for the visit only. Pass browserStorage() wherever
// a function takes a storage, never the bare localStorage global: reading that
// can throw before the function's own guard runs.

export function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

// Without a key, such as before sign-in, there is nothing to read or store.
export function readPreference(key, fallback = null) {
  if (!key) return fallback;
  try { return browserStorage()?.getItem(key) ?? fallback; } catch { return fallback; }
}

// Stores the value as text; null removes the preference.
export function writePreference(key, value) {
  if (!key) return;
  try {
    if (value === null) browserStorage()?.removeItem(key);
    else browserStorage()?.setItem(key, String(value));
  } catch { /* The setting still applies to this visit. */ }
}
