// The structured layouts: logic chart, organization chart, vertical tree,
// fishbone and timeline. Cards never touch. In the first three every branch has a
// rectangle of its own, so that a boundary drawn around it holds nothing else;
// fishbones and timelines interlock their main branches to stay compact.
//
// Trees can be thousands of levels deep, so nothing here is recursive.

export const TREE_LAYOUTS = Object.freeze(['logic', 'organization', 'vertical', 'fishbone', 'timeline']);

export const LAYOUT_SPACING = Object.freeze({
  // Between a card and its children, where their connections run.
  level: 84,
  // Between neighboring cards, and between neighbors of which one has children.
  sibling: 22,
  branch: 40,
  // From the middle of a card to the left edge of the children listed below it.
  indent: 28,
  // Between the ideas on a timeline.
  axis: 52,
  // Between a fishbone's spine, ribs, and the cards along them.
  rib: 28,
  // Between separate trees.
  tree: 90
});

// How far a fishbone's rib moves sideways for each unit it moves away from the spine.
export const RIB_SLOPE = 0.5;

/**
 * Positions for a forest. rootIds are its trees, the main one first; its root is
 * placed at the origin and the other trees follow in rows below it. children maps
 * an id to its ordered child ids and size maps an id to { width, height }. room
 * maps an id to extra space before its branch, and `list:${id}` to extra space
 * between a main idea of a timeline or fishbone and the ideas below it.
 * Returns id -> { x, y }, the centers of the cards.
 */
export function treePositions(mode, { rootIds, children, size, spacing, room = new Map() }) {
  const context = { children, size, extra: (key) => room.get(key) || 0, gaps: { ...LAYOUT_SPACING, ...spacing } };
  const arrange = { logic, organization, vertical, fishbone, timeline }[mode];
  const trees = rootIds.map((rootId) => {
    const cards = arrange(rootId, context);
    return { cards, bounds: cardBounds(cards) };
  });
  const [main, ...others] = trees;
  const positions = new Map();
  const add = (cards, dx, dy) => {
    for (const card of cards) positions.set(card.id, { x: Math.round(card.left + card.width / 2 + dx), y: Math.round(card.top + card.height / 2 + dy) });
  };
  const root = main.cards[0];
  const dx = -root.left - root.width / 2, dy = -root.top - root.height / 2;
  add(main.cards, dx, dy);

  const area = others.reduce((sum, { bounds }) => sum + (bounds.width + context.gaps.tree) * (bounds.height + context.gaps.tree), 0);
  const rowWidth = Math.max(main.bounds.width, Math.sqrt(area) * 1.4);
  let left = 0, top = main.bounds.top + dy + main.bounds.height + context.gaps.tree, rowHeight = 0;
  for (const { cards, bounds } of others) {
    if (left && left + bounds.width > rowWidth) { left = 0; top += rowHeight + context.gaps.tree; rowHeight = 0; }
    add(cards, main.bounds.left + dx + left - bounds.left, top - bounds.top);
    left += bounds.width + context.gaps.tree;
    rowHeight = Math.max(rowHeight, bounds.height);
  }
  return positions;
}

function cardBounds(cards) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const card of cards) {
    left = Math.min(left, card.left); right = Math.max(right, card.left + card.width);
    top = Math.min(top, card.top); bottom = Math.max(bottom, card.top + card.height);
  }
  return { left, top, width: right - left, height: bottom - top };
}

// Parents before their children, siblings in order.
function breadthFirst(rootIds, children) {
  const ids = [...rootIds];
  for (let i = 0; i < ids.length; i++) for (const child of children.get(ids[i]) || []) ids.push(child);
  return ids;
}

// The band every branch takes across the direction a tree grows in: `span` is
// its breadth, `center` the middle of the branch's own card within the band, and
// `at` where the band starts within the parent's. A card is centered on its
// children, and the bands of siblings lie side by side in order.
function branchBands(ids, { children, size, gaps, extra }, breadth) {
  const bands = new Map();
  for (let i = ids.length - 1; i >= 0; i--) {
    const own = size.get(ids[i])[breadth];
    const kids = children.get(ids[i]) || [];
    let end = 0;
    kids.forEach((kid, index) => {
      if (index) end += branchGap(kids[index - 1], kid, children, gaps) + extra(kid);
      bands.get(kid).at = end;
      end += bands.get(kid).span;
    });
    const first = bands.get(kids[0]), last = bands.get(kids.at(-1));
    let center = first ? (first.at + first.center + last.at + last.center) / 2 : own / 2;
    // A card broader than its children sticks out of their bands.
    const outside = Math.max(0, own / 2 - center);
    if (outside) for (const kid of kids) bands.get(kid).at += outside;
    center += outside;
    bands.set(ids[i], { span: Math.max(end + outside, center + own / 2), center, at: 0 });
  }
  return bands;
}

const branchGap = (first, second, children, gaps) => children.get(first)?.length || children.get(second)?.length ? gaps.branch : gaps.sibling;

// Logic chart: every branch grows to the right, siblings stacked in order.
function logic(rootId, context) {
  return logicBranch(rootId, branchBands(breadthFirst([rootId], context.children), context, 'height'), context);
}

// The cards of one branch, its band starting at top 0 and its first card at left 0.
function logicBranch(rootId, bands, { children, size, gaps }) {
  const cards = [{ id: rootId, left: 0, band: 0 }];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    Object.assign(card, size.get(card.id));
    card.top = card.band + bands.get(card.id).center - card.height / 2;
    for (const kid of children.get(card.id) || []) cards.push({ id: kid, left: card.left + card.width + gaps.level, band: card.band + bands.get(kid).at });
  }
  return cards;
}

// Organization chart: every level is a row, children side by side below their parent.
function organization(rootId, context) {
  const { children, size, gaps } = context;
  const bands = branchBands(breadthFirst([rootId], children), context, 'width');
  const cards = [{ id: rootId, band: 0, level: 0 }];
  const levels = [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    Object.assign(card, size.get(card.id));
    card.left = card.band + bands.get(card.id).center - card.width / 2;
    levels[card.level] = Math.max(levels[card.level] || 0, card.height);
    for (const kid of children.get(card.id) || []) cards.push({ id: kid, band: card.band + bands.get(kid).at, level: card.level + 1 });
  }
  const tops = [0];
  for (const height of levels) tops.push(tops.at(-1) + height + gaps.level);
  for (const card of cards) card.top = tops[card.level];
  return cards;
}

// Vertical tree: an outline. Every idea has a row of its own, below its parent
// and indented from the middle of it.
function vertical(rootId, context) {
  const { size, gaps, children } = context;
  const root = { id: rootId, left: 0, top: 0, ...size.get(rootId) };
  return [root, ...outline(children.get(rootId) || [], context).map((card) =>
    ({ ...card, left: card.left + root.width / 2, top: card.top + root.height + gaps.sibling }))];
}

// The rows of some sibling branches below a card whose middle is at left 0.
function outline(ids, { children, size, gaps, extra }) {
  const cards = [];
  const pending = ids.map((id) => ({ id, left: gaps.indent })).reverse();
  let bottom = 0, previous = null;
  while (pending.length) {
    const card = pending.pop();
    Object.assign(card, size.get(card.id));
    const kids = children.get(card.id) || [];
    // A little more room before and after an idea with children sets branches apart.
    if (previous) bottom += card.left > previous.left ? gaps.sibling : card.left < previous.left || kids.length ? gaps.branch : gaps.sibling;
    bottom += extra(card.id);
    card.top = bottom;
    bottom += card.height;
    cards.push(card);
    previous = card;
    for (let i = kids.length - 1; i >= 0; i--) pending.push({ id: kids[i], left: card.left + card.width / 2 + gaps.indent });
  }
  return cards;
}

// Timeline: the main ideas in order along a horizontal axis that starts at the
// root, with their branches as outlines alternately above and below them.
function timeline(rootId, context) {
  const { children, size, gaps, extra } = context;
  const root = { id: rootId, left: 0, ...size.get(rootId) };
  root.top = -root.height / 2;
  let end = root.width;
  const taken = [0, 0];
  const stages = (children.get(rootId) || []).map((id, index) => {
    const stage = { id, ...size.get(id) };
    const side = index % 2;
    const list = outline(children.get(id) || [], context);
    stage.left = Math.max(end + gaps.axis, list.length ? taken[side] + gaps.branch - stage.width / 2 : 0) + extra(id);
    stage.top = -stage.height / 2;
    end = stage.left + stage.width;
    const bounds = cardBounds(list);
    if (list.length) taken[side] = stage.left + stage.width / 2 + bounds.left + bounds.width;
    return { stage, side, list, bounds };
  });
  const cards = [root];
  stages.forEach(({ stage, side, list, bounds }, index) => {
    cards.push(stage);
    if (!list.length) return;
    // The outline also keeps clear of the later stages it reaches over.
    const middle = stage.left + stage.width / 2, right = middle + bounds.left + bounds.width;
    let clear = stage.height / 2;
    for (let i = index + 1; i < stages.length && stages[i].stage.left < right + gaps.sibling; i++) clear = Math.max(clear, stages[i].stage.height / 2);
    clear += gaps.rib + extra(`list:${stage.id}`);
    const top = (side ? clear : -clear - bounds.height) - bounds.top;
    for (const card of list) cards.push({ ...card, left: card.left + middle, top: card.top + top });
  });
  return cards;
}

// Fishbone: the root is the head and its spine runs to the right. The main ideas
// sit at the ends of slanted ribs, alternately above and below, all as far from
// the spine as the fullest rib needs. Their children lie along the rib from top
// to bottom, each with its own branch as a logic chart.
function fishbone(rootId, context) {
  const { children, size, gaps, extra } = context;
  const root = { id: rootId, left: 0, ...size.get(rootId) };
  root.top = -root.height / 2;
  const mainIds = children.get(rootId) || [];
  const bands = branchBands(breadthFirst(mainIds, children), context, 'height');
  const ribs = mainIds.map((id) => {
    const kids = children.get(id) || [];
    let length = 0;
    const tops = kids.map((kid, index) => {
      if (index) length += branchGap(kids[index - 1], kid, children, gaps) + extra(kid);
      const top = length;
      length += bands.get(kid).span;
      return top;
    });
    return { id, kids, tops, length, from: gaps.sibling + extra(`list:${id}`), ...size.get(id) };
  });
  const reach = ribs.reduce((most, rib) => Math.max(most, gaps.rib + (rib.kids.length ? rib.length + rib.from : 0) + rib.height / 2), 0);
  const cards = [root];
  // Ribs are parallel, so one is clear of the next when everything on it stays
  // on its own side of a line with their slope: `taken` is the furthest such
  // line reached above and below, measured where it meets the spine.
  const taken = [0, 0];
  let previous = null;
  ribs.forEach((rib, index) => {
    const below = index % 2;
    // Positions relative to the point where the rib meets the spine.
    const end = reach - rib.height / 2;
    const main = { id: rib.id, width: rib.width, height: rib.height, left: RIB_SLOPE * end - rib.width / 2, top: below ? end : -reach - rib.height / 2 };
    const own = [main];
    rib.kids.forEach((kid, order) => {
      const branch = logicBranch(kid, bands, context);
      const top = (below ? end - rib.from - rib.length : -end + rib.from) + rib.tops[order];
      const farEdge = (card) => below ? top + card.top + card.height : -(top + card.top);
      const middle = Math.abs(top + branch[0].top + branch[0].height / 2);
      let left = RIB_SLOPE * middle + gaps.rib;
      for (const card of branch) left = Math.max(left, RIB_SLOPE * farEdge(card) + gaps.rib / 2 - card.left);
      for (const card of branch) own.push({ ...card, left: card.left + left, top: card.top + top });
    });
    let before = Infinity, after = -Infinity, leftmost = 0;
    for (const card of own) {
      const near = below ? card.top : -(card.top + card.height);
      before = Math.min(before, card.left - RIB_SLOPE * (near + card.height));
      after = Math.max(after, card.left + card.width - RIB_SLOPE * near);
      leftmost = Math.min(leftmost, card.left);
    }
    let joint = Math.max(root.width + gaps.branch - leftmost, index > 1 ? taken[below] + gaps.branch - before : 0);
    // In order along the spine, also where a wide card comes after a narrow one.
    if (previous) joint = Math.max(joint, previous.joint + gaps.branch, previous.left + gaps.branch - main.left, previous.middle + gaps.branch - main.left - main.width / 2);
    joint += extra(rib.id);
    taken[below] = joint + after;
    previous = { joint, left: joint + main.left, middle: joint + main.left + main.width / 2 };
    for (const card of own) cards.push({ ...card, left: card.left + joint });
  });
  return cards;
}
