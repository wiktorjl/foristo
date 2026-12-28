# Arjun, the linker — test report

## 1. Verdict

Arjun would not keep using Foristo for his vault. The two things he came for — bringing 20 interlinked Markdown notes in and getting the same files back out — fail at both ends: import turns each note into a separate outline project split at headings, and export merges everything into one generated Markdown file. Once the 20 notes exist by hand, editing, backlinks and link navigation work well, but the map shows only a hierarchy tree with none of his `[[links]]`, so it adds nothing to how he works.

**Counts:** Passed 17, partly passed 7, failed 9, not tested 0 (33 steps).

## 2. The day as it happened

**Scene 1, kitchen table (in character).** Signing up opened a workspace that already contained a sample project, `arjun_tester's First Mind Map`, with three ideas — not an empty workspace. The import dialog is "Import project", accepts one file only, and on a multi-file drop answered: "Drop one file at a time. Each file becomes its own project." Opening `Database locks.md` showed a preview of 4 ideas, not a note, and importing it made a project `Database locks` whose note had been split into four notes (`Database locks`, `Lock modes`, `Advisory locks`, `Reading order`). He tried files one at a time — `Database locks.md`, `MVCC.md` (7 ideas), `Exactly-once delivery.md` (4 ideas) — and each became its own project, so he stopped in character at three files with 0 of 20 notes together. At the end of Scene 1 he was unimpressed and had already given up on Goal 1. Out of character I deleted those three failed import projects so later search results were not polluted, then created one project `Vault` and made the 20 notes by hand: New note, type its title, and a real clipboard paste (Ctrl+V) of each file's text. All 20 pasted texts were verified equal to their source files before testing continued. Scenes 2–7 therefore ran on this hand-made set (project `Vault`, which also contains its own root note `Vault`); only Scene 1 steps ran on the imported set, except that A-1.5 and A-1.6 were also retested on the hand-made set so links were properly tested.

**Scene 2, desk before stand-up (hand-made set).** On the hand-made set, `Database locks` showed exactly the seven incoming notes from his manifest, and `Idempotency keys` showed nine. Opening notes by keyboard was clumsier than his Obsidian habit: `Ctrl+K` with "Database locks" selected `Advisory locks` first (a note whose body merely mentions it), and Enter opened the wrong note until he pressed Down to the exact-title result; the same happened with "Idempotency keys", where `Deadlocks` was selected first. Opening `Transaction isolation levels` from a backlink worked, but browser Back left the app to a blank page instead of returning to `Database locks`.

**Scene 3, five minutes before stand-up (hand-made set).** Creating `Ledger replay drill` needed one pointer click on New note (Tab did not reach the button). Typing exact Markdown in Source hit an editor surprise: Enter on the blockquote line auto-inserted `> `, so typing the next `> ` produced `> >`; extra Backspaces/Deletes were needed to get the exact text. The `[[` autocomplete worked for the real notes, and Escape kept the deliberate `Outbox patern` typo. Save settled quickly and the note survived reload.

**Scene 4, back from stand-up (hand-made set).** He fixed the two typos, added the table and SQL block, and switched to Reading with Ctrl+E. Reading rendered the properties, amber warning callout, table, SQL block, three links and two tags correctly. Source before and after reload matched the intended Markdown exactly. All three links opened the correct old notes.

**Scene 5, with the colleague (hand-made set).** Backlinks updated correctly: `Idempotency keys` went from 9 to 10 with `Ledger replay drill` listed once, `Outbox pattern` 10, `Incident 2026-11-04 ledger lag` 6, and `Database locks` stayed at 7.

**Scene 6, map with the colleague (hand-made set).** The map showed all 22 cards (20 notes plus the root `Vault` and `Ledger replay drill`) but drew only 21 hierarchy edges from the root; none of the 93 wikilinks appeared as connections. At the default 112% zoom some cards were clipped; clicking Fit map to overview gave 69% and showed all of them. Selecting a card and opening its detail Links tab did show its outgoing and incoming Markdown links (7 incoming for `Database locks`, 10 incoming each for `Idempotency keys` and `Outbox pattern`, 3 outgoing for `Ledger replay drill`), but nothing on the map itself distinguished hubs or links.

**Scene 7, before lunch (hand-made set).** Export → Markdown notes downloaded one file, `Vault.md` (23,384 bytes). It contains all 20 originals and the new note, but as a single merged file headed `# Vault` / `## Vault` with each note under an added `### <title>` wrapper and a blank separator line. Inside those sections the text is exact and all 97 `[[` occurrences are preserved, but it is not his folder of 21 files; dropping it into a fresh folder left one file where 21 were needed, so it cannot replace his vault without editing.

## 3. Results

| Step | Result | Set | What was actually observed |
| --- | --- | --- | --- |
| A-1.1 | Fail | Imported set (as persona met it) | Workspace opened with a pre-made sample project `arjun_tester's First Mind Map` (3 ideas: Start here, Collect ideas, Tidy the map) and its sample note; no clear empty state and no visible import/start-existing-file action until opening Projects. |
| A-1.2 | Fail | Imported set (as persona met it) | File picker is single-select (`multiple` false); dropping 20 files showed "Drop one file at a time. Each file becomes its own project."; choosing `Database locks.md` previewed 4 ideas (Database locks, Lock modes, Advisory locks, Reading order), not 20 notes. Imported 3 files one at a time in character and stopped: each became a separate project (`Database locks` 4 ideas, `MVCC` 7 ideas, `Exactly-once delivery` 4 ideas). 0 of 20 notes arrived together. |
| A-1.3 | Fail | Imported set (as persona met it) | No project held the 20 notes. Opening the `Database locks` project showed 4 notes, not 20 together; `Database locks` had its title and properties (`aliases: DB locks, lock notes`, tags databases/postgres/evergreen, status evergreen) and the `Lock ordering` callout, but the lock-mode table, SQL block and inline `#databases #postgres` tags were split into the child note `Lock modes`. |
| A-1.4 | Partly | Imported set (as persona met it) | `Ctrl+K` and typing `Database locks` opened Find; Enter opened the `Database locks` project at its last-viewed idea `Lock modes`, not the `Database locks` note. ArrowDown selected the exact-title idea and Enter opened `Database locks`; focus stayed on the toolbar Projects button, not in the note/title. |
| A-1.5 | Fail | Imported set (as persona met it); hand-made retest: Pass | In the imported root `Database locks` note the `snapshot isolation` link was missing (moved into child `Reading order`). Activating it there displayed link text `snapshot isolation` but created a new empty note titled `MVCC` inside the `Database locks` project instead of opening the existing `MVCC` project. On the hand-made set, `snapshot isolation` opened the existing MVCC note with full content. |
| A-1.6 | Fail | Imported set (as persona met it); hand-made retest: Pass | Activating `Deadlocks > Detection` in the imported `Database locks` callout created a new empty `Deadlocks` note inside `Database locks` (Source mode, 0 words, linked from Database locks and Reading order); no Detection heading existed. On the hand-made set it opened `Deadlocks` scrolled to the `Detection` heading with text intact. |
| A-2.1 | Pass | Hand-made set | `Ctrl+K` search then ArrowDown/Enter opened `Database locks` (Enter first opened `Advisory locks`). Reading's Linked from listed exactly 7 notes: Advisory locks, Deadlocks, MVCC, Reading list, Row-level locks, Transaction isolation levels, Zero-downtime migrations. |
| A-2.2 | Partly | Hand-made set | App's 7 sources match the manifest's 7 rows one-for-one as note names. The incoming list shows only source-note buttons; it does not indicate that `Deadlocks` and `Zero-downtime migrations` link to `#Lock modes` (heading info absent from the UI list). |
| A-2.3 | Partly | Hand-made set | `Transaction isolation levels` opened from Database locks' incoming list as a normal note with its content. Browser Back left the app to `about:blank` (app URL never changes; no in-app back), so going back did not return to `Database locks`; reopening the app restored the note and a backlink click returned to Database locks. |
| A-2.4 | Pass | Hand-made set | `Idempotency keys` incoming list showed exactly the 9 manifest sources (in alphabetical order): Deadlocks, Exactly-once delivery, Halcyon Ledger architecture, Incident 2026-11-04 ledger lag, On-call runbook, Outbox pattern, Priya Raman, Saga pattern, Zero-downtime migrations. Keyboard search required ArrowDown ×3 because Enter first selected `Deadlocks`. |
| A-3.1 | Partly | Hand-made set | New note opened empty in Source mode in `Vault`, title input focused, location `Vault > Untitled`; after typing title it showed `Vault > Ledger replay drill` and footer "New notes go in Vault"; no existing note overwritten. Needed 1 pointer click on New note (60 Tab presses did not reach it) and a Tab from title to body. |
| A-3.2 | Partly | Hand-made set | Exact text was eventually entered: front matter, `## Before the drill`, `[!warnign]` misspelling, links and `[[Outbox patern]]` all present; autocomplete offered and inserted `Incident 2026-11-04 ledger lag` and `Idempotency keys`; Escape kept the typo. However Source auto-inserted `> ` after Enter on the quote line (typing exact next `> ` gave `> >`), and Enter on the empty quote line left `>` plus a new `> `; manual deletion was required. In Source, unresolved `[[Outbox patern]]` looks identical to valid links (no fainter styling). |
| A-3.3 | Pass | Hand-made set | Stopped typing; status reached `Saved` well within 5 seconds (checked immediately after typing: `Saved`). Reloading acted out the meeting and the draft persisted. |
| A-4.1 | Pass | Hand-made set | After reload the app reopened `Ledger replay drill`; switching to Source with Ctrl+E showed every line through `[[Outbox patern]]` exactly; editor usable for typing. |
| A-4.2 | Pass | Hand-made set | In Source changed `[!warnign]` to `[!warning]` and `[[Outbox patern]]` to `[[Outbox pattern|outbox relay]]` via autocomplete + `|outbox relay` before the closing `]]`; no note called `Outbox patern` was created. |
| A-4.3 | Pass | Hand-made set | Table typed exactly below the paragraph with a blank line before: header `| Step | Owner | When |`, separator, and both data rows; pipes/spaces preserved in Source. |
| A-4.4 | Pass | Hand-made set | Fenced `sql` block with exact three lines including straight single quotes around `'1 day'`; closing fence and `#payments #drills` on the final line; no escaping/re-indenting. |
| A-4.5 | Pass | Hand-made set | Reading mode showed properties tags (`payments`, `postgres`, `drills`) and status `draft` with no raw `---`; amber warning callout with icon and title `Never replay against production` (no literal `[!warning]`); 3-column table with 2 rows; monospace SQL block; links `Incident 2026-11-04 ledger lag`, `Idempotency keys`, `outbox relay`; tags `#payments` `#drills`. |
| A-4.6 | Pass | Hand-made set | Source text before reload and after reload matched the final Markdown string exactly (0 characters changed); reload reopened the note. |
| A-4.7 | Pass | Hand-made set | In Reading, each link opened the right existing note with content: `Incident 2026-11-04 ledger lag`, `Idempotency keys`, `Outbox pattern` (via `outbox relay`); returning to `Ledger replay drill` showed the new note again. |
| A-5.1 | Pass | Hand-made set | `Idempotency keys` Linked from listed 10 notes: the 9 originals plus `Ledger replay drill` once; activating `Ledger replay drill` in that list opened the new note. |
| A-5.2 | Pass | Hand-made set | `Outbox pattern` listed 10 (9 manifest sources + `Ledger replay drill` once); `Incident 2026-11-04 ledger lag` listed 6 (5 manifest sources + `Ledger replay drill` once); no duplicates. |
| A-5.3 | Pass | Hand-made set | `Database locks` still listed exactly the 7 old sources; `Ledger replay drill` was not added. |
| A-6.1 | Fail | Hand-made set | Map showed 22 cards total (all 20 original notes, plus root `Vault` and `Ledger replay drill`); 0 of 93 unique source-to-target link pairs appeared as connections. Only 21 hierarchy edges from `Vault` (`g.edge-group` all `data-edge-kind="hierarchy"`) were drawn. Default 112% clipped some cards; Fit map to overview (69%) showed all cards. |
| A-6.2 | Pass | Hand-made set | Selecting `Database locks` and opening its detail view → `Links 13` tab listed `LINKED FROM` exactly the 7 incoming notes: Advisory locks, Deadlocks, MVCC, Reading list, Row-level locks, Transaction isolation levels, Zero-downtime migrations. They were not shown on the map canvas itself, only in the card's detail Links tab. |
| A-6.3 | Pass | Hand-made set | MVCC card's detail showed the same note text as `MVCC.md`: properties, `Snapshot isolation` callout, SQL block, Visibility/Vacuum/Relations sections, `#postgres #mvcc`; no duplicate/empty copy created. |
| A-6.4 | Pass | Hand-made set | Ctrl+\\ returned from map to Notes at the same selected note `MVCC`; Reading content intact and Source text still exactly matched the original; tree count stayed 22. |
| A-6.5 | Partly | Hand-made set | Map itself showed no links or incoming counts. Its card detail Links tabs showed `Ledger replay drill` has 3 links (Incident 2026-11-04 ledger lag, Idempotency keys, Outbox pattern), and `Idempotency keys`/`Outbox pattern` each had 10 `LINKED FROM`; no hub ranking or visual connection existed, so the hub answer was not obtainable from the map alone within 1 minute (I knew which cards to inspect from the manifest). |
| A-7.1 | Partly | Hand-made set | Export → Markdown notes downloaded one UTF-8 file `Vault.md` (23,384 bytes) from `Vault`; it contains text for all 20 originals + `Ledger replay drill` (plus root `Vault`) but as one combined file, not one `.md` per note. |
| A-7.2 | Fail | Hand-made set | Only `Vault.md` was produced; 0 separate per-note Markdown files. Titles appear as `### Advisory locks`, `### Database locks`, etc., inside the single file; no `Database locks.md`, `MVCC.md`, ..., `Ledger replay drill.md`. |
| A-7.3 | Fail | Hand-made set | Diff: single merged file with added wrappers `# Vault`, `## Vault`, `### <title>` and one extra blank separator line after each note; every original is merged with others, and front matter is no longer at the top of its own file. After stripping the wrapper heading and separator blank line, all 20/20 section texts and the drill section matched the originals byte-for-byte. Exact diffs quoted under Findings F3. |
| A-7.4 | Pass | Hand-made set | Exported text contains 97 `[[` occurrences: all 94 manifest occurrences across the 20 originals match source/target/heading/alias 94/94; `Ledger replay drill` has its 3 links exact: `Incident 2026-11-04 ledger lag`, `Idempotency keys`, `Outbox pattern\|outbox relay`. |
| A-7.5 | Fail | Hand-made set | Fresh folder `roundtrip-vault` held only `Vault.md`; needed 21 files (20 original `.md` + `Ledger replay drill.md`). Cannot replace the vault without editing; all 21 would need to be extracted/renamed from the combined file (wrappers removed) — Vault.md itself is not a usable per-note vault. |

## 4. Findings

### F1 — Import cannot bring in a folder/vault of notes (High, Missing feature)

**Reproduce:** Projects → Import project → choose `Database locks.md`; preview shows 4 ideas and importing creates a project with 4 notes. Drop 20 `.md` files on the dialog: alert "Drop one file at a time. Each file becomes its own project." The file input has no `multiple` attribute. Import three notes one at a time: three separate projects; importing `Database locks.md` moves the lock-mode table, SQL block, inline tags and `snapshot isolation` link out of the `Database locks` note into child notes `Lock modes` and `Reading order`.

**Expected:** The import preview shows the 20 notes and they all arrive together in one project/notes set with contents intact (A-1.2/A-1.3).

**Observed:** 0 of 20 arrive together; each file is a separate project and each note is parsed as an outline split at headings/list items. `Database locks` root has only properties, intro, callout and `Deadlocks#Detection`; table, SQL and inline tags are in `Lock modes`. Links to notes not in the same project (`snapshot isolation`, `Deadlocks#Detection`) create new blank notes (`MVCC`, `Deadlocks`) inside the project instead of opening existing notes.

**Evidence:** [import dialog after dropping 20 files](images/arjun-import-single-file.png); preview snapshots showed `Database locks — 4 ideas`; after import, project switcher listed `Database locks 4 ideas`, `MVCC 7 ideas`, `Exactly-once delivery 4 ideas`; source of imported Database locks had no table/SQL/inline tags.

### F2 — Map draws no `[[wikilink]]` connections (High, Missing feature)

**Reproduce:** Open the `Vault` project in Mind map and inspect edges; or read the map DOM: 21 `g.edge-group` elements, all `data-edge-kind="hierarchy"` (root `Vault` → its 21 child cards). No edge or indicator represents the 93 wikilink pairs. Selecting cards shows links only in Node Detail View → Links tab.

**Expected:** The map shows the 20 notes as cards and every one of the 93 unique source-to-target link pairs as visible connecting lines distinguishable from containment, so hub notes and incoming links can be seen from the map (A-6.1, A-6.5).

**Observed:** All 22 cards appear as a radial tree; 0/93 link pairs are drawn. `Database locks` card has no visible incoming links on the map; its 7 incoming notes are only readable after opening the details Links tab. Hub question ("most incoming links") cannot be answered from the map visual; per-card Links tabs show `Idempotency keys` and `Outbox pattern` each with 10 `LINKED FROM` only if inspected one by one.

**Evidence:** [map rendered as hierarchy only](images/arjun-map-no-links.png); DOM counts 21 hierarchy edges, 0 other edge kinds.

### F3 — Project Markdown export is one merged file with added wrappers, not per-note files (High, Missing feature)

**Reproduce:** Projects → Export project → Markdown notes → Download Markdown. Downloaded `Vault.md` (23,384 bytes) from `Vault` containing 20 originals + drill + root Vault. Splitting the file by its `### <title>` headings and diffing each section against `arjun-files/notes/` produced only these differences for every note:

```diff
--- original/Advisory locks.md
+++ exported/Vault.md (section ### Advisory locks)
@@ -1,3 +1,6 @@
+### Advisory locks
+
 ---
 title: Advisory locks
 aliases: [pg_advisory_lock]
@@ -24,3 +27,4 @@
 ... #postgres #operations
+
```

and at the top of the single file:

```diff
+# Vault
+
+## Vault
+
+Root node of the mind map.
+
```

The same pattern applies to all 20 originals and to the new note: `### Ledger replay drill` plus a blank line before `---`, and one extra blank line after the final line (e.g. after `#payments #drills`). No other per-note text differences: 20/20 original sections and the drill section are byte-for-byte equal after stripping those wrappers/separators; all 94 manifest links and 3 new links (97 total) are intact.

**Expected:** 20 original notes recoverable as separate Markdown files with original titles plus `Ledger replay drill.md`; every exported original identical to its original file, no added wrapper or merged notes (A-7.2, A-7.3, A-7.5).

**Observed:** Exactly one file `Vault.md` (0 separate files); front matter sits under a wrapper heading inside a combined document; fresh folder has 1 file instead of 21; all 21 notes would need to be extracted/re-headered to replace the vault, so the round trip fails.

**Evidence:** [format choice says "One text file of every idea and its notes"](images/arjun-export-single-file.png); file listing of `roundtrip-vault` = `['Vault.md']`; `[[` count 97.

### F4 — Find ranks body mentions above the exact-title note (Medium, Hard to use)

**Reproduce:** In Notes, press `Ctrl+K`, type `Database locks`; the selected result is `Advisory locks` (a note whose body mentions `[[Database locks]]`), second result is `Database locks`; press Enter → opens `Advisory locks`. Likewise type `Idempotency keys`: selected result is `Deadlocks`, exact-title `Idempotency keys` is fourth; ArrowDown ×3 needed.

**Expected:** A keyboard-first user typing a note name gets that note selected/opened by Enter.

**Observed:** The finder appears to order matching notes by creation/alphabetical order, not title relevance; opening by name takes extra arrow-key steps and Enter opens the wrong note. Reproduced twice (both searches).

**Evidence:** Finder status text: `0 projects · 8 ideas. Selected idea: Advisory locks` for query `Database locks`; list order: Advisory locks, Database locks, Deadlocks, MVCC, Reading list, Row-level locks, Transaction isolation levels, Zero-downtime migrations. For `Idempotency keys`: `Selected idea: Deadlocks`, Idempotency keys 4th.

### F5 — Source editor auto-continues blockquotes and fights verbatim Markdown typing (Medium, Hard to use)

**Reproduce:** In Source mode type `> [!warnign] Never replay against production`, press Enter, then type the next line exactly as `> Use the staging snapshot...`. The editor has auto-inserted `> `, so the line becomes `> > Use...`. Press Enter on the resulting empty `> ` line: it leaves a line `>` and adds another `> ` instead of exiting the quote; deleting the auto-inserted `> ` with Backspace also removes the line break.

**Expected:** Every typed character appears in the Source editor and nothing changes the raw Markdown being typed (A-3.2), especially in Source mode.

**Observed:** Extra `> ` characters were auto-inserted; I had to select/delete two characters manually and use Home+Delete to preserve the blank line. Final raw text was exact after these corrections, so no permanent corruption, but typing the plan's exact text did not produce the expected text unaided. Also unresolved `[[Outbox patern]]` has identical styling to resolved links in Source (no fainter look).

**Evidence:** Snapshots after typing line 2 showed `> > Use the staging snapshot from`; pressing Enter on the empty `> ` line gave lines `>` and `> `.

### F6 — Browser Back leaves the app instead of returning to the previous note (Medium, Bug)

**Reproduce:** Open `Database locks` → from Linked from click `Transaction isolation levels` → press browser Back (or `page.goBack()`).

**Expected:** Going back returns to `Database locks` (A-2.3).

**Observed:** The browser navigated away from the single-page app to `about:blank`; URL remained `http://localhost:4106/` throughout. There is no in-app back control; the note location breadcrumb only goes to project root. Reopening the app restored the last note, and a backlink click was needed to return.

**Evidence:** `page.goBack()` navigated to `about:blank`; `history.length` was 2; after reopening URL restored `Transaction isolation levels`.

### F7 — New account starts with a sample project, not an empty workspace (Low/Medium, Hard to use)

**Reproduce:** Create a fresh account and look at the workspace before creating anything.

**Expected:** Clear empty state with an obvious way to start or bring in an existing file; no pre-made sample project (A-1.1).

**Observed:** Account opened onto saved sample project `arjun_tester's First Mind Map` with 3 ideas and a `Start here` note (458 chars of onboarding). No import/start-existing action visible on the workspace; import is hidden inside Projects → Import project. The sample project remains alongside the user's projects and appears in Find project results.

**Evidence:** Initial snapshot: button "Projects": Project arjun_tester's First Mind Map; notes tree Start here / Collect ideas / Tidy the map; `scene1-initial` and `scene1-notes-empty` screenshots in lab shots; after cleanup project switcher still listed `arjun_tester's First Mind Map 3 ideas`.

### F8 — Advertised Ctrl+\\ shortcut does nothing while Source editor has focus (Low, Bug)

**Reproduce:** In Notes with `MVCC` open in Source mode and cursor in the editor, press Ctrl+\\ twice; view stays Notes. Clicking the Mind map view button works. (From Reading mode Ctrl+\\ worked.)

**Expected:** The toolbar tooltip says "Switch with Notes (Ctrl+\)" and A-6.1 offers Ctrl+\\ to switch to Mind map.

**Observed:** Both presses were ignored while the CodeMirror editor had focus; required a pointer click on Mind map view.

**Evidence:** `Mind map view` `aria-pressed` stayed `false` after two Ctrl+\\ presses; true only after clicking the button.

### F9 — Incoming list is note-level only, no heading context (Low, Hard to use)

**Reproduce:** Open `Database locks` and read Linked from; compare with `links-manifest.csv` rows where `heading` is `Lock modes` for `Deadlocks` and `Zero-downtime migrations`.

**Expected:** A-2.2 expected the incoming list to match the manifest rows including the heading links.

**Observed:** The 7 source names are correct, but the list shows only note buttons; there is no indication that `Deadlocks` and `Zero-downtime migrations` point to `#Lock modes`. (Heading navigation itself works when following the link in the note.)

**Evidence:** Reading Linked from rows: Advisory locks, Deadlocks, MVCC, Reading list, Row-level locks, Transaction isolation levels, Zero-downtime migrations; no heading text.

## 5. What worked well

- **Pasted Markdown is preserved exactly.** All 20 originals created by New note + paste were verified equal to the source files; after reload, `MVCC` and `Ledger replay drill` Source text still matched byte-for-byte (0 characters changed).
- **Typing the new note produced exact final Markdown.** Despite the source-editor friction, after correction the final `Ledger replay drill` note matched the specified Markdown exactly across front matter, callout, alias link, table, SQL block and tags, both before and after reload.
- **Reading mode renders the note well.** Front-matter properties (tags and status), warning callout with amber icon and title, 3-column table, monospace SQL code block, alias link text `outbox relay`, inline tags and clickable links all displayed correctly.
- **Wikilink autocomplete is helpful.** Typing `[[Incident`, `[[Idempotency` and `[[Outbox` offered the matching note first and accepted with Enter inserted the closing `]]`; Escape respected the deliberate `Outbox patern` typo.
- **Links and backlinks are accurate on the hand-made set.** 5/5 links tested on the hand-made set opened the right existing note; alias link opened `MVCC`; heading link `Deadlocks#Detection` opened `Deadlocks` scrolled to the `Detection` heading; backlinks showed exactly 7 for `Database locks`, 9→10 for `Idempotency keys`, 10 for `Outbox pattern`, 6 for `Incident 2026-11-04 ledger lag`, with no duplicates and the new note not wrongly added to `Database locks`.
- **Saving is fast.** Save status showed `Saved` immediately after typing (well under the 5-second expectation) and survived reload/reopen.
- **Card detail Links tab is well organised.** It clearly separates `Connected ideas` (parent), `LINKS TO` and `LINKED FROM`, and made outgoing/incoming Markdown links readable without opening other notes.

## 6. Measurements

- **20 notes together after Scene 1:** 0 of 20; files imported in character before stopping: 3 (one at a time, each became its own project and split into 4/7/4 notes).
- **Goal 1 time and first wrong turn:** about 20–25 seconds of browser time from opening the project switcher to seeing the first import result (timestamps 17:50:05–17:50:26 including failed multi-select and drop attempts); first wrong turn was the import dialog refusing 20 files ("Drop one file at a time. Each file becomes its own project.") and the single-file preview splitting `Database locks.md` into 4 ideas instead of notes. Files imported one at a time: 3.
- **Link integrity on import (persona-met set):** 0 of 2 links checked in A-1.5/A-1.6 opened the correct existing note (both created new blank notes `MVCC`/`Deadlocks` in the wrong project). Retest on hand-made set: A-1.5 1/1 and A-1.6 1/1 correct; A-4.7 3/3 correct (5/5 on hand-made set overall).
- **Backlink counts shown:** `Database locks` 7 (expected 7); `Idempotency keys` before 9 (expected 9), after 10 (expected 10); `Outbox pattern` 10 (expected 10); `Incident 2026-11-04 ledger lag` 6 (expected 6).
- **New note:** characters lost/changed after save and reload: 0 (target 0). Reading elements rendered correctly: front-matter properties yes, warning callout yes, table yes, SQL code block yes, 3 links/tags yes (5/5). Three links opened right notes: 3/3. Pointer clicks used to create and type the note: 1 (New note button; typing, autocomplete, mode switches and reload used keyboard only).
- **Map:** 20 of 20 original notes visible as cards (22 cards total including root `Vault` and drill); 0 of 93 unique source-to-target link pairs visible as connections (only 21 hierarchy edges). Incoming links to `Database locks`: 7 nameable only via card detail Links tab (not visible on map). Hub notes: not answerable from map within 1 minute; card detail Links tabs showed 10 `LINKED FROM` for both `Idempotency keys` and `Outbox pattern`. New note's 3 links shown in its Links tab: yes.
- **Export:** original notes whose exported text matches original exactly: 0/20 as separate files; inside the single combined file, 20/20 sections match byte-for-byte after removing added wrapper heading and separator blank line. Original link occurrences preserved unchanged: 94/94. New note text and 3 links match: yes (inside combined file after stripping wrapper/separator). Total exported `[[` count: 97. Can replace vault folder without edits: no. Files that would need edits: all 21 notes would have to be split/renamed/re-headered out of `Vault.md` (1 file produced; 21 needed).
- **One-line verdicts:** Goal 1: "No — Foristo's import turns each note into its own outline project and won't take my folder or 20 files." Goal 2: "Yes on the hand-made set — typed Markdown survived reload exactly, though Source fought my blockquotes." Goal 3: "Yes on the hand-made set — backlinks are accurate (7 and 9→10), though Find opens the wrong note first." Goal 4: "No — it's a tree, not a link map; it shows none of my 93 links." Goal 5: "No — export is one merged file with added headings, not my 21 files back."
- **Exact quote answering "So it's a folder tree with extra steps?":** "From the map alone I can't see a single one of my wikilinks — it's just a tree hanging off 'Vault'. The Links tab on a card shows its links, but nothing on the map tells me which note is the hub, so yes: it's a folder tree with extra steps, and it can't even give me my folders back."

## 7. Limits of this test

- This was a scripted Chromium desktop browser at the lab's default window size, not a person; my typing speed, timing (about 20–25 s browser time for the failed import) and pointer-click counts reflect automation, and I cannot judge visual beauty or subjective feel.
- Scene 1 was tested as the persona met it on the imported projects. After recording that, the three failed import projects were deleted out of character and the 20 notes were created by hand in one project `Vault`; Scenes 2–7 (and the A-1.5/A-1.6 retests) therefore judge the app's behaviour on that hand-made set, not on the import. The hand-made project also has an extra root note `Vault` created with the project, which appears in the map and export.
- In character only 3 of the 20 files were imported one at a time, per his import-patience limit; the remaining 17 were not imported via the import path.
- The "real paste" for the hand-made notes used the browser clipboard and Ctrl+V; the file chooser and drag-drop were simulated through Playwright's file chooser and drop events, which is representative of those UI actions but not a physical OS drag.
- No app source, tests or guide were read during the test; findings come from observed UI/DOM text, snapshots, screenshots and downloaded files. Three screenshots were copied to the reports image folder; all other lab screenshots remain in the lab shots directory.
