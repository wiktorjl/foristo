# Tomasz, the memorizer — persona test report

## 1. Verdict

Tomasz would keep using Foristo for studying at home or anywhere with signal: his four colored quadrants survived every round trip between phone and laptop without moving or changing color, his Polish and Latin labels stayed exact, and hiding/revealing branches did what he needed. He would not rely on it in the tram tunnel yet, because closing and reopening the app with no signal only shows the browser's offline error page; he could study offline only if he happened to leave the app open before the signal dropped.

**Counts:** 39 steps — **34 Pass, 4 Partly, 1 Fail, 0 Not tested**.

## 2. The day as it happened

### Scene 1 — Bus 116, 07:38

The phone started at the sign-in screen. Creating the account worked, and Foristo opened `tomasz.zielinski's First Mind Map`, a pre-made sample project with three ideas ("Start here", "Collect ideas", "Tidy the map"); the plan's setup said the workspace would be empty, but Tomasz ignored the sample and made his own project, `Serce - egzamin`. The new map was blank with the central idea labelled exactly `Serce - egzamin`.

He added the four chambers one by one by touch with **Add child** / **Sibling**. He typed `Prawa komra`, noticed the missing "o", and used **Rename** to make it `Prawa komora`; the typo card was replaced, not duplicated. Coloring each card took him into **Details → Style**, then scrolling down to **Card → Fill → Custom** and typing the hex in the "Fill hex code" field. That is about six or seven taps/swipes per color, but it worked and the rendered fills were exactly the requested values: blue `#2563EB`, green `#16A34A`, red `#DC2626`, orange `#EA580C`. The earlier colors stayed put when each new one was set.

To arrange the map he zoomed out to fit the page and dragged each card with a finger (real touch drag) into its quadrant: blue upper-left, green lower-left, red upper-right, orange lower-right. The connectors followed, cards did not overlap, and all four kept their colors. The screenshot `tomasz-scene1-phone.png` was taken.

### Scene 2 — Corridor outside the anatomy lab, 11:20

Reloading the phone page (leaving and reopening the app) brought back `Serce - egzamin` with the four areas in the same quadrants and colors and all labels intact. He added three children under each area in order by touch. The Polish characters typed correctly: `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa`; `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa`; `żyły płucne`, `foramen ovale`, and `valva mitralis` (he first typed `valva bicuspidalis` and renamed it, leaving no duplicate); and `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca`. The four area cards stayed at their exact map positions and colors while their children grew outward to the left and right.

For the photo he selected `Lewy przedsionek`, opened **Details → Files → Add images**, and chose `foto-serce-z-podrecznika.jpg`. The upload finished, a preview of the heart diagram appeared, "Uploaded" was shown, and the image's **Alternative text** was set to `Schemat serca z podręcznika (ryc. 4.2)`. The photo thumbnail was already visible on the map card (image thumbnails were on by default; the toolbar button read "Hide image thumbnails"). Fitting the whole page showed all four colored areas, 12 children and the thumbnail on red `Lewy przedsionek`; he took `tomasz-scene2-phone.png`. At this map size the phone fit was 22%, so the labels were tiny on the screenshot, though present and exact in the app.

### Scene 3 — Tram 8, 15:45

After reloading, the map was intact: four colored areas, 12 children, photo thumbnail on `Lewy przedsionek`. For the revision he used the small circular collapse/expand control on each area's connector. One tap hid the three children of `Prawy przedsionek`; the card stayed blue and upper-left and a badge showed `3`, with the control labelled "Expand branch: Prawy przedsionek (3 hidden)". One tap brought back exactly the original three children in order and position. He repeated this for `Prawa komora` (hidden count 3, green, lower-left; restored `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa`), `Lewy przedsionek` (hidden count 3; the red card kept showing its photo thumbnail while children were hidden; restored `żyły płucne`, `foramen ovale`, `valva mitralis`), and `Lewa komora` (hidden count 3; orange card stayed lower-right; restored `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca`). Nothing moved or changed color. The only friction was the tiny target: at 22% fit the collapse control measured about 10×10 CSS pixels. Recall was not scored because the tester is a scripted browser and cannot honestly forget; hiding and showing were verified. He left all branches expanded and took `tomasz-scene3-phone.png`.

### Scene 4 — Kitchen table, 18:25, laptop

The shared laptop was signed out. Signing in with `tomasz.zielinski` / `Anatomia2027!` opened `Serce - egzamin` directly; the project list showed `Serce - egzamin` (17 ideas) and the sample First Mind Map, and no AI setup was requested. Every area was in the same quadrant and sibling order as on the phone, with identical fills and all 12 original children spelled exactly; the photo thumbnail was on red `Lewy przedsionek`. In map coordinates the four area centres were identical to the phone's (see Measurements).

He clicked `Lewa komora`, then used the keyboard to add the five words after `præcordia`: `tachykardia`, `bradykardia`, `szmer`, `tętno`, `præcordia`. All five appeared in order as the last children of `Lewa komora`; the original three children and the other three areas did not move or change color. The word `præcordia` uses the single character `æ` (U+00E6), and `tętno` has `ę`. He waited for saving. The map canvas did not show an explicit saved indicator; opening a node's Details showed "Changes saved", and the phone later confirmed the data had persisted. He took `tomasz-scene4-laptop.png`: four areas in their quadrants, `Lewa komora` with 8 children, 17 children total, photo visible.

### Scene 5 — His room, 19:05, back on the phone

Reloading the phone showed the same map without any setup prompt: all five new words under `Lewa komora`, the original 12 children, the photo thumbnail on `Lewy przedsionek`, and the four colored areas in the same quadrants and positions as before the laptop and on the laptop. He read the labels off the page: all 17 children were present once, and all Polish and Latin characters were correct (`ż`, `ł`, `ó`, `ń`, `ę`, `ą`, `ś`, `ć`, `æ`). Opening Details showed "Changes saved". He took `tomasz-scene5-phone.png` and put the phone away.

### Scene 6 — Tram 24 through the tunnel, 20:10, no signal

Putting the phone browser offline and reloading the page produced the browser's offline error page, not Foristo: `ERR_INTERNET_DISCONNECTED`, "Tap the dino to play", "Try: Checking the network cables, modem, and router", "Reconnecting to Wi-Fi", title `localhost`. He tried a second time by opening the app URL again; the same error page appeared. **Attempts: 2. Opened: no.** The map could not be opened from cold while offline.

Out of character, the extra case was tested: with the app already open online, the map was left open and the browser was put offline. The already-open map stayed usable. Extra hide/reveal of `Prawy przedsionek` worked offline (hidden count 3, then the three children returned in order; card stayed blue/upper-left), and `Lewy przedsionek` worked offline with the photo thumbnail staying visible while its three children were hidden, then returning in order. Still offline, he selected `præcordia`, added a sibling by touch, typed `dusznosc`, then renamed it to `duszność`; it stayed visible as the last child under `Lewa komora` even after panning. The app clearly warned that saving was pending: "Saving…" and "Some changes aren't saved yet. Foristo keeps trying. Keep this tab open, or retry now." with a "Retry saving" button. When the browser was put back online, the warning cleared by itself within about 1.5 seconds; no retry tap was needed. Closing and reopening the app with signal back showed all 18 children once, including `duszność` and `præcordia`, the four areas in their original quadrants and fills, and the photo thumbnail on `Lewy przedsionek` (the thumbnail took a few seconds to load after the reload, showing a loading placeholder first). He took the final screenshot `tomasz-scene6-phone.png`.

![Offline reopen error](images/tomasz-offline-reopen.png)

*Reopening the phone page with no signal shows the browser's offline page instead of the map.*

![Scene 1 baseline](images/tomasz-scene1-phone.png)

*Scene 1 baseline: blue upper-left, green lower-left, red upper-right, orange lower-right.*

![Scene 6 final phone](images/tomasz-scene6-phone.png)

*Final phone page after the tunnel and sync: four colored areas, 18 children, photo thumbnail on red `Lewy przedsionek`.*

## 3. Results

| Step | Result | What was actually observed |
| --- | --- | --- |
| T-1.1 | Pass | Account created; new project `Serce - egzamin` opened blank with the central idea labelled exactly `Serce - egzamin`. No other project content. (A default sample "First Mind Map" existed in the account; see Limits.) |
| T-1.2 | Pass | `Prawy przedsionek` card visible and connected to the centre. |
| T-1.3 | Pass | Typed `Prawa komra`, renamed it to `Prawa komora`; exactly one card, no leftover typo card. |
| T-1.4 | Pass | `Lewy przedsionek` card visible and connected to the centre. |
| T-1.5 | Pass | `Lewa komora` card visible and connected; all four area cards present exactly once. |
| T-1.6 | Pass | `Prawy przedsionek` filled `#2563EB` (rendered rgb(37, 99, 235)); other three default dark. |
| T-1.7 | Pass | `Prawa komora` filled `#16A34A` (rgb(22, 163, 74)); `Prawy przedsionek` still blue. |
| T-1.8 | Pass | `Lewy przedsionek` filled `#DC2626` (rgb(220, 38, 38)); earlier colors unchanged. |
| T-1.9 | Pass | `Lewa komora` filled `#EA580C` (rgb(234, 88, 12)); four distinct fills. |
| T-1.10 | Pass | Dragged with finger into four quadrants: blue upper-left, green lower-left, red upper-right, orange lower-right; no overlap, connected, colors intact. Screenshot `tomasz-scene1-phone.png` taken. |
| T-2.1 | Pass | Reloaded phone page; `Serce - egzamin` opened with same quadrants, exact fills and intact labels. |
| T-2.2 | Pass | Three children under `Prawy przedsionek` in order: `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa`; Polish characters correct; area kept upper-left/blue. |
| T-2.3 | Pass | Three children under `Prawa komora` in order: `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa`; characters correct; area kept lower-left/green. |
| T-2.4 | Pass | `żyły płucne`, `foramen ovale` added; `valva bicuspidalis` renamed to `valva mitralis`; exact order and spelling, no leftover; area kept upper-right/red. |
| T-2.5 | Pass | Three children under `Lewa komora` in order: `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca`; characters correct; area kept lower-right/orange. |
| T-2.6 | Pass | Uploaded `foto-serce-z-podrecznika.jpg` with alt text `Schemat serca z podręcznika (ryc. 4.2)`; preview shown, "Uploaded" and "Changes saved", no error. |
| T-2.7 | Pass | Thumbnail visible on the red `Lewy przedsionek` card on the canvas (thumbnails on by default); all four areas unchanged. |
| T-2.8 | Pass | Fit-overview screenshot `tomasz-scene2-phone.png`; four areas same quadrants/colors, each with exactly 3 children (12 total), thumbnail on `Lewy przedsionek`. |
| T-3.1 | Pass | Reloaded phone; map open with four colored areas in same quadrants, 12 children, thumbnail present; reachable by touch. |
| T-3.2 | Pass | Hiding `Prawy przedsionek` removed its 3 children and showed hidden count `3`; other areas stayed. Revealing restored all 3 in order/positions; area stayed blue/upper-left. Recall not scored by brief. |
| T-3.3 | Pass | Hiding `Prawa komora` gave hidden count `3`; revealing restored `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa` in order; area stayed green/lower-left. Recall not scored. |
| T-3.4 | Pass | Hiding `Lewy przedsionek` gave hidden count `3`; photo thumbnail remained visible on the red card; revealing restored `żyły płucne`, `foramen ovale`, `valva mitralis` in order; area stayed upper-right/red. Recall not scored. |
| T-3.5 | Pass | Hiding `Lewa komora` gave hidden count `3`; revealing restored `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca` in order; area stayed orange/lower-right. Recall not scored. |
| T-3.6 | Pass | All branches expanded; screenshot `tomasz-scene3-phone.png`; same quadrants/fills as scene 1 and 2, 12 children, thumbnail visible, nothing hidden or moved. |
| T-4.1 | Pass | Laptop signed in with `tomasz.zielinski` / `Anatomia2027!`; project list showed `Serce - egzamin` (and sample map); no new project created; no AI setup requested. |
| T-4.2 | Pass | All four areas same quadrants/order and exact fills; all 12 children exact; thumbnail on `Lewy przedsionek`. Map coordinates matched the phone exactly. |
| T-4.3 | Pass | Added under `Lewa komora` in order: `tachykardia`, `bradykardia`, `szmer`, `tętno`, `præcordia` (single `æ`); original children and other areas unchanged; areas kept quadrants/colors. |
| T-4.4 | Pass | No pending-save or retry state; all five words stayed visible. Explicit "Changes saved" text was seen inside a node's Details; no persistent save message on the map canvas itself. |
| T-4.5 | Pass | Screenshot `tomasz-scene4-laptop.png`; four areas unchanged (same quadrants/order/fills as baseline), `Lewa komora` had 8 children, 17 total, thumbnail visible. |
| T-5.1 | Pass | Phone reloaded and map opened without setup; five new words under `Lewa komora`, original 12 children, thumbnail on `Lewy przedsionek`, four colored areas all present. |
| T-5.2 | Pass | Quadrants, relative order, fill hexes match before laptop and laptop; thumbnail still on `Lewy przedsionek`. |
| T-5.3 | Pass | Read all labels: 17 children present once; all Polish/Latin words exact including `tętno`, `præcordia` (æ U+00E6) and all earlier words; no missing characters or mojibake. |
| T-5.4 | Pass | Screenshot `tomasz-scene5-phone.png`; Details showed "Changes saved"; no pending state; layout matches scene 4. |
| T-6.1 | Fail | Offline reload and second attempt to open the app URL both showed browser error page `ERR_INTERNET_DISCONNECTED` ("Tap the dino to play"); map did not open. Attempts: 2; opened: 0. |
| T-6.2 | Partly | Extra condition only (app already open offline, because T-6.1 failed): hide worked with hidden count `3`; reveal restored `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa` in order; blue upper-left stayed. Recall not scored. |
| T-6.3 | Partly | Extra condition only: hide worked with hidden count `3` and photo thumbnail stayed on red card; reveal restored `żyły płucne`, `foramen ovale`, `valva mitralis` in order; area stayed upper-right/red. Recall not scored. |
| T-6.4 | Partly | Extra condition only: added `dusznosc` then renamed to `duszność`; appeared as last child under `Lewa komora`, stayed visible after panning; app showed "Saving…" and "Some changes aren't saved yet…" plus "Retry saving" rather than "saved". |
| T-6.5 | Partly | Extra condition only: after signal returned, pending warning cleared automatically within ~1.5 s; no retry tap needed; `duszność` remained once, no duplicate. |
| T-6.6 | Pass | Reloaded online; `Serce - egzamin` showed 18 children once (3+3+3+9), exact `duszność` and `præcordia`, all four areas in baseline quadrants/fills, thumbnail on `Lewy przedsionek` (loaded after a few seconds); final screenshot `tomasz-scene6-phone.png`. |

## 4. Findings

### 1. The app cannot be opened offline — only an already-open session works offline

- **Type:** Missing feature (offline launch / app shell caching)
- **Severity:** High
- **Steps to reproduce:** On the phone, be online and open `Serce - egzamin`. Put the browser offline. Close/reload the page (or type the app URL again).
- **Expected:** The map opens from data already on the phone and shows the four colored areas, children and photo without signal.
- **Observed:** Both attempts landed on Chromium's offline page: `ERR_INTERNET_DISCONNECTED`, "Tap the dino to play", "Try: Checking the network cables, modem, and router", "Reconnecting to Wi-Fi", title `localhost`. The map was not shown. If the app had been left open before losing signal, the map stayed visible and editing worked locally (extra test), with pending-save warning and later automatic sync.
- **Evidence:** [Offline reopen error](images/tomasz-offline-reopen.png). Repeated twice on the same phone context; then the extra already-open test succeeded in the same context.

### 2. Per-branch hide/show control is a tiny touch target at overview zoom

- **Type:** Hard to use
- **Severity:** Medium
- **Steps to reproduce:** On the phone, open the map with children and tap **Fit map to overview** (22% here). Try to hide one branch by tapping the circular collapse control on that area's connector.
- **Expected:** A comfortably tappable touch target (about 44 px) for the control Tomasz uses to quiz himself.
- **Observed:** The collapse button was about **9.7 × 9.7 CSS pixels** at 22% fit (same control on each area). Exact-centre automation taps worked, but it is very small for a thumb, and the "Branch visibility" panel only offers level presets (all/1/2 levels, Collapse all/Expand all), not a list of branches to toggle. Zooming in would make the control bigger, but Tomasz first meets it at overview zoom where he sees the whole page.
- **Evidence:** Measured from the rendered button box at scene 3 (`9.68 × 9.68` px at 22%); the small circular toggles are visible on the connectors in [Scene 1 baseline](images/tomasz-scene1-phone.png) (and all scene screenshots). Hiding/revealing itself worked correctly.

### 3. No visible saved/unsaved state on the map canvas while online

- **Type:** Hard to use
- **Severity:** Low
- **Steps to reproduce:** On phone or laptop, add or edit ideas, wait a moment, and look at the map screen without opening a node's details.
- **Expected (per plan):** The map shows a saved state and no pending save.
- **Observed:** No save text or indicator is visible on the map canvas while online; "Changes saved" appears only after opening a node's **Details** panel. There was also no error or pending marker and reloads proved data was saved. Offline is different: the pending state is clearly announced ("Saving…", "Some changes aren't saved yet…", "Retry saving"). So Tomasz had to open Details just to confirm "Changes saved" before putting the phone away.
- **Evidence:** Laptop scene 4 and phone scene 5: body text search found save wording only inside the open Details panel; Details showed "Changes saved". Auto-save confirmed by subsequent reloads.

## 5. What worked well

- **Layout and color memory survived every transition:** exact map coordinates and fill hex values matched across phone reloads, the laptop, the phone after laptop, and after offline editing and sync. Nothing moved or changed color unrequested (40/40 later-checkpoint attributes matched).
- **Exact custom colors:** the Style → Fill → Custom hex field accepted `#2563EB`, `#16A34A`, `#DC2626`, `#EA580C` and rendered those exact colors, keeping earlier cards unchanged.
- **Text fidelity:** all 23 labels, including 12 labels with non-ASCII characters, displayed exactly on both devices and after offline sync; `præcordia` held the single U+00E6 character, and renaming corrected typos without leaving duplicates.
- **Photo workflow:** choosing the textbook image uploaded cleanly, showed a preview and "Uploaded", saved the alternative text, and put a thumbnail on the `Lewy przedsionek` card; the thumbnail stayed on the card while the branch was collapsed.
- **Hide/reveal quizzing:** one tap hid each area's children with a clear count badge `3` (and accessible label "(3 hidden)"); one tap restored the original children in their original order and positions, with all colors/quadrants untouched. The photo stayed visible on the collapsed red card.
- **Offline editing once the app was open:** local hide/reveal and adding a word worked with no signal; the app was honest about pending saving instead of claiming "saved", and on reconnection it synced automatically without retyping or duplicating.
- **Phone parity:** every task in the day was done on the phone without needing the laptop; the laptop only differed in having keyboard shortcuts and a wider layout.

## 6. Measurements

### Phone build (scene 1)
- **Action count:** about **48 touch actions** (taps, swipes, four finger drags) plus typing. Scripted wall-clock between T-1.1 screenshot and `tomasz-scene1-phone.png`: **126 seconds** (17:51:25 → 17:53:31); this includes script/thinking pauses and is not a human typing speed.
- **Wrong turns:** **0**.
- **Touch-only:** all map operations were touch (`touchscreen.tap`, real CDP touch drags/swipes); text was typed into fields. Select-all inside focused rename fields used the automation keyboard; no app keyboard shortcut was used on the phone.

### Recall scores
- **Not scored:** the brief instructs a scripted browser not to invent recall scores. Hiding and showing worked for all four branches online and for two branches in the extra offline test.
- **Taps/time:** **1 tap to hide, 1 tap to reveal** per branch; the UI settled within the 600 ms observation window (effectively immediate). Hidden count shown as `3` for every collapsed branch.

### Exact layout and color comparison (map coordinates)
Baseline (scene 1), relative to centre `Serce - egzamin` at (0,0):

| Area | Map position (x, y) | Quadrant | Sibling order | Fill hex (rendered) |
| --- | --- | --- | --- | --- |
| Prawy przedsionek | (-281, -144) | upper-left | 1 | `#2563EB` rgb(37, 99, 235) |
| Prawa komora | (-281, 139) | lower-left | 2 | `#16A34A` rgb(22, 163, 74) |
| Lewy przedsionek | (249, -142) | upper-right | 3 | `#DC2626` rgb(220, 38, 38) |
| Lewa komora | (249, 139) | lower-right | 4 | `#EA580C` rgb(234, 88, 12) |

Checkpoint matches against baseline (8 attributes = 4 areas × quadrant/order and fill hex):

| Checkpoint | Match | Notes |
| --- | --- | --- |
| Scene 1 baseline | 8/8 | Baseline |
| Scene 2 after children/photo | 8/8 | Same coordinates/fills; 12 children added |
| Scene 3 after quiz | 8/8 | Same after hide/reveal of all four branches |
| Scene 4 laptop | 8/8 | Same map coordinates, fills, order, photo |
| Scene 5 phone after laptop | 8/8 | Same; 5 laptop words visible |
| Scene 6 after tunnel | 8/8 | Same after offline edit and sync; 18 children |

Later checkpoints: **40/40** attributes match. **Unrequested moves/color changes: 0.** **Times dragged back: 0** (the only drags were the four initial placement drags in scene 1).

### Text fidelity
- **23/23 labels exact** (project, 4 areas, 12 first children, 5 laptop words, 1 offline word) on both devices and after offline sync.
- **12/12 non-ASCII labels displayed correctly** on both devices and after offline sync: `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa`, `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa`, `żyły płucne`, `mięsień sercowy`, `aorta wstępująca`, `tętno`, `præcordia`, `duszność`. **0 mojibake / missing characters.** `præcordia` verified as U+00E6 (`e6` in codepoint dump).

### Offline tunnel (scene 6)
- **Attempts to open the map offline:** **2**; **opened: no** (browser `ERR_INTERNET_DISCONNECTED` page both times).
- **Offline actions with the app already open (extra):** open after close/reload **no**; map already visible **yes**; hide **yes**; reveal **yes**; add word **yes** (local, pending save).
- **`duszność` survived signal return and reload:** **yes**, exactly once, after automatic sync.
- **Saving:** automatic on reconnection (warning cleared within ~1.5 s); **no retry tap needed** though "Retry saving" was offered while offline.
- **Lost/retyped words:** **0 lost**, **0 retyped** beyond the planned `dusznosc` → `duszność` correction.

### Phone parity
- **Steps needing the laptop to compensate for the phone:** **0**.
- **Capabilities noticed on laptop but not reachable on phone:** none that mattered to the day's tasks. The laptop exposes keyboard shortcuts/hover action hints and visible routing options (Smart/Metro/Organic routing), while the phone exposes the same map actions via bottom toolbar and touch.

## 7. Limits of this test

- This was a scripted browser walk-through. Typing speed, reflex speed and time between tool calls are not a person's, so the 126 s scene-1 timing is only a rough scripted measure; I cannot judge beauty or emotional feel.
- Recall scores were deliberately not filled in: the tester could not honestly "forget" the labels it had just typed. Only whether hiding and revealing worked was recorded.
- The account started with a pre-made sample project (`tomasz.zielinski's First Mind Map`, 3 ideas) plus the "Lena" AI button; the plan's setup said an empty workspace. Tomasz ignored both and created his own blank project. This was not caused by test data preloading; it appeared right after account creation.
- Offline was simulated with the browser context's offline flag, not real tram radio loss or slow reconnection; only the visibility/loading timing of the photo thumbnail after reload (a few seconds with an "Image" loading placeholder) may differ on a real phone.
- To replace labels in inline rename fields I used keyboard select-all in the focused input; the app actions themselves (creating, selecting, coloring, dragging, hiding, revealing, uploading, adding) were performed with touch on the phone and mouse/keyboard on the laptop. No app API, storage manipulation, hidden forcing or workaround via ignored features (AI/Lena, comments, tasks, dates, long notes, templates, themes, exports, printing) was used.
- The phone overview screenshots (22–35% zoom) show layout and colors but make small labels hard to read; label exactness was checked by reading the rendered node text in the page.
