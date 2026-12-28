// Index each obstacle's clearance box, rather than just its center, so large
// cards and negative coordinates follow the same rules as a full obstacle scan.
// The returned query keeps its cells between routing passes: `update` moves only
// the obstacles whose position or size changed, as a drag frame needs.
export function createObstacleIndex(nodeMap, dimMap, cellSize = 256) {
  const cells = new Map();
  const oversized = new Map();
  const records = new Map();
  let currentNodes = nodeMap;

  const place = (record) => {
    const { node, dim } = record;
    const radius = Math.max(dim.width, dim.height) * 0.52 + 18;
    const minX = Math.floor((node.x - radius) / cellSize);
    const maxX = Math.floor((node.x + radius) / cellSize);
    const minY = Math.floor((node.y - radius) / cellSize);
    const maxY = Math.floor((node.y + radius) / cellSize);
    if (![minX, maxX, minY, maxY].every(Number.isSafeInteger)
      || (maxX - minX + 1) * (maxY - minY + 1) > 256) {
      record.keys = null;
      oversized.set(record.order, record);
      return;
    }
    record.keys = [];
    for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
      const key = `${x},${y}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(record);
      record.keys.push(key);
    }
  };

  const remove = (record) => {
    if (!record.keys) { oversized.delete(record.order); return; }
    for (const key of record.keys) {
      const list = cells.get(key);
      list.splice(list.indexOf(record), 1);
      // Empty cells are dropped so the cell count matches a fresh index.
      if (!list.length) cells.delete(key);
    }
  };

  let order = 0;
  for (const [id, node] of nodeMap) {
    const record = { id, node, dim: dimMap.get(id), order: order++, keys: null };
    records.set(id, record);
    place(record);
  }

  const query = (start, end) => {
    let x = Math.floor(start.x / cellSize);
    let y = Math.floor(start.y / cellSize);
    const endX = Math.floor(end.x / cellSize);
    const endY = Math.floor(end.y / cellSize);
    // Sparse, very long connections must not enumerate empty world space.
    if (![x, y, endX, endY].every(Number.isSafeInteger)
      || Math.abs(endX - x) + Math.abs(endY - y) + 1 > Math.max(64, cells.size * 2)) return currentNodes.entries();
    const found = new Map(oversized);
    const visit = (cellX, cellY) => {
      for (const record of cells.get(`${cellX},${cellY}`) || []) found.set(record.order, record);
    };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const deltaX = dx ? cellSize / Math.abs(dx) : Infinity;
    const deltaY = dy ? cellSize / Math.abs(dy) : Infinity;
    let nextX = dx ? ((x + (stepX > 0 ? 1 : 0)) * cellSize - start.x) / dx : Infinity;
    let nextY = dy ? ((y + (stepY > 0 ? 1 : 0)) * cellSize - start.y) / dy : Infinity;
    visit(x, y);
    // Clearance boxes already cover all cells an obstacle can affect. Walk the
    // segment through those cells instead of scanning its entire bounding box.
    while (x !== endX || y !== endY) {
      const crossingX = x === endX ? Infinity : nextX;
      const crossingY = y === endY ? Infinity : nextY;
      if (crossingX < crossingY) {
        x += stepX;
        nextX += deltaX;
      } else if (crossingY < crossingX) {
        y += stepY;
        nextY += deltaY;
      } else {
        // Include both side cells at a corner to keep boundary hits conservative.
        visit(x + stepX, y);
        visit(x, y + stepY);
        x += stepX;
        y += stepY;
        nextX += deltaX;
        nextY += deltaY;
      }
      visit(x, y);
    }
    // Preserve summation order and therefore the exact full-scan route.
    return [...found.values()].sort((a, b) => a.order - b.order).map(({ id, node }) => [id, node]);
  };

  // Brings the index up to date with the next pass. Returns false when the set
  // or order of nodes changed; the caller then builds a fresh index.
  query.update = (nextNodes, nextDims) => {
    if (nextNodes.size !== records.size) return false;
    let index = 0;
    const moved = [];
    for (const [id, node] of nextNodes) {
      const record = records.get(id);
      if (!record || record.order !== index++) return false;
      const dim = nextDims.get(id);
      if (record.node.x !== node.x || record.node.y !== node.y
        || record.dim.width !== dim.width || record.dim.height !== dim.height) moved.push([record, node, dim]);
      else record.node = node;
    }
    for (const [record, node, dim] of moved) {
      remove(record);
      record.node = node;
      record.dim = dim;
      place(record);
    }
    currentNodes = nextNodes;
    return true;
  };

  return query;
}
