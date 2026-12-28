import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal,
  AlignStartVertical, AlignVerticalSpaceAround, LayoutGrid } from 'lucide-react';

// The choices of the Align menu, by the names arrangeIdeas.mjs uses. needs is
// how many ideas each takes.
export const ALIGN_ACTIONS = [
  [
    { id: 'left', label: 'Align left edges', icon: AlignStartVertical, needs: 2 },
    { id: 'center', label: 'Align centers', icon: AlignCenterVertical, needs: 2 },
    { id: 'right', label: 'Align right edges', icon: AlignEndVertical, needs: 2 }
  ],
  [
    { id: 'top', label: 'Align top edges', icon: AlignStartHorizontal, needs: 2 },
    { id: 'middle', label: 'Align middles', icon: AlignCenterHorizontal, needs: 2 },
    { id: 'bottom', label: 'Align bottom edges', icon: AlignEndHorizontal, needs: 2 }
  ],
  [
    { id: 'horizontal', label: 'Space out horizontally', icon: AlignHorizontalSpaceAround, needs: 3 },
    { id: 'vertical', label: 'Space out vertically', icon: AlignVerticalSpaceAround, needs: 3 }
  ],
  [{ id: 'tidy', label: 'Tidy branches', icon: LayoutGrid }]
];
