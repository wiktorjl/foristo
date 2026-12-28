import { Trash2 } from 'lucide-react';
import useBelowNotices from '../utils/useBelowNotices';

// Actions for the selected connection, below any save notices at the top of the canvas.
export default function EdgeActionsPopover({ edge, containerRef, saveStatus, workspaceError, onEditLabel, onDelete, onClose }) {
  const top = useBelowNotices(containerRef, edge.id, saveStatus, workspaceError);

  return <div className="edge-action-popover" style={{ top }} data-edge-action="true" role="group" aria-label="Connection actions"
    onMouseDown={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
    {edge.kind === 'cross_link' && <button type="button" className="btn-secondary-sm"
      onClick={() => onEditLabel(edge.id)}>Edit label</button>}
    <button type="button" className="edge-delete-pill" onClick={(event) => {
      event.stopPropagation(); onDelete(edge.id);
    }}><Trash2 size={12} /><span>{edge.kind === 'hierarchy' ? 'Disconnect branch' : 'Remove cross-link'}</span></button>
    <button type="button" className="btn-secondary-sm" aria-label="Close connection actions"
      onClick={onClose}>Close</button>
  </div>;
}
