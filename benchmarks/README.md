# Large map interaction budgets (TUR-8)

The repeatable fixtures have 100, 1,000, and 5,000 nodes. Each combines a long hierarchy chain (20, 200, and 256 edges deep), a broad ordered tree, cross-links, and 5% disconnected ideas. Identity, labels, order, and positions are deterministic. Fixtures populate a temporary SQLite database, including an initial content version; measurements then use the production server, real authentication, and normal application handlers. No benchmark hooks ship in the app.

## Save-path and server-stall budgets

`npm run benchmark:save-path` measures the additional architecture-review scenarios. It uses the same fixtures at 100, 1,000, 5,000, and 10,000 ideas, with the server in a separate process so a blocked server does not stop the client measuring another account's requests. Reports include the source commit, dirty-checkout flag, hardware, Node/browser versions, raw latency samples, and request/body counts. Each run uses a disposable database and never opens an installed instance's data.

```bash
npm run benchmark:save-path -- --output=benchmarks/save-path-local.json
npm run benchmark:save-path -- --server-only --output=benchmarks/server-local.json
npm run benchmark:save-path -- --enforce --output=benchmarks/save-path-verified.json
```

Use `--sizes=100,1000` and `--samples=5` for a shorter diagnostic run. Full budget enforcement requires 1,000, 5,000, and 10,000 ideas and the browser run. The browser runs through 5,000 ideas; 10,000 is a server-only stress case. Run on an otherwise idle reference host before comparing small differences. Existing UI suites and this benchmark must use the same production build.

| Scenario | Budget |
| --- | --- |
| Note input to paint opportunity at 1,000 ideas, p95 | 50 ms |
| A single small content save | One request and less than 5 KiB of request/response JSON |
| Label edit at 10,000 ideas, median | 20 ms |
| Delete a 5,000-idea project | One second |

Typing trials use 100 ms and 250 ms between characters and report both API traffic and history growth. Input latency is measured inside the page from the input event to two animation frames; it excludes Playwright round trips and does not claim physical display latency. Single-node and full-branch drags report the same paint-opportunity metric. Server trials include 60 writes within one editing group, workspace-list bytes, label updates, deletion, and another account polling during deletion. Body counts are decoded JSON bytes, so compression cannot hide a workspace refetch. Drag latency and history growth are recorded separately until a stable reference budget is established; the existing pan/zoom/layout budgets below still apply.

Performance timing is kept out of ordinary unit tests. Use `--enforce` on a stable reference runner to make violations fail the command, and preserve the JSON artifact when evaluating a performance change. A report with `dirty: true` describes the measured checkout, not the unmodified named commit.

[`save-path-server.json`](save-path-server.json) records the server-only architecture changes measured on the uncommitted working tree on 2026-11-10. Its `commit` identifies the parent checkout; the changes are explicitly marked `dirty: true`. On the recorded 4-core ARM VM and Node 26.13.0, the 10,000-idea label-edit median was 2.8 ms, deleting 5,000 ideas took 134 ms, and the competing account's longest sampled request during that deletion was 132 ms. Sixty grouped note writes added one history version at every size. This artifact contains no browser measurement and is not a Node 24 container validation.

[`save-path-verified.json`](save-path-verified.json) records the complete final capture on 2026-11-10 at 08:38 UTC, using **Node 24.22.2**, **Chromium 156.0.8078.4**, and the tested production frontend including the final routing query optimization. Reference hardware was a **4-core Neoverse-N1 ARM64 Linux VM with 23.4 GiB RAM**, with the browser at 1440×1000 and device scale 1. The run used all four sizes, 15 label-save samples per size, and `--enforce`; the command exited successfully. Its parent commit is `3b415b096ee7e1cc26d650035280db82951a5673`, with `dirty: true`: that SHA identifies the starting checkout, not a commit containing these implementation changes. This is a local Node 24 production run, not a container smoke result.

| Enforced scenario | Measured | Budget |
| --- | --- | --- |
| 1,000-idea typing p95, 100 / 250 ms key intervals | 27.3 / 22.2 ms | ≤50 ms each |
| One small content save at 1,000 ideas | 1 request, 1,138 decoded request/response bytes | 1 request, <5 KiB |
| 10,000-idea label edit median | 2.56 ms | ≤20 ms |
| 5,000-idea project deletion | 135 ms | ≤1,000 ms |

At 1,000 ideas the 41-character typing trials produced one save request at 100 ms key intervals and three at 250 ms intervals. Sixty explicit grouped writes added one history version at every size. The competing account's maximum sampled request during 5,000-idea deletion was 125 ms; these deletion probes have only two or three competing samples and are not stable latency distributions.

The stress results also retain clear limits: 5,000-idea typing reached **74.9 / 76.5 ms p95**, outside the 1,000-idea typing target. Single-node / branch drag paint opportunities measured **83.6 / 211.9 ms p95 at 1,000 ideas**, and **514 / 650 ms at 5,000 ideas**. Drag has no enforced acceptance budget in this script; a successful `--enforce` does not mean these gestures are smooth. These ARM VM results should not be treated as direct comparisons with the earlier Apple M5 captures below.

## Run

Use Node 24 or newer, `npm ci`, and an installed Google Chrome. Alternatively, install Playwright Chromium with `npx playwright-core install --with-deps chromium` and set `TURBO_BROWSER_EXECUTABLE` to `require('playwright-core').chromium.executablePath()`.

```sh
# Production build; all desktop fixtures and a 1,000-node mobile touch sample.
npm run benchmark:large-map -- --enforce

# Also exercise the dense, zoomed-out overview on the reference desktop.
npm run benchmark:large-map -- --sizes=1000 --profile=desktop --view=overview --enforce

# Touch emulation with a fourfold CPU slowdown, on the same desktop host.
npm run benchmark:large-map -- --sizes=1000 --profile=mobile --mobile-cpu=4

# Deterministic behavior checks, also run in CI.
npm run build
node --test tests/largeMap.browser.mjs
```

Options use `--name=value`. `--sizes` selects node counts, `--profile` selects `desktop`, `mobile`, or `all`, and `--view` selects root-centered 100% `detail` (default) or fitted `overview`. Selection, collapse, search, and layout always use the same camera setup regardless of the gesture view. `--label` identifies a run and `--output` selects its JSON file (default `benchmarks/local.json`, ignored by Git). The tool reports raw samples, medians, nearest-rank p95s, maxima, mounted element counts, browser version, hardware, viewport, device scale factor, and CPU slowdown. `--enforce` exits nonzero when any 1,000-node desktop budget fails, and rejects runs without that profile. Run performance checks separately from other browser tests and substantial host workloads.

## Method and budgets

- **Pan and zoom:** 120 consecutive `requestAnimationFrame` intervals for mouse pan, followed by 120 for cursor-centered wheel zoom. The mobile profile uses touch pan and two-finger pinch through the application's touch handlers. Input is dispatched once per frame. The proposed 1,000-node desktop budget is **p95 ≤32 ms for each gesture**.
- **Selection:** 16 alternating root/child mouse selections, including subtree-drag preparation. Measure from event dispatch through two animation frames and verify the selected DOM state. Budget: **p95 ≤100 ms**.
- **Collapse/expand:** 16 root disclosure toggles, hiding/revealing 95% of the graph. Verify `aria-expanded` changes and allow a paint before ending each response measurement. Budget: **p95 ≤100 ms**, including expansion.
- **Loading:** fresh browser context, navigation through authentication, graph loading, font readiness, and two animation frames. Report separately from interaction latency. This includes application startup and external font loading; localhost API transport has no network throttling.
- **Search-to-reveal:** three searches alternating a collapsed deep descendant and a distant disconnected idea. Measure typing/filtering, result activation, ancestor expansion, selection, camera reveal, and paint, including Playwright round trips. Report separately from selection; with three samples its p95 is the maximum rather than a stable population estimate.
- **Auto-layout:** one balanced and one radial layout with all branches expanded. Include UI dispatch, routing/rendering, position persistence through a successful `/nodes-batch` response, and paint. Both must finish within **2,000 ms** on the 1,000-node reference desktop, and no frame in the 2.5 seconds after choosing a layout may take longer than that, because drawing can stall the page after the response ends. These are individual observations, not latency distributions.

Response measurements use double rAF as a paint opportunity, rather than claiming browser presentation or physical display latency. Raw gesture maxima include initial work and occasional stalls; p95 does not promise every frame stays below budget. Fresh loading and each layout mode have one observation per profile. Repeat runs on an otherwise idle reference machine before comparing small differences. The mobile sample is Chromium touch emulation on desktop hardware, not a measurement of a physical phone or mobile Safari.

## Captured runs

The initial baseline was captured from production code at `ba189bf9abbffe2322957624ba72664783ed4027`, before frontend changes. [baseline.json](baseline.json) retains the raw samples. Final optimized captures use the integrated implementation at `8b447beb` on the same host, including the formatting, tasks, tours, and inline-editor changes merged into main during this work. Their `commit` field records the exact measured source revision; the later results commit only updates these captures and notes.

Reference hardware: **Apple M5, 10 logical CPUs, 16 GiB RAM, macOS 26.7.1 (Darwin 25.6.0), arm64**. Browser: **Google Chrome 156.0.8078.48, headless**. Node: **26.12.1**. Desktop: **1440×1000, device scale 1**. Mobile: **390×844, device scale 3**, with the CPU slowdown recorded in each result. App/API requests use localhost without artificial latency.

Baseline observations:

- **100 nodes, desktop:** pan/zoom p95 16.8/16.7 ms; selection 36.0 ms; collapse/expand 35.7 ms; balanced/radial layout 79.8/79.3 ms; load 259 ms; search-to-reveal maximum 77 ms.
- **1,000 nodes, desktop:** pan/zoom p95 33.4/33.4 ms; selection 60.0 ms; collapse/expand 116.7 ms; balanced/radial layout 275/185 ms; load 529 ms; search-to-reveal maximum 193 ms. Pan/zoom and collapse miss the proposed budgets.
- **5,000 nodes, desktop:** pan/zoom p95 133/300 ms; selection 825 ms; collapse/expand 1,052 ms; balanced/radial layout 1,322/1,078 ms; load 2,638 ms; search-to-reveal maximum 1,058 ms.
- **1,000 nodes, mobile emulation without slowdown:** pan/zoom p95 33.4/33.4 ms; selection 53.6 ms; collapse/expand 104 ms; balanced/radial layout 174/160 ms; load 424 ms; search-to-reveal maximum 162 ms.

Final observations from [optimized.json](optimized.json):

- **100 nodes, desktop:** pan/zoom p95 16.7/16.7 ms; selection 36.0 ms; collapse/expand 37.5 ms; balanced/radial layout 78.5/75.2 ms; load 289.8 ms; search-to-reveal maximum 78.1 ms.
- **1,000 nodes, desktop:** pan/zoom p95 16.7/16.7 ms; selection 39.6 ms; collapse/expand 46.3 ms; balanced/radial layout 94.5/78.0 ms; load 465.8 ms; search-to-reveal maximum 104.1 ms. **All proposed budgets pass.** At the root-centered camera, mounted cards drop from 1,000 to 21 and mounted connections from 1,008 to 46.
- **5,000 nodes, desktop:** pan/zoom p95 16.7/16.7 ms; selection 38.1 ms; collapse/expand 336.2 ms; balanced/radial layout 649.8/357.6 ms; load 2,055.3 ms; search-to-reveal maximum 441.3 ms. Collapse exceeds the 1,000-node response budget; search-to-reveal also remains visibly slower. Only 21 cards/36 connections mount at the root-centered camera; the full minimap remains available.
- **1,000 nodes, mobile emulation without slowdown:** touch pan/pinch p95 16.8/16.7 ms; selection 38.4 ms; collapse/expand 36.4 ms; balanced/radial layout 77.9/148.3 ms; load 292.1 ms; search-to-reveal maximum 82.4 ms.

The additional [dense overview capture](overview.json) mounts **593 cards and 867 connections** on the 1,000-node fixture. Pan/zoom p95 is **16.7/16.7 ms** and the maximum intervals are **116.5/16.8 ms**; the initial pan stall remains visible in the raw samples. Selection is 40.3 ms p95, collapse/expand 49.6 ms p95, and balanced/radial layout 98.1/75.7 ms. Budget enforcement passes for the overview as well as the detail camera.

The [fourfold CPU slowdown mobile capture](mobile-4x.json) uses the same 390×844 touch profile: pan/pinch p95 **16.7/16.7 ms**, selection **38.4 ms**, collapse/expand **70.9 ms**, balanced/radial layout **135.1/195.4 ms**, load **577.6 ms**, and search-to-reveal maximum **160.3 ms**. This provides a constrained mobile emulation sample while retaining the physical-phone limitation above. CPU slowdown primarily affects script execution and cannot emulate phone GPU, thermal, or network constraints.

## Implementation and remaining limits

Camera transforms reuse a memoized scene inside a buffered world viewport. When the camera reaches the buffer boundary or zooms in substantially, culling refreshes from the complete branch-visible graph. Text/image/attachment dimensions use a bounded content cache that clears when fonts are ready. Selection updates edge, trunk, and junction highlights without rerouting. Drag preparation indexes nodes by ID instead of scanning the node list for each descendant. The minimap retains its complete visible graph in a memoized subtree, looks up endpoints by ID, and stays unmounted at mobile breakpoints where CSS already hid it. A separate composited SVG holds its moving camera rectangle, keeping the large static graph out of camera-driven SVG repainting; both layers share the viewBox and letterboxing.

Culling pins selected nodes, inline editors, focused controls, detail targets, connection sources, and the grabbed card. Navigation, hierarchy operations, dragging descendants, saving, retry, undo/redo, and history continue to use the full graph. Connection bounds include Bezier control points and complete bundled hit paths, so wires crossing the viewport survive even when neither endpoint is mounted. Small graphs (up to 200 visible nodes) retain their complete scene.

The targeted browser regression covers all routing modes, crossing wires, selection highlighting, editor/control retention outside the viewport, whole-branch and Shift drags, dragging outside the viewport, persisted positions, undo/redo, collapsed search targets, keyboard navigation, the full outline, resize, and touch pan/pinch. Unit checks cover fixture topology, buffer containment and shrinking after zoom-in, card/curve bounds, and dimension changes. The existing browser suites exercise save/retry, images, attachments, branch focus, history, minimap navigation, and mobile editing.

Routing after topology or position changes still considers all branch-visible nodes and edges, and the desktop minimap still mounts its whole visible graph. Loading, expanding, searching into, dragging, or laying out a very large graph can therefore stall even when camera interaction is smooth. The 5,000-node result is a measured limit, not an extension of the 1,000-node acceptance guarantee. Collapsing branches, focusing a branch, and hiding thumbnails reduce the active graph, while whole-map content remains available.
