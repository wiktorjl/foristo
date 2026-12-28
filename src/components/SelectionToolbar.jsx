import { AlignStartVertical, FolderInput, MoreHorizontal, Palette, Star, Trash2, X } from 'lucide-react';
import './SelectionToolbar.css';

// What can be done with several selected ideas, above the map controls. While
// taps select (selectMode) it stays, so that there is always a way out.
export default function SelectionToolbar({ count, selectMode, onFormat, onStar, onMove, onAlign, onDelete, onMore, onClear }) {
  const several = count > 1;
  if (!several && !selectMode) return null;
  // Menus open at the button that asks for them.
  const openAt = (open) => (event) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    open(left, top);
  };
  const actions = [
    { name: 'Format', label: 'Format selected ideas', icon: Palette, onClick: onFormat },
    { name: 'Star', label: 'Star or remove star', icon: Star, onClick: onStar },
    { name: 'Move to…', label: 'Move to…', icon: FolderInput, onClick: onMove },
    { name: 'Align', label: 'Align and distribute', icon: AlignStartVertical, onClick: openAt(onAlign), menu: true },
    { name: 'Delete', label: 'Delete selected ideas', icon: Trash2, onClick: onDelete, danger: true },
    { name: 'More', label: 'More actions', icon: MoreHorizontal, onClick: openAt(onMore), menu: true }
  ];
  return <div className="selection-toolbar" role="group" aria-label="Selected ideas">
    <span className="selection-toolbar-count">{several ? <>{count}<span className="selection-toolbar-word"> selected</span></>
      : count ? '1 selected. Tap more ideas.' : 'Tap ideas to select them.'}</span>
    {actions.filter(({ name }) => several || (count && name === 'More')).map(({ name, label, icon: Icon, onClick, danger, menu }) => <button key={name} type="button" className={danger ? 'danger' : undefined}
      aria-label={label} title={label} aria-haspopup={menu ? 'menu' : undefined} onClick={onClick}>
      <Icon size={15} aria-hidden="true" /><span>{name}</span></button>)}
    <button type="button" className="selection-toolbar-clear" onClick={onClear} title={selectMode ? 'Stop selecting' : 'Clear selection (Esc)'}
      aria-label={selectMode ? 'Done selecting' : 'Clear selection'}>
      {selectMode ? 'Done' : <X size={15} aria-hidden="true" />}</button>
  </div>;
}
