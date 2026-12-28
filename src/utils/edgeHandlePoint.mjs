// de Casteljau for any degree; the router's own segments take the fast paths
// below, which perform the same arithmetic without building arrays.
function generalPoint(controls, t) {
  let curve = controls;
  while (curve.length > 1) curve = curve.slice(1).map((point, i) => ({
    x: curve[i].x * (1 - t) + point.x * t,
    y: curve[i].y * (1 - t) + point.y * t
  }));
  return curve[0];
}

// The router emits absolute M/L/Q/C commands. Sample curves here so handles and
// labels need neither SVG layout measurements nor a second render pass.
// lengths[i] is the length of the piece that ends at point i.
export function flattenPath(path) {
  const xs = [];
  const ys = [];
  let startX = 0;
  let startY = 0;
  for (const match of path.matchAll(/([MLQC])\s*([^MLQC]+)/g)) {
    const values = match[2].match(/-?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi).map(Number);
    if (match[1] === 'M') {
      startX = values[0];
      startY = values[1];
      xs.push(startX);
      ys.push(startY);
      continue;
    }
    const degree = values.length / 2;
    const steps = match[1] === 'L' ? 1 : 32;
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const u = 1 - t;
      // de Casteljau evaluates both the quadratic and cubic router segments.
      if (degree === 1) {
        xs.push(startX * u + values[0] * t);
        ys.push(startY * u + values[1] * t);
      } else if (degree === 2) {
        const ax = startX * u + values[0] * t, ay = startY * u + values[1] * t;
        const bx = values[0] * u + values[2] * t, by = values[1] * u + values[3] * t;
        xs.push(ax * u + bx * t);
        ys.push(ay * u + by * t);
      } else if (degree === 3) {
        const ax = startX * u + values[0] * t, ay = startY * u + values[1] * t;
        const bx = values[0] * u + values[2] * t, by = values[1] * u + values[3] * t;
        const cx = values[2] * u + values[4] * t, cy = values[3] * u + values[5] * t;
        const dx = ax * u + bx * t, dy = ay * u + by * t;
        const ex = bx * u + cx * t, ey = by * u + cy * t;
        xs.push(dx * u + ex * t);
        ys.push(dy * u + ey * t);
      } else {
        const controls = [{ x: startX, y: startY }];
        for (let i = 0; i < values.length; i += 2) controls.push({ x: values[i], y: values[i + 1] });
        const point = generalPoint(controls, t);
        xs.push(point.x);
        ys.push(point.y);
      }
    }
    startX = values.at(-2);
    startY = values.at(-1);
  }
  const lengths = new Array(xs.length);
  let length = 0;
  if (lengths.length) lengths[0] = 0;
  for (let i = 1; i < xs.length; i++) {
    lengths[i] = Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    length += lengths[i];
  }
  return { xs, ys, lengths, length };
}

export function edgeHandlePoint(path) {
  const { xs, ys, lengths, length } = flattenPath(path);
  if (!xs.length) return { x: 0, y: 0 };
  let remaining = length - Math.min(160, length / 2);
  for (let i = 1; i < xs.length; i++) {
    if (remaining <= lengths[i] && lengths[i]) {
      const t = remaining / lengths[i];
      return { x: xs[i - 1] * (1 - t) + xs[i] * t,
        y: ys[i - 1] * (1 - t) + ys[i] * t };
    }
    remaining -= lengths[i];
  }
  return { x: xs.at(-1), y: ys.at(-1) };
}

// Points at these fractions of a path's length, each with the normal there.
export function pathSamples(path, fractions) {
  const { xs, ys, lengths, length } = flattenPath(path);
  return fractions.map((fraction) => {
    let remaining = length * fraction;
    let i = 1;
    while (i < xs.length - 1 && remaining > lengths[i]) remaining -= lengths[i++];
    const t = lengths[i] ? Math.min(1, remaining / lengths[i]) : 0;
    const dx = xs[i] - xs[i - 1], dy = ys[i] - ys[i - 1];
    return { x: xs[i - 1] + dx * t, y: ys[i - 1] + dy * t, nx: -dy / (lengths[i] || 1), ny: dx / (lengths[i] || 1) };
  });
}
