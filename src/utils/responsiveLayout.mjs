// Shared by React and the Vite CSS media-query expansion.
export const MOBILE_LAYOUT_WIDTH = 900;
// Touch screens keep it a little wider: an open foldable is about 950 px across.
const TOUCH_LAYOUT_WIDTH = 1000;
export const MOBILE_LAYOUT_QUERY = `(max-width: ${MOBILE_LAYOUT_WIDTH}px), (max-height: 500px) and (pointer: coarse), (max-width: ${TOUCH_LAYOUT_WIDTH}px) and (pointer: coarse)`;
export const DESKTOP_LAYOUT_QUERY = `(width > ${MOBILE_LAYOUT_WIDTH}px) and ((not (pointer: coarse)) or ((height > 500px) and (width > ${TOUCH_LAYOUT_WIDTH}px)))`;

export function isMobileLayout(view = globalThis.window) {
  return Boolean(view?.matchMedia(MOBILE_LAYOUT_QUERY).matches);
}
