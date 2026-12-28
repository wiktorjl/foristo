// The radial layout: the root in the middle, each level of the tree on a ring
// around it, and every branch inside its own sector of the circle.
//
// A ring is only as large as the cards on it need, and a crowded ring staggers
// its cards over a few rows instead of growing until they all fit side by side.

// Rings are ellipses, wider than high, because cards and screens are too.
const VERTICAL_SCALE = 0.72;
const START_ANGLE = -Math.PI * 0.85;
const CARD_GAP = 22;
const LEVEL_GAP = 84;
const MAX_ROWS = 8;
const ROW_COST = 0.2;
// How far a card moves outward at a time to get clear of the others.
const PUSH = 16;

// How many average cards fit side by side per radian at radius 1. Cards are wide
// and low, so a ring holds more of them at its sides than at its top and bottom.
// Sectors are measured in this unit, which evens out the gaps between cards.
function cardMeter(width, height) {
  const turn = Math.atan2(width, height);
  const quarter = Math.sin(turn) / height + Math.cos(turn) / width;
  const within = (angle) => angle <= turn ? Math.sin(angle) / height
    : Math.sin(turn) / height + (Math.cos(turn) - Math.cos(angle)) / width;
  const angleWithin = (cards) => cards <= Math.sin(turn) / height ? Math.asin(Math.min(1, cards * height))
    : Math.acos(Math.max(-1, Math.min(1, Math.cos(turn) - (cards - Math.sin(turn) / height) * width)));
  const HALF = Math.PI / 2;
  // Every other quarter runs from the top or bottom to a side: mirror it.
  return {
    circle: quarter * 4,
    cards(angle) {
      const index = Math.floor(angle / HALF);
      const rest = angle - index * HALF;
      return index * quarter + (index % 2 ? quarter - within(HALF - rest) : within(rest));
    },
    angle(cards) {
      const index = Math.floor(cards / quarter);
      const rest = cards - index * quarter;
      return index * HALF + (index % 2 ? HALF - angleWithin(quarter - rest) : angleWithin(rest));
    }
  };
}

// The cards placed so far, bucketed by position, to find the ones a new card
// would touch. Cards are { x, y, width, height } around their center.
const CELL = 400;
function placedCards() {
  const cells = new Map();
  const visit = (card, fn) => {
    for (let x = Math.floor((card.x - card.width / 2) / CELL); x * CELL < card.x + card.width / 2; x++) {
      for (let y = Math.floor((card.y - card.height / 2) / CELL); y * CELL < card.y + card.height / 2; y++) {
        const key = `${x},${y}`;
        if (fn(cells.get(key), key)) return true;
      }
    }
    return false;
  };
  const touches = (a, b) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;
  return {
    add: (card) => visit(card, (cell, key) => { if (cell) cell.push(card); else cells.set(key, [card]); }),
    hits: (card) => visit(card, (cell) => cell?.some((other) => touches(card, other)))
  };
}

// childrenMap: id -> ordered child ids. dimensions: id -> { width, height }.
// Returns id -> { x, y } with the root at the origin and no two cards touching.
export function radialPositions(rootId, childrenMap, dimensions) {
  const positions = new Map([[rootId, { x: 0, y: 0 }]]);
  // Room each card takes, with y stretched so that rings are circles.
  const card = (id, depth, parent, index) => {
    const { width, height } = dimensions.get(id);
    const w = width + CARD_GAP, h = (height + CARD_GAP) / VERTICAL_SCALE;
    // Every field up front, so that all cards share one shape and stay fast to read.
    return { id, depth, parent, index, width: w, height: h, diagonal: Math.hypot(w, h), children: [], size: 1, row: 0,
      need: 0, gap: 0, sector: 0, within: 0, start: 0, span: 0, angle: 0, distance: 0, x: 0, y: 0 };
  };
  const root = card(rootId, 0, null, 0);
  const rings = [[root]];
  for (let ring = rings[0]; ring.length; ring = rings.at(-1)) {
    for (const item of ring) item.children = (childrenMap.get(item.id) || []).map((id, index) => card(id, item.depth + 1, item, index));
    rings.push(ring.flatMap((item) => item.children));
  }
  rings.pop();
  const levels = rings.slice(1).map((cards) => ({ cards, rows: 1, radius: 0, diagonal: cards.reduce((sum, item) => sum + item.diagonal, 0) / cards.length }));
  if (!levels.length) return positions;

  const others = levels.flatMap((level) => level.cards);
  const mean = (key) => others.reduce((sum, item) => sum + item[key], 0) / others.length;
  const width = mean('width'), height = mean('height');
  const meter = cardMeter(width, height);
  for (const item of others) item.size = Math.max(item.width / width, item.height / height);

  // Stagger every ring over its rows, and note the share of a ring, in cards,
  // each card needs. Row neighbours are `rows` cards away; a larger card also has
  // to clear those. Siblings are staggered from their parent's row, so a new idea
  // sends only its own later siblings to another row; `gap` keeps a family clear
  // of the previous one where their rows would clash.
  const stagger = () => {
    for (const { cards, rows } of levels) {
      for (const item of cards) {
        item.row = (item.parent.row + item.index) % rows;
        item.need = Math.max(item.size / rows, item.size - (rows - 1) / rows);
      }
      cards.forEach((item, index) => {
        const previous = cards.at(index - 1);
        item.gap = item.index || cards.length === 1 ? 0 : ((item.row - previous.row - 1 + rows) % rows) / rows;
      });
    }
  };
  // Radii with `extra` room shared between the rings. Rings with few cards take
  // most of it: a few long lines near the middle read better than hundreds of
  // them further out, and it keeps every family close to its parent.
  const fullest = levels.reduce((most, level, index) => level.cards.length > levels[most].cards.length ? index : most, 0);
  const shares = levels.map((level, index) => index > fullest ? 0 : 1 / Math.sqrt(level.cards.length));
  const allShares = shares.reduce((sum, share) => sum + share, 0);
  const step = Math.hypot(width, height);
  const setRadii = (extra) => {
    let edge = root.diagonal / 2;
    levels.forEach((level, index) => {
      level.radius = edge + LEVEL_GAP + level.diagonal / 2 + extra * shares[index] / allShares;
      edge = level.radius + (level.rows - 1) * step + level.diagonal / 2;
    });
    return edge;
  };
  // The share of the circle all sectors need. A sector holds the wider of a card
  // and its children's sectors.
  const crowding = () => {
    for (let i = levels.length - 1; i >= 0; i--) {
      const { cards, radius } = levels[i];
      for (const item of cards) {
        item.sector = Math.max(item.need / radius, item.within);
        if (item.index === 0) item.parent.within = 0;
        item.parent.within += item.sector + item.gap / radius;
      }
    }
    return root.within / meter.circle;
  };
  // The least extra room, to within `accuracy`, that lets all sectors fit side by side.
  const fit = (accuracy) => {
    stagger();
    setRadii(0);
    let low = 0, high = 0;
    if (crowding() > 1) for (high = step; setRadii(high), crowding() > 1; high *= 2) low = high;
    while (high - low > accuracy) {
      const middle = (low + high) / 2;
      setRadii(middle);
      if (crowding() > 1) low = middle; else high = middle;
    }
    return setRadii(high);
  };
  // Try other numbers of rows on the crowded rings, the most crowded first, and
  // keep those that make the whole map smaller. A row costs a little by itself,
  // because the lines to it pass the rows before it.
  const size = () => fit(20) + step * ROW_COST * levels.reduce((sum, level) => sum + level.rows, 0);
  let best = size();
  for (let improved = true; improved;) {
    improved = false;
    fit(20);
    const crowded = levels.map((level) => ({ level, load: level.cards.reduce((sum, item) =>
      sum + (item.within > item.need / level.radius ? 0 : item.need / level.radius), 0) / meter.circle }))
      .filter(({ load }) => load > 0.1).sort((a, b) => b.load - a.load);
    for (const { level } of crowded) {
      const before = level.rows;
      let rows = before;
      for (level.rows = 1; level.rows <= Math.min(MAX_ROWS, level.cards.length); level.rows++) {
        const next = size();
        if (next < best - 20) { best = next; rows = level.rows; }
      }
      level.rows = rows;
      improved ||= rows !== before;
    }
  }
  fit(1);
  crowding();

  // Share out the circle, and every sector among the children in it. A lone
  // branch does not fan out so far that its lines cross back over the middle.
  root.start = meter.cards(START_ANGLE);
  root.span = meter.circle;
  for (const { cards } of [{ cards: [root] }, ...levels]) for (const item of cards) {
    if (!item.children.length) continue;
    const below = levels[item.depth];
    const parentRadius = item.depth ? levels[item.depth - 1].radius : 0;
    let start = item.start, span = item.span;
    if (item.depth) {
      const reach = Math.acos(parentRadius / below.radius);
      const from = Math.max(start, meter.cards(item.angle - reach)), to = Math.min(start + span, meter.cards(item.angle + reach));
      if (to - from >= item.within) { start = from; span = to - from; }
    }
    let cursor = start;
    for (const child of item.children) {
      const scale = span / item.within;
      cursor += child.gap / below.radius * scale;
      child.start = cursor;
      child.span = child.sector * scale;
      child.angle = meter.angle(child.start + child.span / 2);
      cursor += child.span;
    }
  }

  // Place the rings from the inside out. They are sized for average cards, so a
  // card that needs more room than its ring has moves outward on its own.
  const placed = placedCards();
  placed.add(root);
  for (const { cards, radius } of levels) for (const item of cards.slice().sort((a, b) => a.row - b.row)) {
    item.distance = Math.max(radius + item.row * step,
      item.parent.distance + (item.parent.diagonal + item.diagonal) / 2 + LEVEL_GAP / 2);
    const place = () => {
      item.x = Math.cos(item.angle) * item.distance;
      item.y = Math.sin(item.angle) * item.distance;
      return item;
    };
    while (placed.hits(place())) item.distance += PUSH;
    placed.add(item);
    positions.set(item.id, { x: Math.round(item.x), y: Math.round(item.y * VERTICAL_SCALE) });
  }
  return positions;
}
