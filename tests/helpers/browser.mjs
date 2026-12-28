import { chromium, firefox, webkit } from 'playwright-core';

const engines = { chromium, firefox, webkit };

// The engine under test: TURBO_BROWSER=chromium (default), firefox or webkit.
// `npx playwright-core install firefox webkit` downloads the other two.
export const browserName = process.env.TURBO_BROWSER || 'chromium';

export async function launchBrowser(options = {}) {
  const engine = engines[browserName];
  if (!engine) throw new Error(`TURBO_BROWSER must be one of ${Object.keys(engines).join(', ')}, not "${browserName}"`);
  // TURBO_BROWSER_EXECUTABLE names a Chromium build, so it only applies there.
  const browser = await engine.launch({ headless: true, ...(browserName !== 'chromium' ? {}
    : process.env.TURBO_BROWSER_EXECUTABLE ? { executablePath: process.env.TURBO_BROWSER_EXECUTABLE } : { channel: 'chrome' }), ...options });
  // The service worker downloads the whole app for every new context, and
  // page.route cannot hold back what it answers. Tests of it ask for it.
  for (const name of ['newContext', 'newPage']) {
    const open = browser[name].bind(browser);
    browser[name] = (settings) => open({ serviceWorkers: 'block', ...settings });
  }
  return browser;
}
