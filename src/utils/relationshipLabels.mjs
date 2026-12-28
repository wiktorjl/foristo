// Labels keep a readable screen size as the map zooms. Try positions along the
// actual routed path, then nearby lanes, avoiding cards, controls and labels.
export function wrapRelationshipLabel(text, measure, maxWidth = 180) {
  const lines = [];
  let rest = text.trim();
  while (rest) {
    const characters = Array.from(rest);
    let end = 1;
    while (end < characters.length && measure(characters.slice(0, end + 1).join('')) <= maxWidth) end++;
    if (end < characters.length) {
      const space = characters.slice(0, end + 1).lastIndexOf(' ');
      if (space > 0) end = space;
    }
    lines.push(characters.slice(0, end).join(''));
    rest = characters.slice(end).join('').trimStart();
  }
  return lines;
}

export function placeRelationshipLabel(samples, width, height, obstacles, zoom) {
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  for (const offset of [0, -40, 40, -80, 80]) {
    for (const point of samples) {
      const x = point.x + point.nx * offset / zoom;
      const y = point.y + point.ny * offset / zoom;
      const box = { left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
      if (!obstacles.some((obstacle) => overlaps(box, obstacle))) return { x, y, anchor: point, box };
    }
  }
  return null;
}
