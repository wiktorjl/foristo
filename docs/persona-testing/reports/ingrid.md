# Ingrid, the archivist — test report

## 1. Verdict

Ingrid would not trust Foristo with her archive yet. The import preview is careful and the Markdown export is complete and readable, but the map itself opens with the six main branches tens of thousands of pixels off-screen, and the only way to recover the branch she deleted loses the source and note she added that morning. Counts: **22 Pass, 8 Partly, 4 Fail, 0 Not tested** (34 steps).

## 2. The day as it happened

### Scene 1 — Monday, 08:10 — kitchen table, bringing in the archive

Ingrid signed up as `ingrid` (the new account also came with a default three-idea project, "ingrid's First Mind Map", although the brief said the account would have no projects). She chose `Solheim_Archive_2026.mm` from the Import dialog. The preview appeared almost at once (208 ms) and reported `Solheim_Archive_2026`, `6,000 ideas`, and the six main branches in a virtualised outline. She checked the exclusion and change notices against her manifest: 10 icons and markers, colours/arrows/line styles of 6 connections, 252 ideas with details listed in notes, and 12 local file links kept as text. She scrolled the preview tree to confirm all six branches existed and found `People > Shipping executives > Bergen > Marit Vold`. Everything matched, so she imported.

The import finished with no error and the DOM/minimap held the right six hidden counts (1,599, 1,199, 799, 999, 799 and 598, summing to 5,993). But the canvas was visually blank at the initial 32% fit; after pressing "Center root" at 100% she saw only the central idea, with the six branch edges running out of the top and bottom of the window. The branches were laid out far off-screen. Searching for `Marit Vold` and opening her worked: she was selected and starred, and her details showed the note and the three attributes. Closing the panel left her looking at a zoomed-in corner of the People branch, not an overview she could read; even fitting the map again did not bring the seven main labels into view. The whole archive was there, but the map did not present it as a map she could read.

### Scene 2 — Monday, 10:40 — after the call, checking Marit Vold and returning to the court case

She searched for and opened `Northsea Trawlers v. Kestrel Marine`; it was selected and its note had the expected case number, allegation and hearing date. Then she opened search and mistyped `Marit Vlod`; search correctly showed no matches, and correcting to `Marit Vold` immediately showed two results. Opening Marit Vold selected and starred her and showed her note and attributes, but the map revealed only Marit and her Aas siblings; the parent path (`People > Shipping executives > Bergen`) was not visible.

In the Links tab the panel said "Links 9 / Connected ideas (9)": one row was `PARENT Bergen`, and then all eight cross-links appeared with readable labels (`director of`, `former director of`, `named in`, `signed`, `consultant to`, `appointed`, `records vote of`, `names`). Nothing was missing or unlabeled, although the panel did not mark which way each link pointed.

Returning to the court case without a new search was the sticking point. There was no Back or history control on the map. Browser Back left the app entirely (`about:blank`). The Commands panel listed no previous-idea shortcut; Undo is for edits, not selection history. She had to search again, which took about 1.7 seconds.

### Scene 3 — Monday, 14:20 — recording the Harbourline → Tidewater link

She searched and opened `Harbourline Logistics Ltd`. Its note contained the 14 March 2024 sale to Tidewater, and its Links tab showed `director of` from Marit Vold, `owns 34% of` from Kestrel Marine Holdings and `registers charge over` from the Companies House filing. She then opened `Tidewater Cold Storage AS`; its note said it bought Harbourline's cold-storage arm in 2024, though again the map did not show its parent folders.

Making the link took exploration. Clicking the selection toolbar's `Cross-link` button put the map into a mode whose status said "select a target with arrow keys and press Enter", but the target was nowhere near the viewport and the arrow keys only cycled nearby/main branches. Clicking an unrelated visible node while trying to work out the mode immediately created an unlabeled link to `Sea Shipping Ltd` (a testing accident, removed with Undo; see Limits). The only way she found to reach Tidewater was to open search (`Ctrl+K`) while Cross-link mode was still active, open Tidewater, and press Enter. That created the link in 2.5 seconds; she labelled it `sold to` in the Links tab and it saved (`Changes saved`) in 4.1 seconds total.

Both companies' Links tabs then showed each other with `sold to`. The map's label element existed in the DOM but was at y ≈ 12,348 in a 720px viewport, because the two nodes are so far apart, so the dashed labelled arrow "between the two ideas" was never visible. Inspecting the rendered map edge, it was a solid line with `stroke-dasharray: none`, no arrow marker, ending in a small dot. The Links panel also gave no outgoing/incoming direction. Reloading and reopening both companies confirmed the link, label and Harbourline's new note line `Confirmed by leaked board minutes, 4 Nov 2024.` persisted. The new line was appended inside the existing attributes list in Reading view because the Markdown editor auto-continued the list.

### Scene 4 — Monday, 17:45 — deleting the wrong branch and stopping for the day

Opening `Sources > 2024` through search and the expanded map did not show its children in the viewport; through the Notes view tree she could see `Harbourline correspondence` (5 hidden + itself = 6 ideas) and `Whistleblower correspondence` (8 hidden + itself = 9 ideas). In Character she meant to select the stale `Harbourline correspondence` branch, but the selection was on `Whistleblower correspondence`. Pressing Backspace opened a confirmation dialog: "Delete node 'Whistleblower correspondence'?" with a checkbox "Also delete the 8 ideas inside it". She ticked it; the button changed to `Delete 9 ideas`; clicking it deleted the branch and all eight children with a toast saying "Deleted 'Whistleblower correspondence' and 8 inside it". No error appeared. `Harbourline correspondence` remained (search found one result and the Notes tree still listed it), and `Whistleblower correspondence` returned no result. She did not click Undo. She closed the tab and the lab restarted the server on the same data; a fresh page opened the project with the deletion still in effect.

The failure screenshot below shows the confirmation dialog with the 9-idea option ticked.

![Delete confirmation for Whistleblower correspondence and its 8 children](images/ingrid-delete-dialog.png)

### Scene 5 — Tuesday, 08:15 — morning work, discovery, and every recovery path

The project reopened with no error, but again at 100% only a single selected idea was visible; the six main branches existed in the minimap counts but were not visible on the canvas. Using the Notes view tree (Sources > 2024 > Actions > New note inside), she added `Harbourline board minutes (leaked), 4 Nov 2024` and its note; it saved and the Reading view showed the exact text. She opened `Marit Vold` and added the line `25 Nov call: Vold confirms she signed the 14 March board minutes.`; after realising a single newline joined it to the `Nationality` bullet in Reading view, she put a blank line before it in Source view, and it then displayed as its own paragraph. The original note text and three attributes remained.

Searching for `Lindqvist` now returned only the new board-minutes source (because its note mentions A. Lindqvist). The two Lindqvist letters and `Whistleblower correspondence` were gone. Searching `Whistleblower correspondence` returned nothing; broad `Whistleblower` returned 23 ideas, including `Harbourline correspondence` but not the deleted branch, and the Notes tree for 2024 showed `Harbourline correspondence`, the new board-minutes source, and no Whistleblower branch. Marit's new note line was still present.

Recovery options she could find on screen, and what each would lose:

- **Search / Notes view / trash:** no deleted-items bin anywhere; the branch and children do not appear in search or the tree.
- **Reload / fresh page / Undo:** after the break the publication toast and Undo were gone; Undo was disabled for the deletion and later only covered today's new edits.
- **Settings:** only preferences, display, AI, help, administration and account — no restore or trash.
- **Projects > Version history:** the only recovery found. The list ran from v1 (import) to v11 (current), including v8 "Deleted 'Whistleblower correspondence' and 8 inside it", v9/v10 the new source, and v11 the Marit note edit. Restoring v7 (the last version before deletion) recovered the branch; restoring any version from v8 onward keeps today's work but still has no branch. Restoring v1 would also lose yesterday afternoon's link and Harbourline note edit. There is no per-change, per-branch or merge restore.
- **Importing the original `.mm` again:** would create a separate project, not merge into this one, so it would not recover the current project's history.

In character, Ingrid would stop here because her rule is "no lost work": the only branch recovery discards the morning's new source and Marit note line. Out of character, to test the remaining steps, the tester restored v7 and recorded exactly what was lost: after restore the project had 6,000 ideas, the new source returned 0 search results, and Marit Vold's note no longer contained the 25 Nov call line. The branch itself was back in full: 9 ideas (the branch plus all 8 children), its 5 notes, the local file link on `Envelope scan note, 12 Mar 2024` (`Link: file:/home/ingrid/archive/scans/lindqvist-envelope-2024-03-12.pdf`), and both cross-links (`Memo on Harbourline board meeting, 14 Mar 2024` → `Harbourline Logistics Ltd` `contradicts`; `Letter from A. Lindqvist, 12 Mar 2024` → `Marit Vold` `names`). The tester then manually re-created the lost new source and the lost Marit note line out of character so that the reload, new-link and export steps could still be exercised.

After that out-of-character re-entry, a page reload restored everything: one Whistleblower branch (search returned one result, no duplicate), its notes and links, the new source, Marit's new note line, the sold-to link and Harbourline's note line. Finally she connected the new source to `Whistleblower correspondence` with label `confirms` using the same Cross-link + search route; it saved and appeared in both ideas' Links tabs, though once again the map label was off-screen and the rendered edge was solid with no arrowhead.

The failure screenshot below shows Version history with the "Restore version 7?" confirmation. The list makes clear that v7 predates v9/v10/v11 (today's source and Marit note line).

![Version history with version 7 selected and Restore version 7 prompt](images/ingrid-version-restore.png)

### Scene 6 — Tuesday, 11:00 — readable export

She chose `Projects > Export project > Markdown notes` and clicked `Download Markdown`. The download completed in 202 ms with suggested filename `Solheim_Archive_2026.md`; it was saved to the lab's `ingrid` folder as a single 256,075-byte file. Opening it as UTF-8 plain text showed the project title first and every idea as a Markdown heading. All requested recovered-branch strings and today's work strings were present; `Envelope scan note`'s local file link was present as `- **Link:** file:/home/ingrid/archive/scans/lindqvist-envelope-2024-03-12.pdf`; the Cross-links section listed all four checked labeled connections exactly once each. A script over the file counted 6,001 idea headings (excluding the project title and the `## Cross-links` section heading) and 182 cross-link bullet lines, exactly as expected. Collapsed branches were fully included.

## 3. Results

| Step | Result | What was observed |
| --- | --- | --- |
| I-1.1 | Pass | Preview appeared 208 ms after file choice; title `Solheim_Archive_2026`, `6,000 ideas`; outline started with `Solheim Archive — North Sea Investigations`; all six main branches found by scrolling the virtualised tree. |
| I-1.2 | Pass | Preview notices: 10 icons and markers left out; colours/arrows/line styles of 6 connections; 252 ideas whose details/attributes are listed in notes; 12 local file links kept as text. All four counts match the manifest and nothing else was listed. |
| I-1.3 | Pass | All six main branches present; `Marit Vold` visible at `People > Shipping executives > Bergen > Marit Vold`. |
| I-1.4 | Partly | Import finished without error in 3.5 s and the six folded counts were correct (1,599 / 1,199 / 799 / 999 / 799 / 598 = 5,993). But the canvas was blank at the initial fit, and after Center root only the central idea was visible; the six folded branches were tens of thousands of pixels off-screen. |
| I-1.5 | Pass | Search and open selected and revealed `Marit Vold`; starred; note contained the exact sentence and `Role: Director`, `Born: 1968`, `Nationality: Norwegian`; details closed. |
| I-1.6 | Fail | At the lab window without changing zoom, the central idea and six branch labels were never visible together; at 100% only the root was on screen, at 32% fit the view was blank/off-screen and computed label height was ~6 px. None of the six branch labels was readable. |
| I-2.1 | Pass | `Northsea Trawlers v. Kestrel Marine` selected and in view; note contained `Case no. 24-0441... Hearing listed for 2 May 2024.` |
| I-2.2 | Pass | Search updated as typed; `Marit Vlod` gave 0 ideas; correction to `Marit Vold` gave 2 ideas including `Marit Vold`. |
| I-2.3 | Partly | Opening the result selected and starred `Marit Vold`, revealed her and showed her note and attributes; the map did not show her parent path (`People > Shipping executives > Bergen`) — only Marit and nearby Aas siblings were rendered. |
| I-2.4 | Pass | Links tab `Links 9` / `Connected ideas (9)` contained parent `Bergen` plus all 8 cross-links with labels: `director of`, `former director of`, `named in`, `signed`, `consultant to`, `appointed`, `records vote of`, `names`. All readable; none missing or unlabeled. Direction was not marked. |
| I-2.5 | Fail | No in-app Back/history control; browser Back left the app to `about:blank`; Commands legend has no previous-idea command. Returning required a new search (took ~1.7 s). |
| I-3.1 | Pass | `Harbourline Logistics Ltd` selected; note mentioned 14 March 2024 sale to Tidewater Cold Storage AS; existing links included `director of` (Marit Vold), `owns 34% of` (Kestrel Marine Holdings), `registers charge over` (Companies House filing). |
| I-3.2 | Partly | `Tidewater Cold Storage AS` selected; note mentioned buying Harbourline's cold-storage arm in 2024; parent path `Companies > Property & cold storage > Cold storage` was not visible on the map. |
| I-3.3 | Partly | Cross-link created (2.5 s to link; 4.1 s to label `sold to`; `Changes saved`). Label present in DOM and both Links panels, but off-screen on the map (label rect y ≈ 12,348 in 720 px window) and the rendered edge was solid (`stroke-dasharray: none`), not dashed. |
| I-3.4 | Partly | Harbourline's Links listed `Tidewater Cold Storage AS` with `sold to`; Tidewater's Links listed `Harbourline Logistics Ltd` with `sold to`. Neither panel marked outgoing vs incoming, and the map edge had no arrowhead. |
| I-3.5 | Pass | Added `Confirmed by leaked board minutes, 4 Nov 2024.` to Harbourline's note; saved; earlier note text still present. The line landed as a bullet inside the existing attributes list. |
| I-3.6 | Pass | After page reload and reopening the project, `sold to` was still in both companies' Links tabs and Harbourline's note still had the new line. |
| I-4.1 | Partly | Counts were correct: Whistleblower correspondence = 8 hidden + itself (9 ideas); Harbourline correspondence = 5 hidden + itself (6 ideas). Both were not visible side by side on the map; seen individually via search and the Notes view tree. |
| I-4.2 | Pass | Selected `Whistleblower correspondence`, opened Delete dialog, ticked "Also delete the 8 ideas inside it", clicked `Delete 9 ideas`; branch and 8 children disappeared; `Harbourline correspondence` remained; no error; no Undo used. |
| I-4.3 | Pass | Closed the tab and ran the lab `restart-server`; new page reopened the project with deletion still in effect; Undo toast gone; next scene started fresh. |
| I-5.1 | Partly | Project reopened with no error; minimap/data had all six main branches; map opened at 100% showing only one idea, so the map was not usable as an overview. |
| I-5.2 | Pass | Via Notes view tree (`Sources > 2024 > New note inside`), added `Harbourline board minutes (leaked), 4 Nov 2024` with exact note; saved; appears under `Sources > 2024`; Reading view shows exact text. |
| I-5.3 | Pass | Added `25 Nov call: Vold confirms she signed the 14 March board minutes.` to Marit Vold's note; saved; original text and attributes still present. After correcting a Markdown line-join, the new line shows as its own paragraph. |
| I-5.4 | Fail | Searching `Lindqvist` returned only the new board-minutes source (from its note). Both Lindqvist letters and `Whistleblower correspondence` were absent. |
| I-5.5 | Pass | `Whistleblower correspondence` returned 0 results; `Harbourline correspondence`, the new source and Marit's new note line were still present; Notes tree for 2024 confirmed branch and children gone. |
| I-5.6 | Fail | Only recovery found was Version history restore of v7: it restored all 9 ideas, 5 notes, local file link on Envelope scan note and both cross-links (took ~1.6 s to restore), but discarded today's new source and Marit's new note line. No selective recovery exists. Out of character the tester restored v7 and manually re-added the two lost items to continue testing. |
| I-5.7 | Pass | After reload/reopen, the recovered branch (one result, no duplicate), notes and links, new source, Marit's new note line, sold-to link and Harbourline note line were all still present. (This follows the out-of-character re-entry.) |
| I-5.8 | Partly | Connected new source → `Whistleblower correspondence` with label `confirms` (4.2 s including search and label); `Changes saved`; listed on both ideas' Links tabs with `confirms`; map label existed in DOM but was off-screen and the edge was solid/without arrowhead, not visible as a dashed connection. |
| I-6.1 | Pass | Markdown export completed in 202 ms; one `.md` file, 256,075 bytes, saved as `Solheim_Archive_2026.md` in the lab `ingrid` folder; no error; collapsed branches included. |
| I-6.2 | Pass | File decoded as UTF-8 with no replacement characters; starts `# Solheim\_Archive\_2026` then `## Solheim Archive — North Sea Investigations`; ideas are Markdown headings; readable without Foristo. |
| I-6.3 | Pass | All five checked recovered-branch strings were present in the file; local file link on Envelope scan note was also present as `- **Link:** file:/home/ingrid/archive/scans/lindqvist-envelope-2024-03-12.pdf`. |
| I-6.4 | Pass | New source heading and note, and `25 Nov call: Vold confirms she signed the 14 March board minutes.`, all present in the file. |
| I-6.5 | Pass | Cross-links section contains exactly once each: Harbourline → Tidewater (`sold to`), Memo → Harbourline (`contradicts`), Letter 12 Mar → Marit Vold (`names`), new board minutes → Whistleblower correspondence (`confirms`). |
| I-6.6 | Pass | Script over downloaded file counted 6,001 idea headings and 182 cross-link bullet lines; file is in the lab `ingrid` folder and opens without Foristo. |

## 4. Findings

### Finding 1 — Map overview places the six main branches tens of thousands of pixels off-screen (Bug, High)

**Steps to reproduce:** Import `Solheim_Archive_2026.mm` as a new project (6000 ideas, branches folded). Look at the map after import, press `Center root`, and press `Fit map to overview`. Search for a leaf such as `Marit Vold` or `Tidewater Cold Storage AS` and open it.

**Expected:** The central idea and six folded main branch labels are visible near the root and readable at the lab window; a searched person can be seen in the context of her branch.

**Observed:** Immediately after import the canvas was blank at 32%; at 100% only the central idea was visible with edges leaving the viewport. Measured label positions at 100% relative to the viewport: `People` y ≈ −41,248, `Companies` y ≈ +59,745, `Court cases` y ≈ −114,107, `Sources` y ≈ −34,212, `Filings` y ≈ +56,957, `Timeline` y ≈ +127,549. `Fit map to overview` returned to 32% with the nodes still off-screen and label height ≈ 6 px. Search jumps centered a leaf but rendered only nearby siblings; parent labels (`Bergen`, `Cold storage`) were not visible. This affected I-1.4, I-1.6, I-2.3, I-3.2, I-3.3, I-4.1 and I-5.1, and made cross-link labels for far-apart nodes impossible to see.

**Evidence:** [Screenshot of Center root at 100% showing only the central idea and edges leaving the window](images/ingrid-map-branches-offscreen.png); screenshots `scene1-imported-map.png`, `scene1-overview-clean.png`, `scene4-sources-expanded.png`, and the coordinate measurements in the test log.

### Finding 2 — Recovering a deleted branch is all-or-nothing and loses later work (Missing feature, High)

**Steps to reproduce:** With a project containing later edits, delete `Whistleblower correspondence` including its 8 children. Close the page, restart the server, then add a new source and edit `Marit Vold`'s note. Try to recover the deleted branch with the controls on screen.

**Expected:** The deleted branch and its contents can be recovered without discarding edits made after the deletion.

**Observed:** No trash, deleted-items list or selective restore exists. After the break, Undo is gone/disabled. `Projects > Version history` only restores a whole snapshot: v7 (the last version before deletion) brings back all 9 ideas, notes, local file link and both cross-links, but reverts the project from 6,001 to 6,000 ideas and removes today's new source and Marit Vold's new note line; restoring v8/v9/v10/v11 keeps the branch deleted. The dialog only says "Node positions and later history are kept"; it does not warn which edits will be lost. This directly triggers Ingrid's "no lost work" limit, so in character she would stop and keep the morning's work.

**Evidence:** [Screenshot of Version history with v7 selected and the restore prompt](images/ingrid-version-restore.png); after restoring v7, searching for the new source returned 0 ideas and Marit's Reading view no longer contained the 25 Nov call line; screenshots `scene5-restored-v7-marit-lost.png` and `scene5-restored-v7-search.png`.

### Finding 3 — Cross-links between distant ideas do not appear as visible dashed directed connections (Bug, Medium)

**Steps to reproduce:** Open `Harbourline Logistics Ltd`, click `Cross-link`, reach `Tidewater Cold Storage AS` (in practice by pressing `Ctrl+K` while Cross-link mode is active and opening the result), press Enter, then enter `sold to` in the Links tab. Repeat with the leaked board minutes → `Whistleblower correspondence` (`confirms`).

**Expected:** A dashed connection with the label appears between the two ideas, and outgoing/incoming can be seen.

**Observed:** The link saves and appears in both ideas' Links tabs with the label, but the label is placed midway along a very long edge far outside the viewport (for `sold to`, the label element's rect was at y ≈ 12,348 in a 720 px window while centred on Harbourline; likewise `confirms` was off-screen). Inspecting the rendered SVG edge, the path has `stroke-dasharray: none`, no `marker-start`/`marker-end`, and ends in a small `<circle>` dot, so it is a solid undirected-looking line, not a dashed arrow. The Links panel lists the same relationship on both sides without marking direction. The link survives reload and is correct in the export.

**Evidence:** Test log path inspection for `edge_92903b30c9d34c74981c059990f480d5` (`title: Cross-link: sold to`); screenshots `scene3-soldto-tidewater.png`, `scene3-after-enter.png`, `scene5-confirms-source-side.png`.

### Finding 4 — Linking ideas far apart on the map is undiscoverable and mis-clicks create links immediately (Hard to use, Medium)

**Steps to reproduce:** Select an idea and click `Cross-link`. The status says "select a target with arrow keys and press Enter. Escape cancels." Try arrow keys; try clicking another visible node.

**Expected:** A clear, visible way to pick a target that is in another branch/far off-screen, with a chance to confirm or correct the target before saving.

**Observed:** Arrow keys did not move a target selection to the far node (they cycled among nearby/main branches). Clicking a visible node (`Sea Shipping Ltd`) immediately created an unlabeled cross-link with no confirmation; it appeared in Harbourline's Links list and the project's version history. The only successful route found was an undocumented combination: press `Ctrl+K` while Cross-link mode is active, search for and open the distant target, then press Enter. This is the core "record a link between two companies far apart" task and took several exploratory attempts.

**Evidence:** Screenshots `scene3-crosslink-start.png`, `scene3-crosslink-sea.png`, `scene3-harbourline-links-after.png`; status text log.

### Finding 5 — No way to return to the previous idea/selection without a new search (Missing feature, Medium)

**Steps to reproduce:** Open an idea (`Northsea Trawlers v. Kestrel Marine`), then search for and open another (`Marit Vold`). Try to return to the first without typing a search.

**Expected:** A Back/previous-selection or history control returns to the idea that was selected and in view before the search.

**Observed:** No Back button or history entry in the interface; `Commands & shortcuts` lists no previous-idea shortcut; browser Back navigated away from the app to `about:blank`. Returning required a fresh search (~1.7 s). Undo/Redo only cover edits.

**Evidence:** Test log snapshots and Commands panel list (`scene2-northsea-detail.png`, `scene5-version-history.png` shows no back control; browser URL went to `about:blank`).

### Finding 6 — Search jumps to a leaf without showing its place in the hierarchy (Hard to use, Medium)

**Steps to reproduce:** Search for `Marit Vold` or `Tidewater Cold Storage AS` and open the result on the mind map.

**Expected:** The map reveals the branch and makes its parent path visible, or the detail panel shows the full path.

**Observed:** The selected leaf and a few siblings are rendered, but `People > Shipping executives > Bergen` / `Companies > Property & cold storage > Cold storage` are not visible; the Notes view breadcrumb shows a path, but the mind map detail view and search result do not. This prevented confirming the required location from the map (I-2.3, I-3.2). Partly a consequence of Finding 1, but the missing path display is separate and would still hurt after the layout is fixed.

**Evidence:** Screenshot `scene2-marit-open.png` shows only Marit and Aas siblings with the edge leaving upward; `scene3-tidewater-selected.png` shows only Tidewater and trading companies; no `Bergen`/`Cold storage` text in the map accessible snapshot.

### Finding 7 — Adding a plain line to a note that ends in an attribute list merges into the list (Hard to use, Low)

**Steps to reproduce:** Open `Marit Vold` (or `Harbourline Logistics Ltd`) in Source view, put the cursor at the end of the note after `- **Nationality:** Norwegian`, press Enter once and type a line; or press Enter twice and type without a blank line.

**Expected:** The new line appears as its own line/paragraph in Reading view, without changing the earlier attribute bullets.

**Observed:** Pressing Enter auto-created a new list item, so `Confirmed by leaked board minutes, 4 Nov 2024.` rendered as a bullet inside the attribute list. With a single newline and no blank line, `25 Nov call: ...` rendered appended to the `Nationality` bullet ("Norwegian 25 Nov call: ..."). Adding a blank line in Source view fixed the display. The text was saved correctly, but the default editing flow made a clean note line awkward.

**Evidence:** Screenshots `scene3-harbourline-note-reading.png` (line rendered as list bullet), `scene5-marit-note.png` (merged line) and `scene5-marit-note-clean.png` (after blank line).

### Finding 8 — Search for an exact branch name buries the idea under note matches (Hard to use, Low)

**Steps to reproduce:** Open Find and type the exact branch name `Harbourline correspondence`.

**Expected:** The idea with that exact name is the first result.

**Observed:** Results showed `30+ ideas`, starting with `Astrid Dahl`, `Kenneth Gundersen`, etc., because their notes contain "Harbourline correspondence"; the branch itself was somewhere in the list (one matching button for the exact name) but not first. Searching `Whistleblower correspondence` returned the exact branch first only after the branch was deleted (0 results); before deletion, `Whistleblower` returned `Whistleblowers` first and the branch second. This adds noise to Ingrid's main way of finding things.

**Evidence:** Search dialog text logged in Scene 4 (`scene4-search-sources.png`, search output for `Harbourline correspondence`); `scene5-lindqvist-results.png`.

## 5. What worked well

- **Import preview clarity:** Appeared in 208 ms, gave the exact title and 6,000 idea count, listed all four categories of loss/change with counts matching the manifest, and let her inspect the outline before committing. The preview's structure check found all six main branches and the exact `People > Shipping executives > Bergen > Marit Vold` path.
- **Import speed and integrity:** The import completed in about 3.5 seconds without error; all 6,000 ideas, 180 labeled links, 10 attach icons/6 connection styles accounted for, 252 detailed ideas and 12 local file links became notes; the six folded counts summed correctly (5,993). Hidden deleted/restored branch data (9 ideas, 5 notes, local file link, two arrow links) came back intact from version history.
- **Search typo handling:** Typing `Marit Vlod` correctly returned nothing; correcting to `Marit Vold` immediately returned the person and the related Kestrel idea, with useful note snippets.
- **Marit Vold's data:** Her note, attributes, star and all eight labeled connections (outgoing and incoming) were present and readable in the Links tab; no connection was missing or unlabeled. The Links tab's `PARENT` row made it clear the "9" included the parent.
- **Cross-links persisted:** Once created and labelled, `sold to` and `confirms` survived reloads and appeared on both ends; `sold to` and Harbourline's note line survived the server restart and even the v7 restore.
- **Deletion safety:** The confirmation dialog clearly stated the node name, child count, checkbox effect and the Undo availability (`⌘Z / Ctrl+Z`); the toast explicitly said `Deleted "Whistleblower correspondence" and 8 inside it`. No error, and Harbourline correspondence was untouched.
- **Markdown export:** Fast (202 ms), clean UTF-8 plain text, correct filename, complete 6,001 idea headings and 182 cross-link lines exactly matching expected counts, all recovered/today strings and all four connections present, including collapsed branches and local file link text. The Export dialog correctly said Markdown includes ideas, notes, tasks, cross-links and file names, and does not include attached files/formatting/version history.
- **Notes view tree** was the one place hierarchy was easy to see and add a child under `Sources > 2024`; it also showed that the restored branch sat under `2024` with all eight children.

## 6. Measurements

All times are wall-clock on the shared lab machine (UTC); other testers ran concurrently, so timings include shared load. Scripted input speed is not human.

- **Import**
  - File chosen at `2026-12-27T01:51:24.999Z`; preview visible at `01:51:25.207Z`: **208 ms**.
  - Confirm import clicked at `01:52:07.816Z`; import dialog gone/project title shown at `01:52:11.359Z`: **3.54 s** to project loaded (canvas was still blank; DOM counts present).
  - Preview idea count: **6,000** (expected 6,000, match).
  - Notice counts vs manifest: **10 attach icons**, **6 connection colour/arrow/line-style changes** (manifest: 6 blue links), **252 ideas** whose details/attributes listed in notes, **12 local file links** kept as text — all four match; nothing else listed.
  - Six folded hidden counts: 1,599 + 1,199 + 799 + 999 + 799 + 598 = **5,993** (match).
- **Search and connections**
  - Search open to result for `Marit Vold`: result status updated in **≈0.01 s** after typed text (scripted typing); opening result settled in **1.25 s** (includes 1.2 s wait). Search result for `Northsea Trawlers v. Kestrel Marine` → selected in **1.7 s** from opening search.
  - Connections shown for Marit Vold: **9 connected rows = 1 parent (`Bergen`) + 8 cross-links**; **8 of 8** labels present and readable. Panel title read `Links 9`.
  - Return to `Northsea Trawlers v. Kestrel Marine` without new search: **failed (0 in-app actions available)**; with a new search **~1.7 s**.
- **Cross-link**
  - Create `sold to`: **2.49 s** from Cross-link click to link created (including search during mode); **4.11 s** total to label saved (`Changes saved`). Timestamp of creation `01:57:18.293Z`.
  - Visible on map? Label exists in DOM off-screen (rect y ≈ 12,348 at 100% centred on Harbourline); rendered edge solid, no arrowhead. Listed on both companies' links: **yes**. Survives reload: **yes**.
  - Create `confirms`: **2.54 s** to create, **4.24 s** total to label saved; listed both sides; map label off-screen and solid edge.
- **Recovery**
  - In-character accepted recovery: **none found** (would require new search or discarded work).
  - Only recovery found: `Projects > Version history` → select v7 → `Restore version 7`; restore took **1.58 s** after selection (about 4 UI actions plus list scroll). All 9 ideas, 5 notes, local file link on `Envelope scan note, 12 Mar 2024`, and both cross-links restored: **yes**. Today's new source and Marit Vold's new note line survived: **no** — both lost (0 search results for new source; Marit Reading lacked the line). Anything else lost: project returned to 6,000 ideas; yesterday's sold-to link and Harbourline note line were already in v7 so kept. No duplicate branch after restore: yes. Tester manually re-added the two lost items out of character; reload then preserved all.
- **Export**
  - Time from Download Markdown click to saved file: **202 ms** (`2026-12-27T02:04:22.573Z`).
  - File: `Solheim_Archive_2026.md`, **256,075 bytes**, in `docs/persona-testing/lab/work/ingrid/`.
  - Idea headings: **6,001** (expected 6,001; 6,002 headings at levels 2–6 minus the `## Cross-links` section heading — 1 root + 6 branches + descendants including today's source). Cross-link lines under `## Cross-links`: **182** (expected 182; 4 checked connections present once each). Opens as valid UTF-8 plain text with no replacement characters; all checked strings present.
- **Readability**
  - Main overview labels viewable together at the lab window without zooming out: **0 of 7** (central idea readable at 100%, six branch labels off-screen; at 32% computed label height ≈ 6 px). Labels needing zoom/offscreen: **6**.
  - Notes read in the 1280×720 window detail panel and export with no horizontal scrolling or zoom needed; no note text was clipped or unreadable. (Attribute additions had the Markdown list-join issue described in Finding 7, not a readability-size issue.)

## 7. Limits of this test

- **Scripted browser:** Typing and clicks were Playwright-driven, not human speed or motor precision; measured times exclude real human hesitation and include shared-machine load from other testers. The scripted wait of 1.2 s after opening a result inflates the click-to-selection figures slightly; DOM readiness was instantaneous.
- **Persona interventions:** I am a scripted browser and cannot judge beauty or long-term trust; readability was judged from rendered text size/bounding boxes and screenshots at the fixed 1280×720 device-scale-1.5 window. I simulated Ingrid's 150% text size with that window as instructed and never changed browser zoom.
- **Testing accident:** While exploring the `Cross-link` mode on Monday afternoon, a stray click on `Sea Shipping Ltd` created an unintended unlabeled link from Harbourline Logistics Ltd. I removed it with Undo before creating the intended `sold to` link. This appears in the in-project Version history as v2/v4 ("Connected ... Sea Shipping Ltd") but was absent from the working data and final export (verified 182 cross-links and both companies' Link counts). It did not affect the recovered branch or the final counts.
- **Out-of-character recovery:** After recording that the only recovery discarded today's work, I restored v7 out of character and manually re-created the lost new source and Marit note line so that I-5.7, I-5.8 and Scene 6 could be tested. The report marks I-5.6 as Fail and notes where later passes depend on that manual re-entry; the export and reload results are real for that reconstructed state, not a claim that Foristo recovered today's work automatically.
- **Unverified minor items:** I did not open AI features (none configured; not needed). I did not test the OPML export option or image/PDF export. The preview's "Will be left out" text named 10 icons but listed eight named examples in its text; the count 10 matched the manifest, and I did not investigate why only eight names appeared. I did not check every one of the 6,000 ideas individually; counts and requested spot checks were verified as described. The v7 restore recovered all requested branch content as sampled and counted (9 ideas, 5 notes, local file link, both arrow links), not an exhaustive note-by-note audit of every other archive node.
- **Concurrent tests:** Other persona testers were running on the same server at the same time, which could add variance to load times; app data was isolated to this lab persona.
