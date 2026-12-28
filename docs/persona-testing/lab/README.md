# The lab: a real browser on a private copy of the app

`node docs/persona-testing/lab/lab.mjs <command> <persona>`

- `start` starts (or finds) your own Foristo server with an empty database and a live browser. Only ever use your own persona's name. Other testers run at the same time.
- `snap <persona> [device]` prints the accessible content of the page: what the user can see and press. Use it after every few actions. It is your eyes.
- `run <persona> -` runs Playwright code from standard input in the live page. The page stays open between calls, so work step by step: act, snap, decide, act. Available names: `page`, `context`, `devices.<name>.page`, `openDevice(name)`, `log(...)`, `await shot('name')` or `shot('name', otherPage)`, `await snap('main')`, `store` (kept between calls), `dir`, `fs`, `path`. One call may take at most 100 seconds. Example:

      node docs/persona-testing/lab/lab.mjs run maya - <<'JS'
      await page.keyboard.press('Tab');
      await page.keyboard.type('Cold brew');
      log(await page.evaluate(() => document.activeElement.outerHTML.slice(0, 200)));
      await shot('first-idea');
      JS

- Downloads: `const [d] = await Promise.all([page.waitForEvent('download'), <click>]); await d.saveAs(path.join(dir, 'x.pdf'))`.
- No signal: `await context.setOffline(true)`. Reload or close the page and open it again to act out leaving and coming back.
- `restart-server` restarts the app on the same data. `stop` closes everything. Data and screenshots are in `docs/persona-testing/lab/work/<persona>/`.
- Each call also prints page errors and console errors since the last one.

Devices: tomasz has `main` (Android phone) and `laptop`; samir has `main` (old laptop) and `phone`; everyone else has `main`. Daniel's browser is Firefox. Lucia's iPhone is Chromium in an iPhone-sized, touch-enabled window, not Safari. The microphone is a fake device that plays beeps. No AI model, transcription service or web search is configured, and you must not configure one.

Browser dialogs (such as "Leave site?") are accepted by the lab and reported as "browser dialog accepted" in the next output. **Do not add your own `page.on('dialog')` handler**: two handlers clash. To close a page the way a person does, use `await devices.main.page.close({ runBeforeUnload: true })`, then `devices.main.page = await context.newPage(); await devices.main.page.goto('/')`. The browser's stored data stays as long as the lab is not stopped or crashed.

## Setting it up

Run commands from the repository root, after `npm ci` and `npm run build`. The lab uses `/usr/bin/chromium`, or the browser named in `TURBO_BROWSER_EXECUTABLE`. Daniel's day needs Playwright's Firefox: `npx playwright-core install firefox`.

`start` also writes the files the persona brings, from `../fixtures/`. Everything goes into `work/`, which Git ignores. For a clean day, run `stop` and delete `work/<persona>` first. The working files of the first run were not kept, so paths in the reports that point into `work/` show only where a file was saved.

The lab listens on this computer only, but `run` executes any code it is given. Stop it when you are done.

[The brief given to each tester](run-brief.md) explains how to carry out a day and what a report must contain.
