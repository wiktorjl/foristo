# Renée, the planner — test report

## Verdict

Renée would keep Foristo for importing, notes, attachments and client PDFs, but she could not run the Summit from it today: there is no visible way to give an idea an owner, a due date or a status, and no task/date overview, so her Monday review and the Friday hand-off to the client are missing their core work. She would also be annoyed that the template copy drops her floor-plan image and contract attachment and leaves last year's "Progress: 50%" text in seven notes.

Passed: 12 · Partly passed: 6 · Failed: 16 · Not tested: 0 (34 steps total)

## The day as it happened

### Scene 1 — Importing last year's MindManager file (Monday 28 Dec, 08:35)

I created the `renee` account at the sign-in screen. The account landed on a pre-made project called "renee's First Mind Map" (3 ideas), not an empty workspace, and there were no templates. From Projects → Import project, I chose `harborline-summit-2026.mmap`. A preview appeared before import: heading 60 ideas, a scrollable outline of all six branches (Venue, Speakers, Catering, Travel, Budget, Programme), and a "Will be changed" note listing seven ideas whose labels, progress, dates and attributes would be put into their notes. It listed no ideas as left out. Import took a few seconds and opened the map with "Harborline Summit 2026" and all 60 ideas visible across six branches.

Checking the imports: "Main hall AV setup" showed the floor-plan thumbnail on the map and in Files, the exact AV note ("AV contractor: Rhône Scène. Screen 9m × 4m…" and "Load-in Monday 11 May 2026 from 14:00") and a readable/clickable "Venue floor plan" link to `https://palais-lumiere.example/floorplan`. "Sign caterer contract" had `caterer-contract-2026.pdf` attached; downloading it gave a one-page PDF headed "Harborline Summit 2026 — Catering Agreement" with Maison Bontemps and the €9,400 deposit, and the note still had 20 February 2026 signing and 12 March 2026 tasting. The keynote and flights notes were complete and ungarbled.

Then I looked for last year's task assignments. "Confirm venue holding dates" was empty in its detail view, with no owner, due date or status anywhere. "Confirm keynote fee" showed only "Progress: 50%" and "Duration: 2 hours" in its notes — no owner or due date. I looked at all tabs, More and right-click and found no task fields at all.

![Import preview before import: 60 ideas, outline and change note](images/renee-import-preview.png)

### Scene 2 — Turning last year's map into this year's plan (09:15)

I renamed the imported project through Projects → Rename, typing `Harborline 2026 — arhcive`, seeing the slip, deleting the last five letters and finishing `archive`. The top bar and project list showed exactly `Harborline 2026 — archive`. The archive still had its 60 ideas and 2026 notes, but no visible task state (only progress text in notes).

There was no Duplicate command in the project menus or right-click. I found "Save project as template", which offered "Clear task progress — Tasks in the template start as to do, without due dates", and warned that "2 attached files and images are left out, because files stay with their project." I saved a template and created a project from it named `Harborline Summit 2027`. It had 60 ideas and six branches, and the template automatically named the root "Harborline Summit 2027". However, "Main hall AV setup" had lost its floor-plan image and "Sign caterer contract" had lost its PDF attachment, exactly as warned. I downloaded both from the archive and re-uploaded them to the 2027 project (renaming the PDF back to `caterer-contract-2026.pdf`), so the 2027 project ended up with them. I also checked "Confirm keynote fee" and "Request AV quote": the old "Progress: 50%" and "Duration: …" text was still in their notes, despite Clear task progress.

I replaced the central note with the three given lines, switching to the other idea and back to confirm it saved. I replaced the "Hall contract & deposit" note with the new 2027 wording (including typing `20266`, deleting the extra 6 and noticing/fixing the remaining 6 to 7 before finishing), and verified the reading view showed 15 January 2027, 2 February 2027 and no 2026.

I closed the page (leaving for the call) and reopened it in the same browser session. It opened on `Harborline Summit 2027`; both notes, the re-uploaded image and contract were still there, the archive was listed, and the old "Progress: 50%" text was still present in the 2027 notes.

### Scene 3 — Assigning eight items (10:10)

For each of the eight ideas I opened its detail view as a person would (close the drawer when it covered a node on the right, click the node's detail button). The detail view only has Notes, Style, Files and Links; Style has an icon choice called "Task" but no owner, due date or status fields. The right-click menu and More menu have no task actions either. I checked all eight, one by one, timing each open. None could be given an owner, due date or status, and none showed one. After a page reload there were still zero assignments. The task/date overview does not exist anywhere in the toolbar, maps controls, Projects menu, Notes view, Settings or right-click menu.

![Idea detail for "Confirm venue holding dates": only Notes/Style/Files/Links, no owner, date or status](images/renee-task-detail.png)

### Scene 4 — Monday team review (11:00, meeting table)

I looked through the visible toolbar, the bottom map controls (Branch visibility, Layout, Commands), right-click, Projects menu, Notes view and Settings. There is no task or date overview. Per her quit rule I opened three ideas looking for dates and found no due dates or owner data to list. She would have needed a second list elsewhere; R-4.2–R-4.4 were abandoned as failed.

### Scene 5 — Client call changes a date (14:30)

I closed the page after Scene 4 and reopened it; `Harborline Summit 2027` returned with the archive still listed, but none of the eight task entries existed because Scene 3 could not be done. I added the client-call sentence to the bottom of "Sign caterer contract" notes in the normal Live preview editor; it saved with the old text intact. There is still no due-date or status/blocked control, so I could not change the date to 2027-01-08 or keep the status blocked, and there is no Monday list to recheck. After a reload the added note was still there; due date and blocked status do not exist. I closed the page for the evening.

### Scene 6 — Client PDF of Venue and Catering only (Friday 1 Jan 2027, 15:20)

After `lab.mjs restart-server renee` and reopening the page, `Harborline Summit 2027` opened with the client-call note, both re-uploaded files and the archive listed; the eight task assignments and the dated blocked status still did not exist.

To export only Venue and Catering, I right-clicked Venue → Select branch (14 ideas selected), then Shift-clicked Catering. Projects → Export image or PDF then offered "2 selected branches". Choosing PDF showed **26 ideas** — only Venue and Catering boxes appeared in the preview, with no central idea or note text and no other branches. With Theme Foristo Light, Background White, Paper A3, Orientation Landscape and Pages "Split over pages", the dialog reported **26 ideas · 2 pages, A3 landscape · 2 across, 1 down**, and the preview showed labelled pages 1 and 2, both with content. I downloaded it to `harborline-summit-2027-venue-catering.pdf` (710,686 bytes, 2 pages).

I rendered both pages of the downloaded PDF with Ghostscript at 120 dpi (1,984 × 1,403 px) and looked at them. Page 1 was the Catering branch (12 ideas including Catering); page 2 was Venue (14 ideas including Venue). Both were clean and readable, with no blank page, clipping or overlap. "Main hall AV setup" carried its floor-plan thumbnail, and both "Main hall AV setup" and "Sign caterer contract" showed a paperclip attachment marker ("1"). No ideas from Speakers, Travel, Budget or Programme and no central note appeared. Nine ideas in these two branches displayed a small "To do" task badge in the PDF even though no task badge or task control is visible in the live app.

![PDF export dialog: 2 selected branches, 26 ideas, 2 pages, A3 landscape, preview with pages 1 and 2](images/renee-export-two-pages.png)

## Results

| Step | Result | What actually happened |
| --- | --- | --- |
| R-1.1 | Pass | Import preview opened before import: headed 60 ideas, scrollable outline with all six branches, "Will be changed" listed seven ideas' labels/progress/dates/attributes going into notes, no ideas listed as left out. |
| R-1.2 | Pass | Import finished in a few seconds; a single project opened with central idea "Harborline Summit 2026" and six branches visible; project appeared in the project list (alongside the pre-made starter project). |
| R-1.3 | Pass | "Main hall AV setup" showed the floor-plan image (map thumbnail and Files), exact AV/load-in notes, and readable link `https://palais-lumiere.example/floorplan` ("Venue floor plan"). |
| R-1.4 | Pass | `caterer-contract-2026.pdf` attached; downloaded file is a one-page PDF headed "Harborline Summit 2026 — Catering Agreement", Maison Bontemps, €9,400 deposit; note kept 20 Feb and 12 Mar 2026. |
| R-1.5 | Fail | No owner, due date or status is displayed for either idea: "Confirm venue holding dates" detail was empty; "Confirm keynote fee" notes showed only "Progress: 50%" and "Duration: 2 hours". |
| R-1.6 | Pass | Keynote note had "Grid Storage at Scale", Tuesday 12 May 2026 10:00–10:45, €9,500, confirmed 20 March 2026; flights note had Sunday 10 May 2026 16:25 (AF 7642) and Thursday 14 May 19:10, fully legible. |
| R-2.1 | Partly | Rename succeeded with the typo corrected: `Harborline 2026 — archive` in list and top bar, 60 ideas kept. Archive still shows only 2026 notes/progress text ("Progress: 50%"); no owner/date/finished task state is visible. |
| R-2.2 | Partly | Separate `Harborline Summit 2027` created from a saved template with 60 ideas, six branches, notes; archive unchanged. Template omitted floor-plan image and contract PDF (I re-added both by download/upload); old "Progress: 50%"/Duration text remained in seven notes. |
| R-2.3 | Pass | Central idea read exactly "Harborline Summit 2027" on the map and in the project list; all 59 ideas below remained (template creation had already named it so). |
| R-2.4 | Pass | Replaced central note with the three given lines in the plain editor; switching to Venue and back showed 11–13 May 2027 and the rest exactly, saved. |
| R-2.5 | Pass | Replaced Hall contract & deposit note (typed `20266`, deleted extra 6, fixed to 2027); reading view showed 15 Jan 2027, 2 Feb 2027, €54,000, €18,000, Hélène Marchal, no "2026". |
| R-2.6 | Partly | After page close/reopen, 2027 project opened with new title, both edited notes, floor plan and contract (re-added) preserved, archive listed; old "Progress: 50%" still in 2027 notes. |
| R-3.1 | Fail | Opened "Confirm venue holding dates"; no owner/due/status controls exist anywhere in detail, More, right-click or style tabs; could not set Nadia Haddad, 28 Dec 2026, Done. |
| R-3.2 | Fail | Opened "Request AV quote"; no task controls; its notes still say "Progress: 50% / Duration: 3 hours"; could not set Nadia Haddad, 27 Dec 2026, To do. |
| R-3.3 | Fail | Opened "Sign caterer contract"; no task controls; could not set Aïcha Benali, 30 Dec 2026, blocked/stuck. |
| R-3.4 | Fail | Opened "Send catering brief"; no task controls; note only "Duration: 3 hours"; could not set Aïcha Benali, 31 Dec 2026, To do. |
| R-3.5 | Fail | Opened "Book airport shuttle"; no task controls; could not set Marc Delacroix, 29 Dec 2026, Done. |
| R-3.6 | Fail | Opened "Collect rooming list"; no task controls; note has 10 Apr 2026 and "Progress: 50%"; could not set Marc Delacroix, 24 Dec 2026, To do. |
| R-3.7 | Fail | Opened "Confirm keynote fee"; no task controls; note only "Progress: 50% / Duration: 2 hours"; could not set Sophie Marchand, 29 Dec 2026, To do. |
| R-3.8 | Fail | Opened "Draft speaker invitation"; no task controls; note only "Duration: 4 hours"; could not set Sophie Marchand, 4 Jan 2027, To do. |
| R-3.9 | Fail | After reload none of the eight items showed owner/date/status (0/8 possible); no done/open/blocked distinction exists in the app. Other ideas also have no visible assignee or date. |
| R-4.1 | Fail | No task/date overview found after checking bottom toolbar, Branch visibility, Layout, Commands, right-click menu, Projects menu, Notes view and Settings; 0 overview screens to open. |
| R-4.2 | Fail | No overview and no task dates exist; after opening three ideas per the quit rule, could not identify any overdue items (expected "Request AV quote" and "Collect rooming list"). |
| R-4.3 | Fail | No this-week list exists; 0 of the expected five items could be shown with owner/date/status; done/open/blocked not distinguishable. |
| R-4.4 | Fail | Could not point to late or due items from one screen; would need an external list (and had no task data to put on it). |
| R-5.1 | Fail | After close/reopen, 2027 project opened and archive was separate, but the eight task entries do not exist (0/8). |
| R-5.2 | Partly | Added the client-call sentence below the existing note and it saved intact; cannot change due date to 2027-01-08 or keep blocked status, and owner Aïcha Benali was never set (no controls). |
| R-5.3 | Fail | No Monday due-this-week/overdue lists exist to recheck or update from five to four items; no visible new date or blocked status for "Sign caterer contract". |
| R-5.4 | Partly | After reload the added client-call note was still saved; due date and blocked status do not exist to persist. |
| R-6.1 | Partly | After server restart 2027 opened with the added client-call note intact and archive listed; no eight owned/dated items and no blocked status/8 Jan 2027 date exist. |
| R-6.2 | Pass | Export with Venue branch + Catering branch selected showed "2 selected branches", summary "26 ideas", preview containing only Catering and Venue cards; no Speakers/Travel/Budget/Programme or central note. |
| R-6.3 | Pass | With PDF, Foristo Light, White, A3, Landscape, Split over pages, dialog reported "26 ideas · 2 pages, A3 landscape · 2 across, 1 down"; preview showed pages 1 and 2 with content in both. |
| R-6.4 | Pass | Downloaded `harborline-summit-2027-venue-catering.pdf` to the requested path; 710,686 bytes, PDF 1.5, 2 pages (confirmed by Ghostscript). |
| R-6.5 | Pass | Rendered both pages at 120 dpi: all 26 ideas (12 Catering, 14 Venue), floor-plan thumbnail and paperclip "1" on Main hall AV setup, paperclip "1" on Sign caterer contract, no other branches/central note, no blank/clipped/overlapped/illegible content. (Nine "To do" badges appear only in the PDF.) |

## Findings

### 1. No way to set or see an idea's owner, due date or status, and no task overview (Missing feature, High)

- **Steps to reproduce:** Open `Harborline Summit 2027`. Open any idea (e.g. "Confirm venue holding dates") → look at Notes, Style, Files, Links, More, right-click. Check the bottom toolbar, Branch visibility, Layout, Commands, Projects menu, Notes view and Settings.
- **Expected:** Visible controls to set owner, due date and status (done / in progress / to do / blocked), a status visibly different for done/open/blocked, and one task/date overview listing dated ideas with owner, due date and status, answering what is late and what is due this week.
- **Observed:** No owner, due-date or status field exists in any visible UI; no task/date overview exists. The only encounter with task status was the "To do" badges that appear in the exported PDF (nine of the Venue/Catering ideas), which cannot be seen or changed in the app. A repo source check after the test explains this: the data model, importers, template clearing, export picture and AI tools handle task fields, but no UI component exposes them; this explanation is from the source, not from the browser.
- **Evidence:** screenshots `renee-task-detail.png`, lab shots `63-r32-detail.png` to `69-r38-detail.png`, `71-branch-visibility.png`, `72-context-menu.png`, `73-projects-menu.png`, `74-notes-view-search.png`; PDF pages `pdfpage-1.png` / `pdfpage-2.png`. Affects R-1.5, R-2.1, R-3.1–R-3.9, R-4.1–R-4.4, R-5.1, R-5.3, R-5.4, R-6.1.

### 2. Imported task assignments do not survive into view (Missing feature/Bug, High)

- **Steps to reproduce:** Import `harborline-summit-2026.mmap`. Open "Confirm venue holding dates" and "Confirm keynote fee".
- **Expected:** "Confirm venue holding dates" shows Nadia Haddad, due 16 January 2026, finished/done; "Confirm keynote fee" shows Sophie Marchand, due 20 March 2026, in progress.
- **Observed:** No owner or due date appears for either; "Confirm venue holding dates" is empty; "Confirm keynote fee" shows only "Progress: 50%" and "Duration: 2 hours" as note text. Only seven ideas had extra details converted to notes, and the preview did not warn that task assignments would be inaccessible.
- **Evidence:** lab shots `12-venue-detail.png`, `17-keynote-fee-detail.png`, `62-r31-detail.png`, `68-r37-detail.png`.

### 3. Copying the archive as a template drops the floor-plan image and the contract attachment (Bug, Medium-High)

- **Steps to reproduce:** Open `Harborline 2026 — archive` → Projects → Save as template → New project from a template → create `Harborline Summit 2027`. Open "Main hall AV setup" → Files and "Sign caterer contract" → Files.
- **Expected:** The 2027 project keeps the 60 ideas, six branches, notes, floor-plan image on "Main hall AV setup" and `caterer-contract-2026.pdf` on "Sign caterer contract".
- **Observed:** The template dialog explicitly warns "2 attached files and images are left out"; the 2027 project had no image and no attachments. I had to download the image and PDF from the archive and upload them into the 2027 project. Notes in which an image appears are replaced by its description according to the dialog.
- **Evidence:** lab shots `38-template-form.png`, `41-2027-project.png`, `45-2027-av-files-empty.png`; template dialog text observed in `32-save-template.png`.

### 4. Template "Clear task progress" leaves old progress/duration text in notes (Bug, Medium)

- **Steps to reproduce:** Save the archive as a template with "Clear task progress" (checked by default), create `Harborline Summit 2027`, open "Request AV quote", "Confirm keynote fee", "Screen & staging spec", "Draft speaker invitation", "Send catering brief" or "Collect rooming list".
- **Expected:** The 2027 project shows no progress percentage, duration or 2026 completion/due date carried over from last year.
- **Observed:** Even though Clear task progress was checked and the exported PDF suggests structured tasks were reset to "To do", the notes still show "Progress: 50%", "Duration: 3 hours", "Duration: 2 hours", "Duration: 4 hours" on the ideas above. So the user still sees last year's progress text in the working 2027 map.
- **Evidence:** lab shots `42-2027-keynote-fee.png`, `68-r37-detail.png`, `63-r32-detail.png`, `65-r34-detail.png`, `67-r36-detail.png`, `69-r38-detail.png`.

### 5. Exporting two branches, and choosing paper for exactly two pages, is non-obvious (Hard to use, Medium)

- **Steps to reproduce:** With only one idea selected, open Projects → Export image or PDF. Then try to include Venue and Catering only, and try PDF with the defaults.
- **Expected:** An obvious way to pick only the Venue and Catering branches and a paper/orientation that gives exactly 2 pages.
- **Observed:** Default "Include" is Whole project (60 ideas); the branch option only appears for the selected idea. I had to right-click Venue → Select branch, then Shift-click Catering to get "2 selected branches". The "Custom branches" option under Branch visibility is disabled. For pages: Letter + Fit on one page gave 1 page, Letter + Split gave 4 pages, A4 gave 4 or 6 pages, A5 8–10; only A3/A2/Tabloid combinations with Split (e.g. A3 Landscape) gave the required 2 pages. The preview and summary did make the result clear once selected. The PDF is also a 300 dpi picture, not selectable text (stated in the dialog).
- **Evidence:** lab shots `80-export-dialog.png`, `86-export-multiselect.png`, `87-export-selection-pdf.png`, `89-r63-two-pages.png`.

### 6. New account starts with a pre-made project despite "empty workspace, no projects" (Low)

- **Steps to reproduce:** Create a new account and sign in.
- **Expected (per plan setup):** Empty project list.
- **Observed:** A project "renee's First Mind Map" with 3 ideas is created automatically and stays in every project list, so three projects appear after importing and making the copy rather than two.
- **Evidence:** lab shot `01-created.png`, `02-projects-menu.png`, `43-projects-3.png`.

## What worked well

- **Import preview and import:** clear 60-idea count, scrollable full outline, explicit "Will be changed" list with idea names, no silent idea loss; import was fast and opened the map with all six branches and 60 ideas.
- **Content preservation:** notes survived intact and readable; the floor plan rendered both as a map thumbnail and in Files; the hyperlink was readable/clickable; the contract PDF downloaded as a valid one-page agreement.
- **Project rename:** simple and reliable, with the exact punctuation preserved.
- **Note editing:** the normal editor accepted plain sentences, kept existing text when appending, saved automatically and survived idea switching, page reload, page close/reopen and server restart.
- **Multi-branch PDF export:** right-click "Select branch" plus Shift-click worked, the dialog showed "26 ideas" and labelled page previews, and the final PDF was exactly 2 pages, light/white, legible, with floor-plan thumbnail, attachment markers and no other branches or central note.
- **Persistence:** after closing and reopening the browser page and after `restart-server`, the project, renamed archive, notes and re-uploaded files were all still there.

## Measurements

- **Import (Scene 1):** preview before import **yes**; **60 ideas** and **six branches** shown; listed changes: details of **7 ideas** (labels, progress, dates, attributes) moved into notes; no "left out" section. Missing important items found on checking: **0** of the 6 branches, sampled notes, floor-plan image, contract PDF; **task assignments not visible in the UI (0 of 20 could be verified or shown)**. Time to confirmed map: about **4 seconds** after choosing the file; **0 wrong turns**.
- **Conversion (Scene 2):** two event projects exist (`Harborline 2026 — archive`, `Harborline Summit 2027`), plus the pre-made 3-idea starter project; archive keeps its 2026 notes/progress text (structured task state not visible); the 2027 copy has **60 ideas, six branches, notes, floor plan and contract after manual re-upload**, but **7 notes still carry old "Progress/Duration" text**, so zero visible progress is not achieved. Time to make the copy: roughly **1–2 minutes** via Save as template → New from template (plus about 1 minute to download/re-upload the 2 files); **0 wrong turns**. Edits surviving page close/reopen: **4** (central note, venue note, floor-plan image, contract attachment).
- **Task entry (Scene 3):** **0 of 8** items received owner/date/status; **0 of 8** set through mouse/menus/right-click (no controls existed); time per item about **1 second** to open and confirm absence in my scripted browser (a person searching by hand would hit the 2-minute limit per item); **0** app wrong turns; done/open/blocked not distinguishable in the app; **0 of 8** present after reload.
- **Monday review (Scene 4):** single task overview exists: **no**; search of toolbar/menus/right-click to confirm absence took about **3 seconds and ~15 clicks**; overdue items correctly identified: **0 of 2**; due-this-week items correctly identified: **0 of 5** before the call and **0 of 4** after; done/blocked/open distinguishable: **no**; external list needed: **yes**; quit rule triggered after **3 ideas** opened, so R-4.2–R-4.4 failed.
- **Change and persistence (Scene 5):** note addition saved and survived reload: **yes**; new due date and blocked status saved: **impossible (no controls)**; overview updates this-week list from 5 to 4: **no overview**.
- **Friday PDF (Scene 6):** pages **2** (file reports 2; Ghostscript count 2); Venue + Catering ideas included **26** (12 Catering on page 1, 14 Venue on page 2); ideas from other branches **0**; central note text **0**; blank/clipped/illegible items **0**; time to produce file: **0.35 s download**, roughly 1–2 minutes in dialog, **2–3 wrong turns** (default Whole project = 60 ideas; Letter Fit = 1 page; Letter Split = 4 pages; A4/A5 gave 4–10 pages; A3 Landscape Split gave 2 pages); saved changes surviving server restart: **5** (central note, venue note, floor-plan image, contract attachment, client-call note).
- **First wrong turn per goal and reaction:**
  - Goal 1: First task check dead end — looked in every detail tab/More/right-click and found no owner/date/status. *"The preview was clear and the picture and contract came through, but where are the owners and dates?"*
  - Goal 2: Save as template appeared to do the copy, but warned files were left out and kept old Progress text in notes; downloaded/re-uploaded both files. *"A copy is easy, but it drops my floor plan and contract and leaves last year's percentages in my notes."*
  - Goal 3: Opened an idea's details and all tabs/More/right-click, found no owner/date/status control. *"Pretty cards, but there is nowhere to type who does it by when."*
  - Goal 4: Searched toolbar, Branch visibility, Layout, right-click, Projects and Notes view for an overview; none. *"Show me what's overdue — there's nothing to show."*
  - Goal 5: Default export was Whole project (60 ideas), then Letter Fit gave 1 page and Letter Split gave 4; needed Select branch + Shift-click and A3 Landscape Split. *"Two clean pages with just Venue and Catering — finally something I can send Claire."*

## Limits of this test

- This was a scripted Chromium browser, not a person: my click/typing speed and waiting times are not Renée's, so timings above are approximate observations, not human benchmarks.
- I cannot judge visual beauty or print quality on paper; I inspected the exported PDF by rendering both pages with Ghostscript at 120 dpi and viewing them, not by opening a desktop PDF reader at 100% zoom. `pdfinfo`, `pdftotext` and `pdftoppm` were not installed; Ghostscript confirmed the 2-page count.
- The machine's real clock was 26 December 2026, not 28 December 2026 / 1 January 2027; I treated today as Monday 28 December 2026 and typed all names/dates explicitly, and used `restart-server` plus page close/reopen to act out time passing. No clock was changed.
- The plan's "empty workspace, no projects" did not match the app's real initial state (a 3-idea starter project exists); I left the starter project untouched.
- I did not individually open all 38 noted ideas or verify all 60 ideas' notes; I checked the key notes named in the plan and searched the 60-idea map, the import preview and the 26-idea PDF.
- During my UI scripting the opening detail drawer covered right-hand nodes once and one click was blocked; I closed the drawer and clicked the node as a person would, and did not count that tooling slip as an app wrong turn. One self-inflicted note-editing selection/cursor mistake during R-2.5 was corrected by mouse selection retyping; it was not an app fault.
- I did not use any AI model, transcription, web search, developer tools/API, database or storage editing; all actions were clicks, typing, drags and file choosers in the page.
- Source code was consulted only after all 34 steps had been attempted, solely to explain why task data appears in exports/templates but not in the UI; any statement from source is marked as such.
