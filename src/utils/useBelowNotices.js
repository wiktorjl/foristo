import { useLayoutEffect, useState } from 'react';

// How far from the top of the canvas a popover must start to stay clear of the
// save notices, including wrapped text on phones. `about` identifies what the
// popover shows; it and the save states tell when to measure again.
export default function useBelowNotices(containerRef, about, saveStatus, workspaceError) {
  const [top, setTop] = useState(18);
  useLayoutEffect(() => {
    const viewport = containerRef.current;
    const notices = [...document.querySelectorAll('.save-error-banner, .workspace-error-banner')];
    const update = () => {
      const viewportTop = viewport.getBoundingClientRect().top;
      setTop(Math.max(18, ...notices.map((notice) => notice.getBoundingClientRect().bottom - viewportTop + 10)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    for (const notice of notices) observer.observe(notice);
    return () => observer.disconnect();
  }, [about, saveStatus, workspaceError, containerRef]);
  return top;
}
