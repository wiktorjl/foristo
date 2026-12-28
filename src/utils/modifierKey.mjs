/** How the primary modifier of shortcuts is written on this device. */
export const MODIFIER_KEY = /mac|iphone|ipad/i.test(globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || '') ? '⌘' : 'Ctrl+';
/** The same together with Alt (Option). */
export const ALT_MODIFIER_KEY = MODIFIER_KEY === '⌘' ? '⌥⌘' : 'Ctrl+Alt+';
