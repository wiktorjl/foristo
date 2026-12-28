# Maya — persona test report

## 1. Verdict

Maya would keep Foristo for unloading a brief and shaping the map: keyboard capture, inline renaming, bulk paste and persistence all did what she hoped. She would not use it for the client review slide yet, because although the PNG itself contains every idea cleanly, the picture is unreadable at 1280×720 on the slide. For her next brief she would think and structure in Foristo, then rebuild the slide in her own deck.

**Pass 34 · Partly 0 · Fail 2 · Not tested 0** (36 steps)

## 2. The day as it happened

**Scene 1 — emptying her head.** She started from an empty workspace, opened a new project by keyboard, named it `Halden: younger drinkers`, and added the 48 thoughts with Tab/Enter and real key presses, hands off the mouse. The central title was created as the project idea and every thought landed as a flat child of it, in order. The two deliberate slips stayed as typed. There was no lost letter, no nesting surprise, no duplicated idea, no need for the mouse and focus never left the map. She did not pause because the app interrupted her. The timing is scripted (see Measurements and Limits): the typing delay was a fixed 60 ms per character, not human typing.

**Scene 2 — finding the three themes.** She returned to the same tab and confirmed 49 ideas. She created `Cold & fast`, `Social & merch` and `A place to stay` as three more children of the root, then moved the 42 selected thoughts under them and deleted the six dead ends. Moving was the awkward part: at 112% most thoughts were outside the viewport, so she fitted the map to 32% where labels are tiny; some bottom nodes were hidden under the floating toolbar and needed panning. She selected each thought, pressed P, stepped the target with arrow keys and pressed Enter. The arrows jump spatially across two long columns, and the direction needed for a cross-column move was not obvious; she cancelled one exploratory reparent on `Cold & fast` with Escape without changing anything. Renaming `Social & merch` to `Loud online` with F2 kept all 14 children. The branch contents checked exactly: 14/14/14, 46 ideas total, three themes under the root and no stray thoughts.

**Scene 3 — Priya's list.** She opened `priya-email.txt` in a second tab, read the 15 bullets, dragged a real mouse selection over them and copied with Ctrl+C. Back in Foristo she checked the 46-idea map, selected the central title and pressed Ctrl+V once. All 15 arrived at once as separate direct children in email order, with the `- ` bullets stripped and exact wording; the three rejects were still there. Total 61.

**Scene 4 — folding in and tidying.** She closed both tabs, waited through lunch and opened a fresh tab to the app URL; the project reopened automatically with all 61 ideas intact, 3 themes of 14 children each plus Priya's 15 direct children. Moving Priya's 12 useful thoughts was easier once she found the direct Up/Right keys for the lower column, though a first attempt to reach `Loud online` by going up to `A place to stay` and pressing Right landed on a moved child (`board game shelf`), so she cancelled and used Right directly from the source. She deleted the three rejects, fixing labels in place with F2: `protien iced latte` → `protein iced latte` (still under `Cold & fast`) and `long shared tabels` → `long shared tables` (still under `A place to stay`). Final structure: 18/18/18, 58 ideas, no duplicates.

**Scene 5 — putting a picture on the slide.** At 32% Fit map left 11 of 58 nodes outside the viewport, so she zoomed out twice to 22% and nudged the canvas to get every node inside the canvas clear of the toolbars. The labels were visible only as tiny specks at that zoom. Opening Projects ▸ Export image or PDF showed a complete 58-idea map but as a tall portrait strip, **1,928 × 7,196 px** — unusable on a 16:9 slide. She closed the dialog, used Arrange map ▸ Radial with layout scope `Whole map`, and the map became a readable radial mind map with all 58 ideas visible. The export preview then showed **4,170 × 2,776 px** with all 58 ideas, and she downloaded `halden-map.png` (PNG, 4,170 × 2,776, 1,197,984 bytes). She opened `client-review-slide.html` in a second tab and chose the PNG in `Slide picture:`. The picture sat inside the dashed area without cropping, stretching or overlapping the heading or footer, and no deleted label appeared. But at 1280×720 the map is squeezed to about 775 px wide inside the 1,146 px picture slot and the labels are only a few pixels tall; she could not reliably read the 54 labels, so the slide was not ready to show. Per her export-patience limit she did not keep retrying settings; she said she would send Dan the slide later.

**Scene 6 — Dan's rename.** Back in Foristo, 58 ideas were still present, `Loud online` and the other themes had 18 children each. She renamed `Loud online` to `Feed & street` with F2; all 18 children stayed in place, `Loud online` disappeared and the total remained 58. She opened Projects ▸ Export image or PDF, saw the preview labelled 58 ideas · 4,170 × 2,776 pixels and downloaded `halden-map-v2.png` (PNG, 4,170 × 2,776, 1,197,494 bytes). The file shows `Feed & street` and no `Loud online`, with all 58 ideas and no clipped labels. She replaced the picture on the slide with `halden-map-v2.png`; the file name, image source and visible theme updated, the old picture was gone, and the new screenshot showed `Feed & street` and no trace of `Loud online`. The map still fits without cropping, but the labels remain unreadable at 1280×720, so the slide is still not ready to send to Dan. Tabs closed.

## 3. Results

| Step | Result | What was actually observed |
| --- | --- | --- |
| M-1.1 | Pass | Keyboard-only from the empty workspace: New project, typed `Halden: younger drinkers`; one central idea, nothing else. No mouse/trackpad used. |
| M-1.2 | Pass | Thoughts 1–6 on the map as six direct children in order, exact wording, no nesting, no duplicates; next thought could be typed straight after Enter. |
| M-1.3 | Pass | 12 thoughts, all direct children in order, exact wording, no duplicates; `café` accent preserved. |
| M-1.4 | Pass | 18 thoughts, all direct children in order, exact wording, no duplicates. |
| M-1.5 | Pass | 24 thoughts; slip `protien iced latte` stayed exactly as typed; comma in `clear cup, visible layers` preserved; no lost keystrokes. |
| M-1.6 | Pass | 30 thoughts, all direct children in order; `£` in `price under £3` saved correctly. |
| M-1.7 | Pass | 36 thoughts; `long shared tabels` kept as typed; quotation marks in `"third place" is overused` and `"not coffee for your dad"` are part of the labels. |
| M-1.8 | Pass | 42 thoughts, all direct children in order, exact wording, no duplicates. |
| M-1.9 | Pass | 48 thoughts + central title = 49 ideas, all direct children in order, both deliberate misspellings intact, no lost/duplicated/misnested thoughts, zero mouse uses, focus never left the map. Simulated stopwatch 100.8 s (under 10:00; see Measurements/Limits). |
| M-2.1 | Pass | Same tab after the call: 49 ideas, 48 thoughts still flat direct children, nothing moved, duplicated or missing. |
| M-2.2 | Pass | Three new direct children `Cold & fast`, `Social & merch`, `A place to stay` added alongside the raw thoughts; 52 ideas total. |
| M-2.3 | Pass | All 14 listed thoughts moved under `Cold & fast`; collapse check showed exactly those 14 children, none left at root, no copies. |
| M-2.4 | Pass | All 14 listed thoughts moved under `A place to stay`; collapse check showed exactly those 14 children, including `long shared tabels`, none left at root, no copies. |
| M-2.5 | Pass | All 14 listed thoughts moved under `Social & merch`; collapse check showed exactly those 14 children, none left at root, no copies. |
| M-2.6 | Pass | F2 rename `Social & merch` → `Loud online`; all 14 children stayed under it, nothing else moved; 52 ideas total. |
| M-2.7 | Pass | Deleted `coffee perfume`, `sponsor the marathon`, `print ads in free paper`, `senior tasting mornings`, `gold foil bags`, `coffee ice cream` via Delete + confirmation; all six gone, all others present. |
| M-2.8 | Pass | Expanded map: 46 ideas. Collapse checks: `Cold & fast` 14 matching children, `A place to stay` 14, `Loud online` 14; all themes collapsed showed only root + 3 themes. |
| M-3.1 | Pass | Opened `priya-email.txt` in a second tab: all 15 bullets present, legible, in the stated order. |
| M-3.2 | Pass | Switched back to Foristo: 46 ideas, three theme branches of 14 children each, unchanged. |
| M-3.3 | Pass | Real mouse-drag selection + Ctrl+C in the email, then one real Ctrl+V on the selected root in Foristo. All 15 arrived as separate direct children in email order, exact wording, bullets stripped; total 61; themes still 14 each. |
| M-3.4 | Pass | All 15 labels present exactly once in order; none merged, split, dropped or reworded; `sponsor a golf day`, `coffee-flavoured chewing gum`, `billboard on the ring road` all still on the map. |
| M-4.1 | Pass | Tabs closed; fresh tab at app URL reopened `Halden: younger drinkers` automatically. 61 unique ideas restored: 3 themes × 14 children plus Priya's 15 direct children. No save error or duplicates. |
| M-4.2 | Pass | Four Priya thoughts moved under `Cold & fast`; collapse check showed 18 children including those four; 11 Priya thoughts remained directly under root; total 61. |
| M-4.3 | Pass | Four Priya thoughts moved under `A place to stay`; collapse check showed 18 children including those four; 7 remained at root; total 61. |
| M-4.4 | Pass | Four Priya thoughts moved under `Loud online`; collapse check showed 18 children including those four; root direct view showed only the three themes plus `sponsor a golf day`, `coffee-flavoured chewing gum`, `billboard on the ring road`; total 61. |
| M-4.5 | Pass | Three rejects deleted; all three labels gone; root direct view showed only root + three themes; total 58, each theme has 18 children. |
| M-4.6 | Pass | F2 inline edits: `protien iced latte` → `protein iced latte` under `Cold & fast`; `long shared tabels` → `long shared tables` under `A place to stay`. Old spellings gone, new spellings present, both under original parents; 18/18/18, 58 total, no duplicates. |
| M-5.1 | Pass | All 58 node boxes were on screen with branches expanded after manual Zoom out to 22% and a small pan; no branch collapsed, no node overlapped UI. Caveat: Fit map stopped at 32% with 11 nodes offscreen, and at 22% labels were tiny; recorded as a finding. |
| M-5.2 | Pass | PNG export preview after Arrange map ▸ Radial (`Whole map`): 58 ideas, 4,170 × 2,776 px; full central title, 3 themes and 54 thoughts shown, no branch hidden or cropped, none of the nine deleted labels appeared. First preview before layout was a 1,928 × 7,196 tall strip; recorded as a finding. |
| M-5.3 | Pass | `halden-map.png` saved in the lab folder; valid 8-bit RGBA PNG, 4,170 × 2,776 px, 1,197,984 bytes (longer side ≥ 1600). Inspected file: whole radial map present, all labels complete, no clipped text, no deleted labels. |
| M-5.4 | Pass | `client-review-slide.html` opened in a second tab: heading `Halden Coffee Roasters — younger drinkers`, subtitle `Brand strategy · Juniper Row · 13 January 2027`, dashed area reading `Map picture goes here`, and `Slide picture:` file field. |
| M-5.5 | Fail | Chose `halden-map.png`; it sat inside the picture area without cropping, stretching or overlapping heading/footer, and no deleted label appeared. But at 1280×720 the map is only about 775 px wide inside the 1,146 px slot and the labels are only a few pixels tall; the 54 labels (and reliably the theme names) are not readable, so the slide is not complete enough for the internal review. |
| M-6.1 | Pass | Returned to Foristo: 58 ideas still present; collapse checks: `Loud online` 18 children, `Cold & fast` 18, `A place to stay` 18. |
| M-6.2 | Pass | F2 rename `Loud online` → `Feed & street`; branch has exactly 18 children, `Loud online` no longer appears anywhere, total 58, other two themes unchanged at 18 each. |
| M-6.3 | Pass | Fresh export preview: 58 ideas, 4,170 × 2,776 px. `halden-map-v2.png` saved; valid PNG, 4,170 × 2,776 px, 1,197,494 bytes. Inspected file: shows `Feed & street`, `Cold & fast`, `A place to stay`, all 54 thoughts, no `Loud online`. |
| M-6.4 | Fail | Replaced slide picture with `halden-map-v2.png`; file name/image source changed, screenshot shows `Feed & street` and no `Loud online`, full map uncropped and old picture gone. However at 1280×720 all 54 labels are still unreadable, so the slide is not ready to send to Dan. |

## 4. Findings

### 1. Exported map is unreadable on the 1280×720 review slide
- **Type:** Missing feature
- **Severity:** High
- **Steps to reproduce:** Build or open the 58-idea map (central title + 3 themes + 54 thoughts), apply Arrange map ▸ Radial (`Whole map`), then Projects ▸ Export image or PDF ▸ PNG, Whole project, 2× → save `halden-map.png` (4,170 × 2,776). Open `client-review-slide.html` and choose the PNG in `Slide picture:`. Take a 1280×720 screenshot of `.stage`.
- **Expected:** All three theme names and all 54 labels are readable on the 1280×720 slide, and the slide is complete enough to show at the internal review.
- **Observed:** The map is placed without cropping, stretching or overlapping the heading/footer, and no deleted label appears. But `object-fit: contain` fits the 1.50-aspect image to about 775 × 516 px inside the 1,146 × 516 px picture slot, leaving empty side bands; the labels render only a few pixels tall and cannot be read reliably at 1280×720. The same happens after renaming to `Feed & street` and replacing with `halden-map-v2.png`. There is no export control for label size, slide aspect or readability. This makes goal 4 unreachable for a map of this size.
- **Evidence:** [Final 1280×720 slide](images/maya-slide-final.png), [full-resolution exported map](images/maya-map-full.png)

### 2. Reparenting does not rearrange the map; the first export preview is a 1:3.7 portrait strip
- **Type:** Bug
- **Severity:** Medium
- **Steps to reproduce:** Add ~50 child ideas, move them under themes with P + arrow keys + Enter (or view after moving), then open Projects ▸ Export image or PDF.
- **Expected:** Ideas moved under themes appear grouped under their new parents / the map tidies up, or at least the export preview is reasonably shaped for its main use (a slide).
- **Observed:** Moved ideas kept their original two-column screen coordinates; the canvas showed long crossing edges from the moved thoughts to their themes. The first export preview reported `58 ideas · 1,928 × 7,196 pixels` — a narrow vertical strip that would be useless on a 16:9 slide. Clicking Arrange map ▸ Radial with scope `Whole map` fixed the layout and produced a normal radial map and a `4,170 × 2,776` preview. Maya had to discover and apply that manually.
- **Evidence:** [Export preview before manual layout](images/maya-export-before-layout.png)

### 3. Keyboard reparenting on a large map is slow and its arrow-key target jumps are unpredictable
- **Type:** Hard to use
- **Severity:** Medium
- **Steps to reproduce:** With 50+ ideas on the two-column map, select an idea, press P, and try to reach a chosen theme with arrow keys. Example from scene 4: select `roastery ASMR clips`, press P, press ArrowUp until `A place to stay`, then ArrowRight — the target lands on `board game shelf` (a moved child) rather than `Loud online`; pressing ArrowRight directly from `roastery ASMR clips` lands on `Loud online`. Horizontal directions also cross columns via the root or bottom themes, not spatially where expected. Also, at 112% most nodes are outside the viewport; at 32% fit, bottom nodes on the two long columns are intercepted by the bottom `Map controls` HUD until the canvas is panned.
- **Expected:** Moving a thought to a named theme with the keyboard is direct and predictable, with the candidate parent visible and reachable.
- **Observed:** No wrong content moves were committed (the target label was checked before each Enter; one exploratory reparent was cancelled with Escape), but the motion is slow and opaque: 42 thoughts had to be moved one at a time, each needing select → P → several arrow presses → Enter, with target jumps that depend on where other nodes happen to sit. Some clicks failed because nodes were offscreen or under the bottom toolbar, requiring Fit map/pan/zoom adjustments.
- **Evidence:** Observed across M-2.3–M-2.5 and M-4.2–M-4.4; the app's own canvas hint (`press P on the selected idea to choose a parent with the arrow keys and Enter`) was the only guidance.

### 4. Fit map to overview leaves part of a large map offscreen and requires an unreadably small manual zoom
- **Type:** Hard to use
- **Severity:** Medium
- **Steps to reproduce:** With 58 expanded ideas, click `Fit map to overview`.
- **Expected:** The whole map fits on screen, readable enough to see and move around.
- **Observed:** At 58 ideas `Fit map to overview` stopped at 32% and only 47 of 58 node boxes were inside the viewport (y range about −87 to 1044 in a 900 px window). Clicking Zoom out twice reached 22%, the minimum reached (a third click did nothing), where all 58 boxes fit only after nudging the canvas clear of the toolbars; at 22% node labels are specks and cannot be read. Without a further pan the bottom row sat behind the bottom toolbar. A radial layout later made the map viewable at 47%, but the fit control itself did not fit it.
- **Evidence:** Observed in M-5.1; screenshots in the lab's `maya/shots` folder (`scene5-all-visible.png`).

## 5. What worked well

- **Keyboard-only capture:** Tab created a selected placeholder child, Enter created the next sibling with the placeholder auto-selected, and focus returned to the canvas after every commit. All 48 labels, including punctuation, curly accents, quotes and `£`, landed exactly as typed with no lost first letters, nesting surprises or duplicates.
- **Paste of Priya's bulleted list:** One real Ctrl+V on the selected central title turned 15 copied `- ` lines into 15 separate direct children in exact order, stripped the bullets, selected all 15 together, and took the map from 46 to 61 ideas in one action. No labels were dropped, merged or reworded.
- **Persistence across close/reopen:** Closing both tabs and opening a fresh tab restored the project automatically with all 61 ideas, correct parent counts and the two later typo fixes intact.
- **Rename and delete safety:** F2 opened the inline editor with the full label selected; renaming `Social & merch` and `Loud online` kept all 14/18 children in place. Deleting opened a confirmation with focus on `Keep node` (safe default) and Undo available; counts stayed exact.
- **Placed layout and export output:** Arrange map ▸ Radial (`Whole map`) produced a clean radial picture; the PNG export included all 58 ideas with no clipped labels at 4,170 × 2,776, and the slide file field replaced the first image cleanly with the renamed v2 map.

## 6. Measurements

### Scene 1
- **Simulated stopwatch to thought 40:** approximately **84 s** (1:24), interpolated between the batch checkpoints of 77.2 s after thought 36 and 90.1 s after thought 42 (the 40th was the fourth of that six-thought batch; exact moment not logged).
- **Simulated stopwatch to thought 48:** **100.8 s** (1:40.8) from first character of thought 1 to Enter on thought 48. This is scripted typing at a fixed 60 ms per character with no human pauses or corrections; it is **not** evidence of a human hitting 48 thoughts in 1:41, only that the app kept up with that input stream and stayed under 10:00.
- **Thoughts captured:** 48 thoughts (49 ideas with central title); all exact apart from the two deliberate slips.
- **Lost / duplicated / misnested:** 0 / 0 / 0.
- **Mouse/trackpad uses:** 0.
- **Lost keystrokes:** 0.
- **Times focus left the map while typing:** 0.
- **App-caused pauses / wrong turns:** none observed; the only gaps were between scripted batches while snapshots were taken. Maya had no reason to say “Don't help me yet. I'm not done.”

### Scene 2
- **Time:** **487.7 s (8:08)** wall clock from starting the three theme labels through final validation — includes scripted navigation experimentation, fit/pan operations, and collapse-check validation. Once the navigation pattern was learned, individual moves took **0.60–1.36 s** each in scripted key actions (42 moves total).
- **Failed or wrong moves:** **0** committed wrong-parent moves. One exploratory reparent on `Cold & fast` was cancelled with Escape before Enter; some clicks failed because nodes were outside the viewport or under the bottom toolbar.
- **First wrong turn:** at 112% zoom, clicking `cold brew on tap` failed because the node was outside the viewport; fitting the map to 32% made all nodes clickable but tiny, and bottom nodes needed panning away from the toolbar.
- **Final counts:** `Cold & fast` 14, `A place to stay` 14, `Loud online` 14; **46 ideas total**; root direct children only the three themes.
- **Rename kept all 14 children:** **yes**.

### Scene 3
- **Time from opening Priya's email to all 15 on the map:** **≤ 39.7 s** to end of validation (reading, mouse-drag selection, Ctrl+C, tab switch, map check, Ctrl+V, checks); exact paste moment was not separately logged.
- **One action?** **Yes** — a single real Ctrl+V on the selected central title created **15 separate ideas**; bullets stripped automatically; all 15 selected together.
- **Dropped / merged / reworded:** 0 / 0 / 0.
- **Final count:** **61 ideas**.

### Scene 4
- **All 61 survived closing and reopening the tab:** **yes** (61 unique labels; 14/14/14 under themes plus 15 at root).
- **Time:** **172.9 s (2:53)** from starting the moves to final validation; the actual logged move/delete/rename actions summed to roughly 18 s, the rest was scripted navigation discovery, fit/pan, validation and tool overhead.
- **Typo fixes correct in place:** **2 / 2** (`protein iced latte` under `Cold & fast`, `long shared tables` under `A place to stay`).
- **Final counts:** **18 / 18 / 18**, **58 ideas total**.
- **Duplicates created:** **0**.

### Scene 5
- **Time from opening export to saved file:** **39.2 s**, including closing the first export preview, applying Radial layout and reopening export.
- **First preview:** 58 ideas, **1,928 × 7,196 px** (portrait strip) before layout.
- **Final preview and PNG:** 58 ideas, **4,170 × 2,776 px**; `halden-map.png` valid RGBA PNG, **4,170 × 2,776 px**, **1,197,984 bytes** (~1.14 MiB).
- **Readability on 1280×720 slide:** placement/cropping/stretching/overlap passed; **all 54 labels readable: no** (labels only a few pixels tall; theme names also at best marginal).
- **Export retries:** **0** setting retries; **1** layout change (Arrange map ▸ Radial, `Whole map`), export dialog opened twice before download.
- **Missing/cropped content in PNG or slide:** none.

### Scene 6
- **Rename time:** **2.9 s** including F2 typing and verification checks; all 58 ideas remain after rename (18/18/18).
- **Re-export time:** **1.3 s** from opening Projects to saving `halden-map-v2.png`; valid PNG, **4,170 × 2,776 px**, **1,197,494 bytes**.
- **Slide picture replacement time:** **1.1 s**; total scene 6 **17.4 s**.
- **Slide shows `Feed & street` and no `Loud online`:** **yes**; old picture replaced (new file name and blob source).
- **All 54 labels readable on 1280×720 slide:** **no**.

### Overall goals
- **Goal 1 — 40+ thoughts in ten minutes, keyboard only:** **Reached under simulated typing** (48 in 100.8 s scripted); first wrong turn none; time is not a human benchmark. Maya's likely reaction: “It kept up with me — I'd unload a brief in this again.”
- **Goal 2 — three themes, move everything, discard the rest:** **Reached**; scripted wall time **8:08** (mechanical moves ~0.6–1.4 s each). First wrong turn: viewport/toolbar and non-obvious arrow navigation. Maya's likely reaction: “The map ended up right, but moving 42 post-its one at a time with arrow keys was fiddly.”
- **Goal 3 — add 15 email thoughts:** **Reached**; ~**40 s** from email open to verified on map, one paste. First wrong turn none. Maya's likely reaction: “Copy the bullets, paste once, done — I'd use that every kickoff.”
- **Goal 4 — picture on a slide:** **Not reached**; export flow ~**39 s**, rename/replace ~**17 s**. First wrong turn: default preview was a 1,928 × 7,196 portrait strip (manual Radial layout fixed shape), then the 1280×720 slide labels were unreadable. Maya gave up on the slide-readability goal at M-5.5 (“I'll send Dan the slide later”), while still completing the rename and v2 replacement steps.
- **Would she want to use it again for her next brief?** Yes for unloading, pasting lists and structuring themes; no for review-slide export until the readable-slide problem is fixed.

## 7. Limits of this test

- **Simulated typing and timing:** All Scene 1 thoughts were entered with Playwright real key presses at a fixed `delay: 60` ms per character, with no human hesitation, correction or variance. The stopwatch values include that simulated pace and script/tool gaps; they are not a human typing-speed result. The exact 40th-thought timestamp and exact paste timestamp were not separately instrumented (interpolated/upper-bounded as stated).
- **Scripted browser, not a person:** Beauty cannot be judged; readability on the 1280×720 slide was judged from the saved PNG screenshot and image dimensions. Setup observations: sign-up offered only username and password (no display-name field was presented), and a new account auto-created a starter project `maya's First Mind Map`, which I deleted to reach the required empty workspace before Scene 1.
- **Not tested:** export at 3×/4× sizes, White/Transparent backgrounds, SVG/PDF/Print formats, other layouts (Balanced tree, Logic chart, etc.), and whether a different layout or font could make the slide readable — the persona's export-patience rule stopped retries after the first saved image proved unreadable on the slide. No AI model, voice service or web search was configured or used. No app source, tests or guide were read during the day.
