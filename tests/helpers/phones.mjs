import { devices } from 'playwright-core';

// The phones the suite represents, as CSS pixels. Sizes with bars are the page
// area with the browser's toolbars showing. Where Playwright has no descriptor:
// - iPhone 18 Pro and Pro Max keep the 17 Pro panels (apple.com specs: 1206x2622
//   and 1320x2868 at 3x), so they reuse those descriptors.
// - iPhone Duo is the small-viewport table WebKit published for Safari 27.1.
// - Galaxy S26 Ultra and Z Fold8, and the Pixel 11 Pro Fold, are estimates: the
//   panel size over the usual density, less the height of Chrome's toolbars.
// Emulation changes the size, touch and pixel ratio only. It has no on-screen
// keyboard, moving toolbars, notch or momentum scrolling.
const duo = { deviceScaleFactor: 3, userAgent: devices['iPhone 17 Pro'].userAgent, isMobile: true, hasTouch: true };
const android = { userAgent: devices['Pixel 10'].userAgent, isMobile: true, hasTouch: true };
export const phones = {
  'iPhone SE': devices['iPhone SE (3rd gen)'],
  'iPhone SE landscape': devices['iPhone SE (3rd gen) landscape'],
  'iPhone 17e': devices['iPhone 17e'],
  'iPhone 18 Pro': devices['iPhone 17 Pro'],
  'iPhone 18 Pro Max': devices['iPhone 17 Pro Max'],
  'iPhone 18 Pro Max landscape': devices['iPhone 17 Pro Max landscape'],
  'iPhone Duo closed': { ...duo, viewport: { width: 382, height: 580 } },
  'iPhone Duo closed landscape': { ...duo, viewport: { width: 594, height: 368 } },
  'iPhone Duo open': { ...duo, viewport: { width: 669, height: 867 } },
  'iPhone Duo open landscape': { ...duo, viewport: { width: 951, height: 585 } },
  'Galaxy S26': { ...devices['Galaxy S24'], viewport: { width: 360, height: 680 } },
  'Galaxy S26 landscape': devices['Galaxy S24 landscape'],
  'Galaxy S26 Ultra': { ...android, viewport: { width: 412, height: 815 }, deviceScaleFactor: 3.5 },
  'Galaxy Z Fold8 closed': { ...android, viewport: { width: 380, height: 532 }, deviceScaleFactor: 3 },
  'Galaxy Z Fold8 open': { ...android, viewport: { width: 900, height: 600 }, deviceScaleFactor: 2.6 },
  'Pixel 11': devices['Pixel 10'],
  'Pixel 11 Pro XL': devices['Pixel 10 Pro XL'],
  'Pixel 11 Pro XL landscape': devices['Pixel 10 Pro XL landscape'],
  'Pixel 11 Pro Fold open': { ...android, viewport: { width: 852, height: 800 }, deviceScaleFactor: 2.44 },
  'iPad mini': devices['iPad Mini'],
  'iPad mini landscape': devices['iPad Mini landscape'],
};
