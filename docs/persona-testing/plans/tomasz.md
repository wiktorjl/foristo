# Tomasz, the memorizer — a day with Foristo

## The day in brief

Tomasz Zieliński, 20, a second-year nursing student, has an anatomy resit on Monday. He learns by rebuilding a page in his head, so he makes one map of the heart on his phone during the bus ride, gives each of the four chambers its own color and position, adds the lecture details and a photograph of a textbook diagram during a break, and quizzes himself by hiding each area on the tram home. In the evening he opens the same map on the shared laptop, checks that the page looks exactly as he left it, adds five words, and returns to his phone. On the evening tram he goes through a tunnel with no signal and tries to keep studying and save one more word.

## Setup

- **Account:** Create a new account before the day starts, on the phone, with username `tomasz.zielinski` and password `Anatomia2027!`. Do not configure any AI models. The laptop is signed out at the start and is first used in scene 4.
- **Devices and windows:** Phone `main` (Galaxy S26, 360×680, touch) for scenes 1–3 and 5–6. Shared laptop `laptop` (1366×768, mouse and keyboard) for scene 4.
- **State at the start of the day:** Phone signed in, empty workspace, no projects and no templates. Nothing is pre-made. The phone starts with the app open on the empty workspace. The laptop starts closed/signed out.
- **Fixtures:** The folder `docs/persona-testing/lab/work/tomasz-files` contains exactly **1 file**:
  - `foto-serce-z-podrecznika.jpg` — 1800×1350 JPEG (92,476 bytes). A slightly tilted phone photo of a textbook page with a colored heart diagram labeled in Polish and Latin: *Ryc. 4.2. Serce — schemat (widok z przodu)*, with *prawy przedsionek*, *prawa komora*, *lewy przedsionek*, *lewa komora*, *zastawka trójdzielna*, *zastawka mitralna* underlined in blue pen, *aorta* and *pień płucny*. In the story it is the photo Tomasz took of his textbook and has in his phone's gallery; in the lab use the file path above.
- **Important characters:** Where the plan writes `ż`, `ł`, `ó`, `ń`, `ę`, `ą`, `ś`, `ć` or `æ`, type those exact characters. `præcordia` uses the single character `æ` (U+00E6), not `ae`.

## The day

### Scene 1 — 07:38, city bus 116 on the way to morning clinical placement

*Reason he opens the app:* A 15-minute stretch before Monday's anatomy resit. Friday's lecture is still fresh, and he wants the four chambers of the heart down as one page on his phone. He is standing/sitting with one thumb, so everything is by touch.

1. **T-1.1** Wants a new blank study map named `Serce - egzamin`. (All of scene 1 is by touch on the phone.)
   - **Expected:** A new empty map is open with the central idea labeled exactly `Serce - egzamin`; no other project content yet.
2. **T-1.2** Adds the first area below the centre: `Prawy przedsionek`.
   - **Expected:** A card reading exactly `Prawy przedsionek` is visible and connected to the central idea.
3. **T-1.3** Adds the second area. He first types `Prawa komra`, notices the missing “o”, corrects it to `Prawa komora`.
   - **Expected:** Exactly one new area labeled `Prawa komora` beside/under the centre; there is no leftover `Prawa komra` card.
4. **T-1.4** Adds the third area: `Lewy przedsionek`.
   - **Expected:** Card `Lewy przedsionek` visible and connected to the centre.
5. **T-1.5** Adds the fourth area: `Lewa komora`.
   - **Expected:** Card `Lewa komora` visible and connected to the centre; all four area cards are present exactly once.
6. **T-1.6** Gives `Prawy przedsionek` its own color: blue `#2563EB`.
   - **Expected:** The card for `Prawy przedsionek` visibly has the blue fill `#2563EB` (record the rendered hex); the other three cards keep their default/own look.
7. **T-1.7** Gives `Prawa komora` green `#16A34A`.
   - **Expected:** `Prawa komora` visibly has the green fill `#16A34A`; `Prawy przedsionek` stays blue `#2563EB`.
8. **T-1.8** Gives `Lewy przedsionek` red `#DC2626`.
   - **Expected:** `Lewy przedsionek` visibly has the red fill `#DC2626`; the earlier colors stay unchanged.
9. **T-1.9** Gives `Lewa komora` orange `#EA580C`.
   - **Expected:** `Lewa komora` visibly has the orange fill `#EA580C`; all four areas now have four distinct fills (blue, green, red, orange).
10. **T-1.10** Arranges the page the way he remembers it: `Prawy przedsionek` in the upper-left area around the centre, `Prawa komora` in the lower-left, `Lewy przedsionek` in the upper-right, `Lewa komora` in the lower-right. Takes screenshot `tomasz-scene1-phone.png`.
    - **Expected:** The four cards sit in those four quadrants relative to the centre, do not overlap each other, keep their exact colors, and remain connected to the centre. Record the quadrant and fill hex of each area as the baseline.

### Scene 2 — 11:20, corridor outside the anatomy lab, ten-minute break

*Reason he opens the app:* He has just come out of the heart lecture and has ten minutes before the next class. He wants to add the details from the board and put the textbook diagram photo on the right area so he can see it on the map. Still touch only on the phone.

11. **T-2.1** Leaves the app (closes the tab/switches away) and opens Foristo again; opens `Serce - egzamin`. (In the lab, close/reload the phone page to act out leaving and coming back.)
    - **Expected:** The project opens with the four areas in exactly the same quadrants and colors as `tomasz-scene1-phone.png`; labels are intact.
12. **T-2.2** Adds three details inside `Prawy przedsionek`, in this order: `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa`.
    - **Expected:** Exactly these three child cards are visible under/inside `Prawy przedsionek`, in that order, with the Polish characters `ż`, `ł`, `ó`, `ń` correct. The area card itself keeps its upper-left place and blue fill.
13. **T-2.3** Adds three details inside `Prawa komora`, in this order: `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa`.
    - **Expected:** Exactly these three cards under `Prawa komora`, in order, with `ó`, `ł`, `ę` correct; the area keeps its lower-left place and green fill.
14. **T-2.4** Adds details inside `Lewy przedsionek`: `żyły płucne`, `foramen ovale`, then starts typing `valva bicuspidalis`, changes his mind (the textbook uses the other name) and edits that card to `valva mitralis`.
    - **Expected:** `Lewy przedsionek` contains exactly `żyły płucne`, `foramen ovale`, `valva mitralis` in that order; `valva bicuspidalis` is gone; Latin spelling is exact. The area keeps its upper-right place and red fill.
15. **T-2.5** Adds three details inside `Lewa komora`, in this order: `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca`.
    - **Expected:** Exactly these three cards under `Lewa komora`, in order, with `ę`, `ń`, `ą` correct; the area keeps its lower-right place and orange fill.
16. **T-2.6** Opens the details for `Lewy przedsionek` and adds the photo `docs/persona-testing/lab/work/tomasz-files/foto-serce-z-podrecznika.jpg` with description `Schemat serca z podręcznika (ryc. 4.2)`.
    - **Expected:** The upload finishes with no error; the details show a preview of the heart diagram photo; the change is saved (no pending/uploading state).
17. **T-2.7** Makes the photo visible on the map itself, on the `Lewy przedsionek` card, not only inside its details.
    - **Expected:** The red `Lewy przedsionek` card on the canvas shows a thumbnail of the heart diagram photo; all four areas are still in their quadrants with their exact colors.
18. **T-2.8** Pans/zooms to see the whole page and takes screenshot `tomasz-scene2-phone.png`; records the quadrant, fill hex and children of each area.
    - **Expected:** The screenshot shows four areas in the same quadrants and colors as scene 1, each area has exactly its three children (12 children total), and the photo thumbnail is visible on `Lewy przedsionek`; none of the four main areas moved to a different quadrant or changed color.

### Scene 3 — 15:45, tram 8 going home, 15-minute stretch

*Reason he opens the app:* This is the actual revision. He wants to test himself on each chamber by hiding what is inside it, saying the details from memory, and only then checking. Touch only on the phone.

19. **T-3.1** Leaves/reopens the phone app and opens `Serce - egzamin`.
    - **Expected:** The map is open with four colored areas in the same quadrants, 12 children, and the photo thumbnail on `Lewy przedsionek`; everything is reachable by touch pans/zooms.
20. **T-3.2** Hides the contents of `Prawy przedsionek`; before revealing, says aloud from memory what was inside it (tester records what he says); then reveals it and checks. Takes screenshot of the hidden state if anything looks wrong.
    - **Expected:** While hidden, the map shows `Prawy przedsionek` but not its three children, and shows that 3 ideas are hidden (or an equivalent clear hidden count); the other three areas stay put. After revealing, the original three children return in their original order/positions, and the area keeps its upper-left place and blue fill. Record recall: how many of the 3 he named before checking.
21. **T-3.3** Hides the contents of `Prawa komora`, recalls aloud, reveals and checks.
    - **Expected:** Same behavior: only the area remains visible while hidden with a hidden count of 3; after revealing, `zastawka trójdzielna`, `zastawka pnia płucnego`, `przegroda międzykomorowa` return in that order; area stays lower-left and green. Record recall out of 3.
22. **T-3.4** Hides the contents of `Lewy przedsionek`, recalls aloud its details and the photo, reveals and checks.
    - **Expected:** While hidden, its three children are hidden and the hidden count is 3, but the photo thumbnail on the `Lewy przedsionek` card remains visible; after revealing, all three children are back in order and the area stays upper-right and red. Record recall out of 3 (and whether he remembered the photo).
23. **T-3.5** Hides the contents of `Lewa komora`, recalls aloud, reveals and checks.
    - **Expected:** Same behavior: hidden count 3, then `zastawka aortalna`, `mięsień sercowy`, `aorta wstępująca` back in order; area stays lower-right and orange. Record recall out of 3.
24. **T-3.6** Leaves every area expanded so the whole page can be seen; takes screenshot `tomasz-scene3-phone.png`; checks the four areas are in the same quadrants and colors as scene 1 and scene 2, with all 12 children and the photo visible.
    - **Expected:** All four areas are expanded with 3 children each; quadrants and fill hex match scene 2 exactly; photo thumbnail still visible on `Lewy przedsionek`; nothing was left hidden or moved.

### Scene 4 — 18:25, kitchen table at home, shared laptop

*Reason he opens the app:* The family laptop is free for a little while. He wants to see the same map on a bigger screen, check that it is exactly the page he built on the phone, and add five words from today's lecture. On the laptop he uses the mouse and keyboard normally.

25. **T-4.1** On `laptop`, signs in with the same account (`tomasz.zielinski` / `Anatomia2027!`).
    - **Expected:** Sign-in succeeds; the project list contains `Serce - egzamin`; no new project is created and no AI setup is requested.
26. **T-4.2** Opens `Serce - egzamin` and compares it with the phone screenshots (`tomasz-scene1-phone.png`, `tomasz-scene2-phone.png`, `tomasz-scene3-phone.png`). For each of the four areas he records: which side/quadrant of the centre it is on, its order relative to the other branches, its fill hex, and whether the photo thumbnail is on `Lewy przedsionek`.
    - **Expected:** All four areas are on the same sides/quadrants and in the same relative order as on the phone; their fill hex values are exactly `#2563EB`, `#16A34A`, `#DC2626`, `#EA580C` on the matching areas; all 12 children are present with exact Polish/Latin spelling; the photo thumbnail is visible on `Lewy przedsionek`. The page is recognizably the same layout, not a different arrangement.
27. **T-4.3** Adds five new words under `Lewa komora`, in this order: `tachykardia`, `bradykardia`, `szmer`, `tętno`, `præcordia`.
    - **Expected:** Five new child cards appear under `Lewa komora` in that exact order with `ę` in `tętno` and the single character `æ` in `præcordia`; the original three children under `Lewa komora` and all other areas' children are unchanged; the four main areas remain in the same quadrants/order and keep their exact colors.
28. **T-4.4** Waits until the laptop shows the changes are saved.
    - **Expected:** The map shows a saved state (no pending save, no retry needed); all five words are still visible.
29. **T-4.5** Takes screenshot `tomasz-scene4-laptop.png` and records the four areas' quadrants, relative order, fill hex, number of children (8 under `Lewa komora`, 17 total) and photo visibility.
    - **Expected:** Compared with the phone screenshots, all four areas still match on side/quadrant/relative order and exact fill hex (8/8 attributes); `Lewa komora` has its original three children followed by the five new words; total children 17; photo thumbnail visible on `Lewy przedsionek`; no area moved because of the additions.

### Scene 5 — 19:05, his room, back on the phone

*Reason he opens the app:* He picks up his phone after dinner to see whether the laptop work is on the same page he studies from. Touch only on the phone.

30. **T-5.1** Leaves and reopens the app on the phone (close the tab/reload in the lab to act out returning to the phone) and opens `Serce - egzamin`.
    - **Expected:** The project opens without asking to set anything up; it shows the five new words under `Lewa komora`, the original 12 children, the photo thumbnail on `Lewy przedsionek`, and the four colored areas.
31. **T-5.2** Compares the phone with the screenshots before the laptop (`tomasz-scene3-phone.png`) and on the laptop (`tomasz-scene4-laptop.png`). For each of the four areas he checks side/quadrant, relative order, and exact fill hex.
    - **Expected:** All four areas are in the same quadrants/relative order with the same fill hex (`#2563EB`, `#16A34A`, `#DC2626`, `#EA580C`) as before the laptop and as on the laptop; no area moved or changed color; photo thumbnail still on `Lewy przedsionek`.
32. **T-5.3** Reads through the labels to be sure the laptop did not spoil any characters: `tachykardia`, `bradykardia`, `szmer`, `tętno`, `præcordia` under `Lewa komora`, and `żyła główna górna`, `zatoka wieńcowa`, `zastawka trójdzielna`, `przegroda międzykomorowa`, `żyły płucne`, `mięsień sercowy`, `aorta wstępująca`, `foramen ovale`, `valva mitralis` in their places.
    - **Expected:** Every label appears exactly as typed, with all Polish and Latin characters (`ż`, `ł`, `ó`, `ń`, `ę`, `ą`, `æ`) rendered correctly; no missing letters, boxes, or mojibake; all 17 children are present exactly once.
33. **T-5.4** Takes screenshot `tomasz-scene5-phone.png`; checks the app is not still saving and puts the phone away for later.
    - **Expected:** Saved state shown, no pending changes; screenshot matches the scene 4 layout (same quadrants/order/colors, 5 new words, photo visible).

### Scene 6 — 20:10, tram 24 through the tunnel, no signal

*Reason he opens the app:* He is on the way to Marta's study group and the tram enters a long tunnel with no signal for about four minutes. He wants to use the time for one more self-test and to add one word he remembered from the lecture. Touch only on the phone.

34. **T-6.1** As the tram enters the tunnel, the signal drops. He closes the app/tab and opens Foristo again to study. (In the lab: put the phone browser offline, then close/reload the phone page to act out leaving and opening the app with no signal.)
    - **Expected:** With no signal, the map `Serce - egzamin` opens on the phone and shows the four colored areas, the 12+5 children, and the photo thumbnail on `Lewy przedsionek`; he does not need signal to look at his page. Record how many attempts it took (1 or 2) and whether the page opened.
35. **T-6.2** Still with no signal, hides the contents of `Prawy przedsionek`, says its three details aloud, then reveals and checks.
    - **Expected:** With no signal, hiding/revealing works locally: only the area remains with hidden count 3 while collapsed, then `żyła główna górna`, `żyła główna dolna`, `zatoka wieńcowa` come back in order; area stays upper-left and blue. Record recall out of 3.
36. **T-6.3** Still with no signal, hides the contents of `Lewy przedsionek`, recalls its three details and the photo, reveals and checks.
    - **Expected:** With no signal, children hide with hidden count 3 while the photo thumbnail remains on the card; after reveal, `żyły płucne`, `foramen ovale`, `valva mitralis` are back in order; area stays upper-right and red. Record recall out of 3.
37. **T-6.4** Still with no signal, adds one word under `Lewa komora`: first types `dusznosc`, corrects it to `duszność` (with `ś` and `ć`) after `præcordia`.
    - **Expected:** `duszność` appears as the last child under `Lewa komora` and remains visible while panning/selecting. It does not disappear; if it cannot be saved yet, the app clearly shows it is not saved/offline rather than silently showing “saved”.
38. **T-6.5** The tram leaves the tunnel and the signal returns (in the lab: put the phone browser back online). He waits for the app to catch up; if it explicitly asks to retry saving, he taps retry once.
    - **Expected:** `duszność` is saved without retyping or re-adding it; no error remains; it is not duplicated. Record whether it saved automatically or needed the one retry.
39. **T-6.6** Closes and reopens the app with signal back, opens `Serce - egzamin`, and checks the page one last time: four areas' quadrants/order/colors, 18 children total (3 + 3 + 3 + 9), photo on `Lewy przedsionek`, all Polish/Latin characters including `duszność`, no duplicates. Takes final screenshot `tomasz-scene6-phone.png`.
    - **Expected:** All four areas are in the same quadrants and colors as scene 1 (`#2563EB` upper-left, `#16A34A` lower-left, `#DC2626` upper-right, `#EA580C` lower-right); all 18 children are present exactly once in their order; `duszność` and `præcordia` are spelled exactly; photo thumbnail visible; no area moved and no word was lost.

## Persona limits

- **Touch only on the phone (scenes 1–3, 5–6):** Every action is a finger tap, long-press, drag or pinch. No mouse clicks, hover, right-click, or physical keyboard shortcuts (no `Ctrl+K`, `Ctrl+C`, `?`, etc.). Typing text into a field with the on-screen keyboard/input method is allowed. If a task can only be done on the phone with a mouse or keyboard, count it as failed for the phone; he does not fetch the laptop to finish a phone scene. On the laptop (scene 4) mouse, right-click and keyboard are allowed.
- **Wrong turns and giving up:** A wrong turn is a tap/action that does not move the current step forward or opens the wrong panel/screen. If he makes 3 wrong turns on one step, or makes no progress for 90 seconds, he gives up on that step and stops the scene (record it, then carry on out of character for later steps as the runner brief says). He does not hunt through unrelated features or menus for more than that.
- **Layout and color are memory:** If any of the four areas is in a different quadrant/relative order or has a different visible fill color after reopening, going from phone to laptop or back, hiding/revealing, or adding new ideas, he treats the page as destroyed for revision: record a failure and do not drag it back into place. He does not accept “close enough” colors; the hex must match the recorded value.
- **Self-quiz honesty:** Before revealing a hidden branch he says the contents aloud without peeking (no zooming/panning into hidden hints). If a collapsed branch still shows its children or their labels, the hiding step has failed. He records what he actually remembered, not what he saw afterwards.
- **Tunnel:** With no signal he tries to open the map at most twice. If a word he typed disappears, he retypes it at most once; a second loss ends the scene.
- **What he ignores:** AI/Lena, comments, tasks and dates, long notes, templates, themes, exports and printing. The tester must not use them as a workaround.

## What to measure

1. **Phone build (scene 1):** Seconds (or action count) from creating the project to the `tomasz-scene1-phone.png` screenshot; number of wrong turns; whether all work was done by touch without keyboard shortcuts.
2. **Recall scores:** Scene 3: how many of the 12 children (3 per area) he named before checking, plus whether he remembered the photo on `Lewy przedsionek`. Scene 6: how many of the 6 children (3 + 3) he recalled offline. Also time/taps to hide and reveal each branch.
3. **Exact layout and color comparison:** For each of the four areas record quadrant/side, relative sibling order and fill hex at every checkpoint: scene 1 baseline, scene 2 after children/photo, scene 3 after quiz, scene 4 laptop, scene 5 phone after laptop, scene 6 after tunnel. Report how many of the 8 attributes (4 areas × 2: quadrant/order and fill hex) match the scene 1 baseline at each of the 5 later checkpoints (target 8/8 each, 40/40 total); count unrequested moves/color changes (target 0) and times he had to drag something back (target 0).
4. **Text fidelity:** Out of 23 labels (project, 4 areas, 12 first children, 5 laptop words, 1 offline word), count exact matches; specifically count the 12 labels containing non-ASCII characters (`ż`, `ł`, `ó`, `ń`, `ę`, `ą`, `ś`, `ć`, `æ`) that display correctly on both devices and after offline sync (target 12/12, 0 mojibake/missing characters).
5. **Offline tunnel (scene 6):** Attempts to open the map offline; which offline actions worked (open, hide, reveal, add word); whether `duszność` survived signal return and reload; whether saving was automatic or needed one retry; number of retyped/lost words.
6. **Phone parity:** Number of steps that needed the laptop to compensate for the phone (target 0); number of capabilities noticed on laptop but not reachable on phone (list them).

## Coverage

| Goal | Scenes | Notes |
| --- | --- | --- |
| 1. Make a study map of the heart with four areas, each in its own color, on the phone | **Scene 1** (T-1.1–T-1.10) | Four colored areas built and arranged by touch; layout/colors checked again in scenes 2–6. |
| 2. Add a photo of a diagram to one of the areas so it is visible on the map | **Scene 2** (T-2.6–T-2.8) | Photo added to `Lewy przedsionek` and checked on the map; visibility checked in scenes 3, 4, 5 and 6. |
| 3. Test yourself: hide what is inside each area, recall it, then check | **Scene 3** (T-3.2–T-3.6); **Scene 6** (T-6.2–T-6.3) | All four areas hidden/recalled/checked online; two areas also hidden/recalled/checked offline in the tunnel. |
| 4. Open the same map on the laptop, add five words, go back to the phone; everything where it was | **Scene 4** (T-4.1–T-4.5) and **Scene 5** (T-5.1–T-5.4) | Exact positions/colors compared phone → laptop → phone; five words added on laptop and verified on phone; scene 6 confirms nothing was lost after the tunnel. |
