import { useEffect } from 'react';

// Smaller changes are the browser's own toolbars, which the layout follows itself.
const MIN_KEYBOARD_HEIGHT = 120;

// iOS lays its keyboard over the page and slides the page up under it. The app
// then fits the part still visible (--visible-height and --visible-top in the
// app shell), so the header, the text being written and the controls below it
// all stay on screen. Android resizes the page instead, which needs no help.
export default function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    const update = () => {
      // Zooming the page also shrinks the visible part, but covers nothing.
      const covered = viewport.scale < 1.01 && window.innerHeight - viewport.height > MIN_KEYBOARD_HEIGHT;
      if (covered) {
        style.setProperty('--visible-height', `${viewport.height}px`);
        style.setProperty('--visible-top', `${viewport.offsetTop}px`);
      } else {
        style.removeProperty('--visible-height');
        style.removeProperty('--visible-top');
      }
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      style.removeProperty('--visible-height');
      style.removeProperty('--visible-top');
    };
  }, []);
}
