import { useLayoutEffect, useRef, useState } from 'react';
import useKeyboardScope from '../utils/useKeyboardScope';
import './IdeaMenu.css';

const MARGIN = 8;

// A menu of actions at a point on the screen: the right-click menu of ideas and
// the map. sections is a list of lists of { id, label, icon, shortcut, danger,
// disabled, onSelect }. Closing returns focus to the map unless an action moved it.
export default function IdeaMenu({ x, y, label, sections, onClose }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useKeyboardScope(true, ref);

  useLayoutEffect(() => {
    const { width, height } = ref.current.getBoundingClientRect();
    setPosition({ left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN)) });
    ref.current.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const dismiss = (event) => { if (!ref.current?.contains(event.target)) closeRef.current({ focus: false }); };
    const leave = () => closeRef.current({ focus: false });
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('wheel', dismiss, { capture: true, passive: true });
    window.addEventListener('resize', leave);
    window.addEventListener('blur', leave);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('wheel', dismiss, { capture: true });
      window.removeEventListener('resize', leave);
      window.removeEventListener('blur', leave);
    };
  }, []);

  const onKeyDown = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose({ focus: true }); return; }
    const items = [...ref.current.querySelectorAll('button:not(:disabled)')];
    const current = items.indexOf(document.activeElement);
    const target = { ArrowDown: items[(current + 1) % items.length], ArrowUp: items.at(current - 1), Home: items[0], End: items.at(-1) }[event.key];
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  return <div ref={ref} className="idea-menu" role="menu" aria-label={label} style={position} tabIndex={-1}
    data-shortcut-scope="popover" onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
    {sections.filter((items) => items.length).map((items) => <div role="group" key={items[0].id}>
      {items.map(({ id, label: name, icon: Icon, shortcut, danger, disabled, onSelect }) => <button key={id} type="button" role="menuitem"
        tabIndex={-1} className={`idea-menu-item${danger ? ' danger' : ''}`} disabled={disabled}
        onClick={() => { onClose({ focus: true }); onSelect(); }}>
        {Icon && <Icon size={15} aria-hidden="true" />}<span>{name}</span>{shortcut && <kbd>{shortcut}</kbd>}
      </button>)}
    </div>)}
  </div>;
}
