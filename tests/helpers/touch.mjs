import { browserName } from './browser.mjs';

// Real fingers for tests. Each step is the list of fingers on the screen, as
// { x, y }; the first step puts them down and lift() takes the last ones up.
// Chromium gets native touches through CDP, with the browser's own scrolling,
// taps and synthesized mouse events. The other engines get touch events
// dispatched at the element under the first finger, as a browser targets them,
// and nothing else: use locator.tap() there for a native tap.
export async function gesture(page, steps, { hold = 0, interval = 16, cancel = false } = {}) {
  const wait = (ms) => ms && page.waitForTimeout(ms);
  if (browserName === 'chromium') {
    const session = await page.context().newCDPSession(page);
    const send = (type, points) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id }))
    });
    try {
      let count = 0;
      for (const [index, points] of steps.entries()) {
        await send(points.length > count ? 'touchStart' : 'touchMove', points);
        count = points.length;
        await wait(index ? interval : hold || interval);
      }
      await send(cancel ? 'touchCancel' : 'touchEnd', []);
    } finally { await session.detach(); }
    return;
  }
  const send = (type, points, changed = points) => page.evaluate(({ type, points, changed }) => {
    window.testTouchTargets ??= [];
    if (type === 'touchstart') points.forEach(({ x, y }, id) => { window.testTouchTargets[id] ??= document.elementFromPoint(x, y); });
    const targets = window.testTouchTargets;
    const touch = ({ x, y }, id) => ({ identifier: id, target: targets[id], clientX: x, clientY: y, pageX: x, pageY: y });
    const touches = type === 'touchend' || type === 'touchcancel' ? [] : points.map(touch);
    // Playwright's WebKit has no Touch constructor, so the lists are plain ones.
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { touches, targetTouches: touches, changedTouches: changed.map(touch) });
    targets[0].dispatchEvent(event);
    if (!touches.length) window.testTouchTargets = null;
  }, { type, points, changed });
  let count = 0;
  for (const [index, points] of steps.entries()) {
    await send(points.length > count ? 'touchstart' : 'touchmove', points);
    count = points.length;
    await wait(index ? interval : hold || interval);
  }
  await send(cancel ? 'touchcancel' : 'touchend', [], steps.at(-1));
}

const between = (from, to, amount) => ({ x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount });

// One finger from one point to another.
export const swipe = (page, from, to, { steps = 8, ...options } = {}) =>
  gesture(page, Array.from({ length: steps + 1 }, (_, i) => [between(from, to, i / steps)]), options);

// Two fingers moving apart (or together) about a center point.
export const pinch = (page, center, fromGap, toGap, { steps = 8, ...options } = {}) =>
  gesture(page, Array.from({ length: steps + 1 }, (_, i) => {
    const half = (fromGap + (toGap - fromGap) * i / steps) / 2;
    return [{ x: center.x - half, y: center.y }, { x: center.x + half, y: center.y }];
  }), options);
