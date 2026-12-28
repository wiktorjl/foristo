# Lucia, the catcher — test report

## Verdict

Lucia would keep using Foristo: importing her Apple Notes, capturing `Rossi gate 4471` in 17 taps, autosaving, searching `gate`, and recovering a part number typed offline and closed immediately all worked with one thumb. The gaps that matter to her are no dictation control where she writes (the Voice control is only in map idea details and needs a transcription endpoint), no way to enlarge the fuse-box photo anywhere, and raw Markdown appearing when she adds a photo to a new note. The leave prompt on closing an unsaved offline note is a lab-Chromium behaviour, not real iPhone Safari, and the text survived every close in this test.

**Passed: 19 · Partly: 3 · Failed: 2 · Not tested: 2**

## The day as it happened

### Scene 1 — 07:35, van outside Galli Elettrica

Lucia opened the app for the first time and made her account (`lucia` / `ladder-4471`). She landed in a signed-in workspace that already had a small starter project. Looking for a way to bring in her Apple Notes text, she checked the Notes list, Settings and a note's actions menu before finding **Projects → Import project**. The import dialog did not mention plain text, but her `.txt` file was accepted and the preview showed `apple-notes-export` with **31 ideas** before she confirmed. After importing, the project was named `apple-notes-export`, and the Notes list showed all 30 lines as separate readable notes, including `Bianchi apartment block gate 0930` and `Galli Elettrica opens 7:30`. Searching `Conti` found three notes and she read `Conti side gate code 8820` in full; clearing the search brought her notes back; searching `Galli` found `Galli Elettrica opens 7:30`. The whole scene took a few exploratory taps, but nothing blocked her.

### Scene 2 — 08:05, Rossi house gate

She closed the page and reopened it in the same profile. The app opened straight onto her last note rather than the notes list. From there she needed **Show notes list** (tap 1) and **New note** (tap 2), and the cursor was already in the title field. She typed `Rossi gate 4471` with 15 character taps, saw **Saved** with no save tap, and later edited the title in place to `Rossi gate code 4471`; it autosaved again. This met the five-second target exactly: 2 setup taps and 17 total taps.

### Scene 3 — 09:20, Bianchi basement

After reopening the page she started a new note in 2 taps and typed `Bianchi fuse box` (16 characters). She added `fuse-box.jpg` with **Insert image** (1 tap plus the file picker). Because new notes open in **Source** view by default, the photo initially appeared as raw Markdown (`![fuse-box](turbo-asset://asset_…)`) rather than as a picture; she tapped the book icon (**Reading**) to see the photo. She then tapped **Live preview** (pencil) and the body editor to add `replace the thrid one`, backspaced the typo and retyped so the caption read exactly `replace the third one`. The image stayed in the same note and the status said **Saved**. She opened an old Conti note, went back through the notes list to `Bianchi fuse box`, and found both the photo and the corrected caption together. Tapping the photo twice (normal tap and a touchscreen tap at its centre) did nothing: no larger view opened. The photo stayed 350 × 262.5 px in the reading view. After the day I also opened `Bianchi fuse box` from the mind map's idea details: its Notes tab showed the same photo at 358 × 268.5 px, tapping it again did nothing, and its Files tab listed no image attachments. The photo cannot be enlarged in either place.

### Scene 4 — 10:10, Bianchi basement, dirty hands

She opened a new note in 2 taps; the cursor was ready in the title. Looking for speech input, she saw only **Insert image** and **AI assistant** in the note toolbar, and the floating **Lena** project-chat button. She tapped **AI assistant** once. Its panel said “Choose a model and add its key before asking AI” and offered **Set up AI models**; there was no microphone or dictation control. She did not configure anything or type the reminder, and gave up on it as instructed. Out of character afterwards I checked the map's idea details on `Bianchi fuse box`: it does have an **Add voice note** button, but tapping it shows “Configure Voice transcription with a transcription endpoint before recording.” with **Configure transcription**; it is not in Notes view and still requires technical setup. Screenshot: ![AI assistant panel asking for model and key, with no microphone](images/lucia-voice-missing.png)

### Scene 5 — 11:30, Ferretti basement stairwell

*Note: Scenes 5 and 6 were run twice. The first run's close-dialog check crashed the early lab and lost the browser profile, so after the lab was fixed the whole sequence from sign-in through L-6.3 was rerun cleanly in the same browser profile, plus two extra offline variants below.*

In the rerun she signed in, opened Notes view and started a new note (Show notes list, New note; cursor ready in the title). She put the lab offline and typed `Schneider A9F54116` (18 characters). Every character stayed visible. The status went from **Saving…** to **Offline · retrying**, and a banner said “Some changes aren't saved yet. Foristo keeps trying. Keep this tab open, or retry now.” with **Retry saving**. Total taps for this capture: 20 (2 setup + 18 characters); no save tap was needed.

Still offline, she closed the page with `close({ runBeforeUnload: true })`. The lab reported `browser dialog accepted` (Chromium showed a leave-site dialog), so the close was not silent in Chromium. On a real iPhone's Safari, putting an app away does not show a leave-site dialog; that is a limit of this Chromium lab, not a behaviour Lucia would see on her phone. The lab accepted the dialog and the same browser profile stayed intact.

Two extra variants were also run to test the text's survival:
- **Variant 2 (`Hager MBN116`), offline before pressing New note:** she went offline while the notes list was open, then tapped **New note**. The title field still appeared and accepted `Hager MBN116` (12 characters). The app showed **Saving…**, then a toast “Could not reach server. Please try again in a moment.”, **Offline · retrying** and the same keep-this-tab-open banner. She closed the page offline the same way; the lab again reported `browser dialog accepted`.
- **Variant 3 (`Siemens 5SL6116-7`), immediate close:** she started a new note online, went offline, typed the 17 characters in 48 ms and closed the page with 0 ms to spare after the last character (well under half a second). The lab again reported `browser dialog accepted`.

### Scene 6 — 12:25, back in the van above ground

In the same browser context she turned the network back on and opened a new page at the app address. She was still signed in as `lucia` in the same `apple-notes-export` project. The open note already showed the full title `Schneider A9F54116` with status **Saved**, with no recovery notice or draft prompt. In the notes list the note was present; searching `Schneider` showed both the recovered `Schneider A9F54116` and the old imported `Schneider A9F54116 16A`. After waiting 16 seconds, the note and search result were still there. She edited the recovered note to `Ferretti Schneider A9F54116`; it showed **Saved**, and leaving for the old note and reopening it kept the new text.

The two extra offline variants behaved the same way after reopening:
- **Variant 2:** the open note showed `Hager MBN116` with **Saved**; it was in the notes list, search `Hager` returned it, no recovery notice appeared, and it was still there after 16 seconds.
- **Variant 3:** the open note showed `Siemens 5SL6116-7` with **Saved**; it was in the notes list, search `Siemens` returned it, no recovery notice appeared, and it was still there after 16 seconds.

No retyping was needed in any of the three variants. Screenshot evidence of the recovered Schneider note in search after 16 seconds: ![Search for Schneider showing the recovered exact note and the older 16A note](images/lucia-offline-recovered.png)

### Scene 7 — 08:00 three weeks later, outside the Rossi gate

She closed the page at the end of Scene 6 and opened a new page in the same browser profile. She was still signed in as Lucia, with the same project and notes. She opened the notes list and searched `gate`: **7 results** appeared — `Rossi gate code 4471` plus the six old notes containing `gate`:

- `Bianchi apartment block gate 0930`
- `Conti side gate code 8820`
- `Ferretti garage gate remote in van`
- `old garage gate code 5510`
- `Via Verdi gate sticks, lift handle`
- `Neri gate bell not working`

Each result showed its full text. She tapped `Conti side gate code 8820` by mistake, saw it was the wrong note, and tapped **Show notes list** to go back. `gate` was still in the search box and the same 7 results were there without retyping. She then tapped `Rossi gate code 4471` and read `4471` clearly in the title. Total from opening the app in Scene 7 to seeing `4471`: **9 taps** including the wrong result, the back tap and the four typed characters (7 taps without the wrong-result detour).

Finally she searched `third`: the one result was `Bianchi fuse box` (with the caption visible in its snippet). Opening it showed the note in Reading view with the fuse-box photo and `replace the third one` together. Tapping the photo still did nothing; there was no larger image.

## Results

| Step | Result | What was actually observed |
| --- | --- | --- |
| L-1.1 Make an account and get in | Pass | Created account `lucia` / `ladder-4471`; reached signed-in workspace (with starter project); no technical setup. |
| L-1.2 Bring in her Apple Notes export | Pass | Found import under Projects → Import project; tapped Choose file and picked `apple-notes-export.txt`; preview shown before import. |
| L-1.3 Check the pile arrived whole | Pass | Preview showed `apple-notes-export` and **31 ideas**; `Bianchi apartment block gate 0930` and `Galli Elettrica opens 7:30` were readable and intact. |
| L-1.4 Confirm the import and look at her notes | Pass | Import finished with notification; 30 notes appeared separately and readably in the Notes list; no folders needed. |
| L-1.5 Find two old notes the way she would | Pass | Search `Conti` → 3 results, opened `Conti side gate code 8820`; cleared search; search `Galli` → 2 results, opened `Galli Elettrica opens 7:30`. |
| L-2.1 Write down the gate code in five seconds | Pass | 2 setup taps (Show notes list, New note) to focused title; typed 15 characters; total 17 taps; Saved with no save tap; no place/name prompt. |
| L-2.2 Put the phone away and take it out again | Pass | Reopened page in same profile; landed directly on the Rossi note with `Rossi gate 4471` visible in the title, no search needed. |
| L-2.3 Change her mind about the wording | Pass | Tapped title, edited in place to `Rossi gate code 4471`; status **Saved** automatically, no confirmation tap. |
| L-3.1 Start a note for this job | Pass | 2 setup taps to focused title; typed `Bianchi fuse box` (16 chars); note created and saved; no place question. |
| L-3.2 Add the photo she just took | Partly | 1 app tap (Insert image) + file choice inserted the photo; in default Source view it showed as raw `![fuse-box](turbo-asset://…)`; after one tap on Reading the 1600×1200 photo was visible. |
| L-3.3 Write what to do, and fix a thumb slip | Pass | Added `replace the thrid one`, corrected to `replace the third one` in Live preview; photo remained; status **Saved** automatically. |
| L-3.4 Leave and come back | Pass | Opened old Conti note, returned from Notes list; `Bianchi fuse box` showed the photo and `replace the third one` together. |
| L-3.5 Check she can tell which breaker | Fail | Tapped photo twice in Notes Reading view: no larger view, image stayed 350 × 262.5 px. Also checked idea details on the map: photo shown at 358 × 268.5 px, tapping did nothing; Files tab had no image attachment. |
| L-4.1 Say the reminder instead of typing it | Fail | 2 taps to focused title; only speech-related control in Notes view was AI assistant (1 tap); panel demanded a model/key, no microphone. Voice exists only in map idea details and its dialog requires a configured transcription endpoint. |
| L-4.2 Stop speaking and get the words | Not tested | Could not start recording in L-4.1. |
| L-4.3 Keep the reminder and check it is saved | Not tested | No dictated reminder existed to keep or search. |
| L-5.1 Type a part number while the signal is gone | Pass | 2 setup taps; offline; typed all 18 chars of `Schneider A9F54116` (20 taps total); all stayed visible; status **Offline · retrying**; no save tap. |
| L-5.2 Close the browser without waiting | Partly | Lab Chromium reported `browser dialog accepted` on close (leave-site dialog); real iPhone Safari does not show this. In the same profile the text was kept and restored in all three variants; no retyping needed. |
| L-6.1 Turn the signal back on and reopen the app | Pass | Online mode on; reopened in same context; still signed in as Lucia with the same project and notes. |
| L-6.2 Find the part number note | Pass | Open note already showed `Schneider A9F54116` Saved; present in notes list and search `Schneider`; no recovery notice needed; still present after 16 s. Variants `Hager MBN116` and `Siemens 5SL6116-7` also recovered fully. |
| L-6.3 Add the job name and check it saves | Pass | Edited the recovered note to `Ferretti Schneider A9F54116`; status **Saved**; left for the old note and reopened it; text persisted. |
| L-7.1 Open the app again after three weeks | Pass | New page in same profile after closing Scene 6; still signed in as Lucia with the same project and notes present. |
| L-7.2 Search the one word she remembers | Pass | Search `gate` returned 7 results: Rossi plus all six old gate notes; each showed enough text to distinguish it. |
| L-7.3 Tap the wrong result first | Pass | Opened `Conti side gate code 8820`; went back via Show notes list; `gate` stayed in search and the same 7 results returned without retyping. |
| L-7.4 Open the Rossi note and read the code | Pass | Opened `Rossi gate code 4471`; `4471` visible and readable in the title. |
| L-7.5 Check the Bianchi breaker note too | Partly | Search `third` found `Bianchi fuse box`; opened with photo and `replace the third one` visible; tapping photo still did not open a larger image. |

## Findings

### 1. No dictation control where Lucia writes notes — Missing feature, High

- **Steps to reproduce:** Open Notes view → New note. Look at the note toolbar; only Insert image, AI assistant, Move note and Delete note are present. Tap **AI assistant**.
- **Expected:** A voice/dictation control reachable in at most 2 taps from where she is writing, able to start speaking without technical setup.
- **Observed:** No microphone or dictation button exists in Notes view. AI assistant opened a panel saying “Choose a model and add its key before asking AI” with **Set up AI models**, requiring configuration. The persona did not configure a service and abandoned the reminder. Out-of-character check on the map's idea details found an **Add voice note** button there, but tapping it showed “Configure Voice transcription with a transcription endpoint before recording.” and **Configure transcription**; it is still technical setup and not where she writes.
- **Evidence:** L-4.1; `images/lucia-voice-missing.png`. Source check: `VoiceNoteDialog` is wired only into `NodeDetailPanel` (mind-map idea detail) as “Add voice note”, not into the notes toolbar.
- **Why it hurts:** Goal 3 is completely unavailable in the short-note workflow she uses, and the only nearby control asks for technical setup.

### 2. The fuse-box photo cannot be enlarged anywhere — Missing feature, Medium

- **Steps to reproduce:** Open `Bianchi fuse box` in Notes Reading view and tap the photo (tried twice including a centre touchscreen tap). Also open the idea's detail view from the mind map, Notes tab, and tap the photo.
- **Expected:** The photo opens large enough to see the row of 8 numbered breakers and the scorched third one from the left.
- **Observed:** No dialog, overlay or zoom appeared in Notes view; the image stayed 350 × 262.5 px. In idea details the Notes tab image was 358 × 268.5 px and a tap again did nothing; the Files tab listed no image attachments. The reading-view `<img class="md-image">` source has no click or lightbox handler.
- **Evidence:** L-3.5 and L-7.5; `images/lucia-photo-details.png` shows the idea-details view with the photo at card size after tapping.
- **Why it hurts:** In a dim basement she needs to confirm the scorched breaker; the photo is visible but small, and there is no way to enlarge it in either notes or idea details.

### 3. New notes open in Source view, so an inserted photo shows as Markdown text — Hard to use, Medium

- **Steps to reproduce:** New note → Insert image → choose `fuse-box.jpg`.
- **Expected:** The photo appears in the note, clearly visible as the photo she took.
- **Observed:** The note stayed in **Source** view and displayed `![fuse-box](turbo-asset://asset_52d6f09b0e69240a2eb353d7c54a8c4c)` as text; only after tapping **Reading** did the picture appear. To add the caption she then had to switch to **Live preview**. Source check: default `newNoteView` is `'source'` in `src/utils/uiSettings.mjs`.
- **Evidence:** L-3.2 and start of L-3.3.
- **Why it hurts:** Lucia has never made a mind map and does not know Markdown; raw asset markup looks like the photo failed to attach, and she has to discover view icons.

### 4. Import is buried and its format label omits plain text — Hard to use, Low

- **Steps to reproduce:** In a fresh workspace, look in Notes view and Settings for import; then open Projects → Import project.
- **Expected:** An obvious way to bring in a plain-text notes export.
- **Observed:** Import was only under the Projects menu (took dead-end checks of Settings and a note actions menu first). The dialog text lists “Xmind, Markdown, FreeMind, Freeplane, MindManager or OPML file” and does not mention plain text, even though `apple-notes-export.txt` was accepted and previewed correctly as a 31-idea outline.
- **Evidence:** L-1.2.
- **Why it hurts:** It adds unnecessary hunting on first use and could make someone with a plain `.txt` export assume it is not supported.

### 5. Chromium leave-site prompt when closing an unsaved offline note — Hard to use (lab-only), Low

- **Steps to reproduce:** On a new note while offline, type text and close the page with `runBeforeUnload`.
- **Expected:** Closing is silent; no warning that text will be discarded.
- **Observed:** Each close in the Chromium lab reported `browser dialog accepted` (a leave-site dialog). The text was not lost: in all three variants the exact title came back as **Saved** in the same profile after going online and opening a new page, with no retyping. Source check confirms a standard `beforeunload` warning whenever saves are pending (`useWorkspacePersistence.js`), but the browser dialog is Chromium behaviour and does not appear when putting an app away on a real iPhone's Safari.
- **Evidence:** L-5.2 and the three offline variants in Scene 6.
- **Why it hurts:** Low: in the lab it interrupts closing, but the text survived every time, and the persona's real iPhone would not show the dialog.

## What worked well

- **First-use account creation** was short and landed straight in a usable workspace; no email or technical details.
- **Import preview** was honest: it showed `apple-notes-export`, the count **31 ideas**, and her exact note text before anything was imported, and the final notes list had all 30 notes separate and readable.
- **Quick capture** met the five-second budget exactly: 2 setup taps to a focused title and 17 total taps for `Rossi gate 4471`, with **Saved** appearing without any confirmation tap. The same 2-tap path worked for the other new notes.
- **Autosave** worked for title edits and caption edits; no save button was needed, and the typo correction kept the attached photo.
- **Search** was simple and useful: `Conti`, `Galli`, `gate` and `third` all found the expected notes; `gate` returned exactly 7 identifiable results, and going back preserved the query and results.
- **Offline drafting and recovery** were excellent: whether the note was created before going offline, created while offline, or closed immediately after the last character, all typed characters were visible while offline and the exact text was restored and saved after reconnecting, with no retyping and no recovery prompt.
- **Account and data survived** page closes/reopens and the server kept all notes.

## Measurements

- **Taps per capture**

  | Capture | Taps from app appearing to cursor ready | Total taps including typed characters | Tap needed after last character to save | Prompts before writing |
  | --- | --- | --- | --- | --- |
  | Gate code `Rossi gate 4471` (L-2.1) | 2 (Show notes list, New note) | 17 (2 + 15 chars) — target ≤2 setup and ≤17 total **met** | 0 | 0 |
  | Fuse-box note `Bianchi fuse box` (L-3.1/L-3.2) | 2 (Show notes list, New note) | 18 for title (2 + 16 chars); photo added with 1 app tap (+ file picker) and 1 extra Reading tap to see it | 0 | 0 |
  | Dictated reminder (L-4.1) | 2 to cursor; 1 more tap to AI assistant | No recording control reached; 0 characters typed by hand | N/A (step failed) | 0 before typing; 1 setup screen for speech |
  | Offline part number `Schneider A9F54116` (L-5.1) | 2 (Show notes list, New note) | 20 (2 + 18 chars) | 0 | 0 |

- **Prompts before writing:** 0 dialogs/questions asking for a name, place, folder or template in all four captures.
- **Dictation cost:** 2 taps to focused title + 1 tap to AI assistant before stuck; 0 taps reached a recording start; 1 setup screen shown (AI model panel demanding a model and key); 0 characters typed by hand. In idea details later, the Voice button led to another setup screen demanding a transcription endpoint.
- **Offline survival (three variants, same browser profile)**

  | Variant | Typed chars before closing | Status/notice while offline | Close check | Found after reopening online | After waiting 16 s | Retyping |
  | --- | --- | --- | --- | --- | --- | --- |
  | 1: `Schneider A9F54116`, New note started online | 18 | `Offline · retrying`; keep-tab-open banner + Retry saving | `browser dialog accepted` | Open note showed exact title **Saved**; list yes; search `Schneider` showed exact note + old `16A`; no recovery notice | Still present | 0 |
  | 2: `Hager MBN116`, offline BEFORE pressing New note | 12 | `Saving…`; toast “Could not reach server. Please try again in a moment.”; `Offline · retrying` + banner | `browser dialog accepted` | Open note showed exact title **Saved**; list yes; search `Hager` showed it; no recovery notice | Still present | 0 |
  | 3: `Siemens 5SL6116-7`, closed 0 ms after last char | 17 | Offline typing; closed immediately | `browser dialog accepted` | Open note showed exact title **Saved**; list yes; search `Siemens` showed it; no recovery notice | Still present | 0 |

  Characters typed before closing vs visible after reopening: **18 → 18** (variant 1), **12 → 12** (variant 2), **17 → 17** (variant 3). Taps to get the note back: **0** — the text was already in the open note when the new page loaded. No retyping in any variant.
- **Finding it later:** 9 taps from opening the app in Scene 7 to seeing `4471` including the wrong result and back (Show notes list 1, search field 1, `gate` 4 chars, wrong result 1, back 1, Rossi result 1); 7 taps without the wrong detour. Search results for `gate`: **7**. Wrong results opened: **1**. `gate` stayed in search after going back: **yes**. Taps to see the Bianchi photo and caption from the Rossi note: **9** (Show notes list 1, Clear search 1, search field 1, `third` 5 chars, result 1). Tapping the photo from idea details: 1 tap, no enlargement (image 358 × 268.5 px).
- **Wrong turns and dead ends, per scene**
  - Scene 1: 2 wrong turns (Settings, note actions) before finding Projects → Import project; first wrong turn: Settings. No dead ends.
  - Scene 2: 0 wrong turns; gate capture succeeded.
  - Scene 3: 1 wrong turn (default Source view made the inserted photo look like raw Markdown; switched to Reading to see it and Live preview to edit); 1 dead end (photo tap did not enlarge, in Notes and later in idea details). First wrong turn: raw Markdown in Source view.
  - Scene 4: 1 wrong turn (AI assistant led to model/key setup rather than dictation); goal 3 quit as instructed. First wrong turn: AI assistant.
  - Scene 5: 0 wrong turns; closing showed the lab-Chromium leave dialog but no text was lost.
  - Scene 6: 0 wrong turns; the recovered note was already open, listed and searchable; edit saved and persisted. No dead end.
  - Scene 7: 1 wrong result opened (`Conti side gate code 8820`, recovered by going back); 1 dead end (photo tap again). First wrong turn: the Conti result.

## Limits of this test

- **Scenes 5 and 6 were run twice.** The first run's scripted dialog check crashed the early lab and reset its browser profile, making the missing offline note inconclusive. After the lab was fixed (browser dialogs auto-accepted and reported, no custom handler), I signed in again and reran the whole sequence from L-5.1 through L-6.3 in one same-profile context, plus the offline-created and immediate-close variants. All Scene 5–6 results above are from that clean rerun.
- **Leave dialog is Chromium-only.** The lab is Chromium emulating an iPhone touch profile, not Safari. Chromium shows a leave-site `beforeunload` dialog when closing an unsaved offline page; a real iPhone's Safari does not show such dialogs when an app is put away. The finding is therefore rated Low because the text survived every close and the dialog does not occur on Lucia's actual phone.
- There was no visible on-screen keyboard, so typing speed and thumb ergonomics could not be judged; typed characters were counted as taps, but the actual physical effort and timing are not a person's. Typing speed in variant 3 was scripted (48 ms for 17 characters), not human speed.
- All actions used touch taps except during caption editing in L-3.3 my script sent one `Control+End` key to move the caret in the editor; a person would have tapped there. Backspace and typing were used as keys for the typo fix; in L-6.3 a scripted caret misplacement was corrected on screen before the final exact title was saved.
- No AI model, transcription service or web search was configured; the microphone beeps were never used because the persona could not reach a usable voice control in Notes view. The idea-details Voice check was out of character after the day.
- I did not scroll every row of the import preview tree; I verified the 31-idea count and the two requested sample lines, and later saw all 30 notes separately in the Notes list.
- The three-week gap was simulated only by closing and reopening the page in the same profile; I did not change the clock or database and did not run the optional server restart. I cannot judge visual beauty.
