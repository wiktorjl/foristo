import { browserName } from './browser.mjs';

// Pastes files into an element, as an image copied elsewhere arrives. Firefox
// ignores the clipboardData given to the ClipboardEvent constructor.
export function pasteFiles(locator, files) {
  return locator.evaluate((element, entries) => {
    const clipboardData = new DataTransfer();
    for (const { name, type, bytes } of entries) clipboardData.items.add(new File([Uint8Array.from(bytes)], name, { type }));
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
    if (!event.clipboardData?.files.length) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    element.dispatchEvent(event);
  }, files.map((file) => ({ ...file, bytes: [...file.bytes] })));
}

// Drags one or more fingers: await touch('touchStart', [{ x, y }]), then
// 'touchMove', then 'touchEnd' or 'touchCancel' without points. Chromium gets
// real touch input. Playwright can only tap in the other engines, so there the
// page receives the pointer and touch events a browser would send, without its
// native panning or the click that follows a tap.
export async function touchInput(page) {
  if (browserName === 'chromium') {
    const session = await page.context().newCDPSession(page);
    return (type, points = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
  }
  return (type, points = []) => page.evaluate(([type, points]) => {
    // Fingers keep the element they started on, and capture it implicitly.
    window.testTouches ??= [];
    const firstId = 1000;
    const fingers = window.testTouches;
    const starting = type === 'touchStart';
    const ending = type === 'touchEnd' || type === 'touchCancel';
    if (starting) {
      const { setPointerCapture } = Element.prototype;
      Element.prototype.setPointerCapture = function (id) { if (id < firstId) setPointerCapture.call(this, id); };
    }
    points.forEach(({ x, y }, index) => {
      fingers[index] = { identifier: index, target: fingers[index]?.target || document.elementFromPoint(x, y), clientX: x, clientY: y };
    });
    const pointerType = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup', touchCancel: 'pointercancel' }[type];
    for (const finger of fingers) {
      finger.target.dispatchEvent(new PointerEvent(pointerType, { bubbles: true, cancelable: true, composed: true, pointerType: 'touch',
        pointerId: firstId + finger.identifier, isPrimary: finger.identifier === 0, button: type === 'touchMove' ? -1 : 0, buttons: ending ? 0 : 1,
        clientX: finger.clientX, clientY: finger.clientY }));
    }
    const event = new Event(type.toLowerCase(), { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(event, { touches: { value: ending ? [] : [...fingers] }, targetTouches: { value: ending ? [] : [...fingers] },
      changedTouches: { value: [...fingers] } });
    fingers[0].target.dispatchEvent(event);
    if (ending) window.testTouches = [];
  }, [type, points]);
}

// Sends one touch event with the given fingers to an element. A plain event:
// Firefox has no Touch constructor without a touch screen, and WebKit's throws.
export function sendTouch(locator, type, points) {
  return locator.evaluate((target, [type, points]) => {
    const touches = points.map(({ x, y }, identifier) => ({ identifier, target, clientX: x, clientY: y, pageX: x, pageY: y }));
    const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
    for (const name of ['touches', 'targetTouches', 'changedTouches']) Object.defineProperty(event, name, { value: touches });
    target.dispatchEvent(event);
  }, [type, points]);
}

// The name a download arrives with. Playwright's WebKit replaces spaces on any
// page; Safari itself keeps them.
export const downloadName = (name) => (browserName === 'webkit' ? name.replaceAll(' ', '_') : name);

// Moves and releases a pressed mouse beyond the window. Playwright's Firefox
// reports such moves at the window's corner and loses the release, so there the
// page receives the events Firefox sends for a real mouse.
export async function dragOutside(page, x, y) {
  if (browserName !== 'firefox') return page.mouse.move(x, y, { steps: 4 });
  await sendMouse(page, 'mousemove', x, y, 1);
}

export async function releaseOutside(page, x, y) {
  if (browserName === 'firefox') await sendMouse(page, 'mouseup', x, y, 0);
  await page.mouse.up();
}

const sendMouse = (page, type, x, y, buttons) => page.evaluate(([type, clientX, clientY, buttons]) => {
  document.documentElement.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, buttons }));
}, [type, x, y, buttons]);
