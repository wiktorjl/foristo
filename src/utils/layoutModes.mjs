// The layouts offered in the Layout controls and the finder: `applied` is the
// message after arranging, `icon` an outline drawn in a 24 by 24 box.
export const LAYOUT_MODES = Object.freeze([
  { id: 'bilateral', label: 'Balanced tree', applied: 'Applied Balanced Mind Map Layout',
    icon: 'M9 9h6v6H9z M9 12H6 M15 12h3 M6 5v14 M18 5v14 M6 5H3 M6 19H3 M18 5h3 M18 19h3' },
  { id: 'radial', label: 'Radial', applied: 'Applied Radial Cluster Layout',
    icon: 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0z M12 9V3 M12 15v6 M9.4 10.5 4.2 7.5 M14.6 10.5l5.2-3 M9.4 13.5l-5.2 3 M14.6 13.5l5.2 3' },
  { id: 'logic', label: 'Logic chart', applied: 'Applied Logic Chart Layout',
    icon: 'M2 9h6v6H2z M8 12h12 M12 5v14 M12 5h8 M12 19h8' },
  { id: 'organization', label: 'Organization chart', applied: 'Applied Organization Chart Layout',
    icon: 'M9 3h6v5H9z M12 8v8 M4 16v-4h16v4 M2 16h4v5H2z M10 16h4v5h-4z M18 16h4v5h-4z' },
  { id: 'vertical', label: 'Vertical tree', applied: 'Applied Vertical Tree Layout',
    icon: 'M3 3h8v4H3z M7 7v13 M7 11.5h4 M11 11.5h9 M7 16h4 M11 16h9 M7 20h13' },
  { id: 'fishbone', label: 'Fishbone', applied: 'Applied Fishbone Layout',
    icon: 'M2 9h5v6H2z M7 12h14 M9 12l4-8 M12 12l4 8 M16 12l4-8 M11.5 7H16' },
  { id: 'timeline', label: 'Timeline', applied: 'Applied Timeline Layout',
    icon: 'M2 12h20 M5 10v4 M12 10v4 M19 10v4 M5 10V4h5 M12 14v6h5 M19 10V4h3' }
]);
