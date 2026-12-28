// Version identifies saved content and can move backward on Undo. Revision
// orders server replies even when they revisit an older version.
export const mapRevision = (map) => map?.revision ?? map?.version ?? 0;
