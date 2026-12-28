/**
 * For ideas in outline order with their depth: each one's parent, its place
 * among its siblings, how many there are, and how many ideas are below it.
 */
export function outlineTree(ideas) {
  const parent = [], position = [], setSize = [], size = ideas.map(() => 0), children = ideas.map(() => 0);
  const path = [];
  let roots = 0;
  ideas.forEach(({ depth }, index) => {
    path.length = depth;
    parent[index] = depth ? path[depth - 1] : -1;
    position[index] = depth ? ++children[parent[index]] : ++roots;
    path.push(index);
  });
  for (let index = ideas.length - 1; index >= 0; index--) {
    setSize[index] = parent[index] < 0 ? roots : children[parent[index]];
    if (parent[index] >= 0) size[parent[index]] += size[index] + 1;
  }
  return { parent, position, setSize, size };
}

/** The indexes of the ideas that no collapsed idea hides. */
export function visibleRows(ideas, { size }, collapsed) {
  const rows = [];
  for (let index = 0; index < ideas.length; index += collapsed.has(index) ? size[index] + 1 : 1) rows.push(index);
  return rows;
}
