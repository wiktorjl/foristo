# Arjun, the linker: a testing day

## The day in brief

Arjun Mehta, a backend engineer who has 2,400 Markdown notes in Obsidian and has never made a mind map, tries Foristo on a colleague's recommendation. He wants to see whether his Obsidian vault can live here: bring in 20 interlinked notes, type a new note that joins three of them, check what points to an old note, see whether the map shows him anything his links did not, and finally get his Markdown back out and diff it against the originals. He expects to be unimpressed, works from the keyboard, and will give up on a goal the moment his Markdown is altered or his files cannot come back out the way they went in.

## Setup

- **Persona:** Arjun Mehta, 38, backend engineer at Halcyon Ledger. He/him. Linux laptop, keyboard first, `main` device (desktop browser window). Established Obsidian user; never used Foristo or any mind-mapping app.
- **Account and app:** Start the lab for `arjun` (`lab.mjs start arjun`). Use a new account with an empty workspace and no AI models, transcription or web search configured. If the app asks, sign up or sign in with a fresh account; do not set up Lena or any AI.
- **State at the start of the day:** Signed in to an empty Foristo workspace with no projects. His 20-note Obsidian vault subset is on disk; Foristo has never seen these notes.
- **Files:** Already generated at
  `docs/persona-testing/lab/work/arjun-files/`
  - `notes/` contains **20** UTF-8 Markdown files, one per note:
    `Advisory locks.md`, `Connection pooling.md`, `Database locks.md`, `Deadlocks.md`, `Distributed transactions.md`, `Event sourcing.md`, `Exactly-once delivery.md`, `Halcyon Ledger architecture.md`, `Idempotency keys.md`, `Incident 2026-11-04 ledger lag.md`, `MVCC.md`, `On-call runbook.md`, `Outbox pattern.md`, `Postgres extensions.md`, `Priya Raman.md`, `Reading list.md`, `Row-level locks.md`, `Saga pattern.md`, `Transaction isolation levels.md`, `Zero-downtime migrations.md`.
  - Across those 20 notes: **20 front-matter blocks** (all have `title`, `aliases`, `tags`, `created`, `status`), **20 callouts** (one per note, several types such as `warning`, `tip`, `info`, `note`, `abstract`), **13 tables**, **20 fenced code blocks** (SQL, YAML, Python, Bash, text, ini), **38 inline #tags** in addition to front-matter tags, and **94 `[[wikilink]]` occurrences** forming **93 unique source-to-target pairs**. Of the 94 links, **4 point to a heading** (for example `[[Deadlocks#Detection]]`) and **2 use a display alias** (`[[MVCC|snapshot isolation]]`, `[[Exactly-once delivery|at-least-once plus dedupe]]`). Every note has at least one outgoing and one incoming link.
  - `links-manifest.csv` is the manifest of all links. Header: `source,target,heading,alias,line,context`. It has **94 data rows**, one per `[[link]]` occurrence. Use it to check incoming links and export integrity.
  - Incoming links for `Database locks.md` in the manifest: **7** occurrences from 7 notes: `MVCC`, `Row-level locks`, `Advisory locks`, `Deadlocks` (to `#Lock modes`), `Transaction isolation levels`, `Zero-downtime migrations` (to `#Lock modes`), `Reading list`.
  - Incoming links for `Idempotency keys.md` in the manifest: **9** occurrences from 9 notes: `Deadlocks`, `Outbox pattern`, `Exactly-once delivery`, `Saga pattern`, `Zero-downtime migrations`, `Incident 2026-11-04 ledger lag`, `Halcyon Ledger architecture`, `Priya Raman`, `On-call runbook`.
  - If the folder is ever missing, regenerate it with `node docs/persona-testing/fixtures/arjun.mjs docs/persona-testing/lab/work/arjun-files`; do not edit the notes by hand.
- **Honesty and continuation:** Clock times below are narrative. Do not wait real minutes for the stand-up; act out leaving and returning by waiting for the save status to settle, then reloading or closing and reopening the tab. If Scene 1 ends with fewer than 20 notes brought into the workspace, record the persona's result first; after that the tester may continue **out of character, marked as such**, importing the remaining notes one at a time so that Scene 7 can check export for all 20 originals. Never use an API or hidden control to make a step pass.

## The day

### Scene 1 - 08:40, kitchen table, first look before leaving for the office
*Reason: A colleague recommended Foristo last week. Arjun has a copy of 20 notes from his vault on his laptop and wants to see how Foristo takes them.*

1. **A-1.1** "Let me see what a fresh workspace looks like before I put anything in." Look at the opened workspace without creating anything.
   - **Expected:** A clear empty state with an obvious way to start or bring in an existing file; no pre-made sample project, no AI setup prompt blocking the way.
2. **A-1.2** "Bring my `arjun-files/notes` folder into Foristo as my vault." Use the app's import-project path in the project switcher (beside New project). Choose the 20 `.md` files from `docs/persona-testing/lab/work/arjun-files/notes/` — try selecting all 20 in the file picker or dropping the folder if the dialog allows it.
   - **Expected:** The import preview shows `Database locks`, `MVCC`, `Exactly-once delivery` and the rest of the 20 notes before importing; after importing, all 20 titles are in one place (one project or one notes set) with their contents, not just the first file.
3. **A-1.3** "OK, are all 20 here together?" Look through the project/notes list for the 20 titles from Setup and open `Database locks`.
   - **Expected:** All 20 notes are present together; `Database locks` opens showing its title, its YAML front matter as properties (`aliases: DB locks, lock notes`; `tags: databases, postgres, evergreen`; `status: evergreen`), its `> [!warning] Lock ordering` callout, the three-row lock-mode table, the SQL code block, and the inline tags `#databases #postgres`.
4. **A-1.4** "Open `Database locks` from the keyboard, no mouse." If it is not already open, use Find (`Ctrl+K`) and type `Database locks`, then press `Enter`.
   - **Expected:** `Database locks` opens as a note; focus is in the note content or on its title, ready for keyboard use.
5. **A-1.5** "Check an alias link works." In `Database locks`, find the link rendered as `snapshot isolation` (written `[[MVCC|snapshot isolation]]` in the note) and activate it.
   - **Expected:** The `MVCC` note opens, not a new empty note called "snapshot isolation"; the link text shown is `snapshot isolation`.
6. **A-1.6** "Check a heading link works." Go back to `Database locks` and activate the link in the `Lock ordering` callout written `[[Deadlocks#Detection]]`.
   - **Expected:** The `Deadlocks` note opens and the view lands on its `Detection` heading (or the `Detection` section is in view), with the original note text intact.

### Scene 2 - 09:05, desk at Halcyon Ledger, before stand-up
*Reason: Before the meeting he wants to confirm the imported notes still behave like his vault and that he can see which notes point to `Database locks`.*

1. **A-2.1** "Show me every note that points to `Database locks`." Open `Database locks` (use keyboard search by name) and find its incoming-links/backlinks area.
   - **Expected:** Exactly 7 source notes are listed: `MVCC`, `Row-level locks`, `Advisory locks`, `Deadlocks`, `Transaction isolation levels`, `Zero-downtime migrations`, `Reading list` — no missing notes and no invented extras.
2. **A-2.2** "Check that against my manifest." Read the `links-manifest.csv` rows whose `target` is `Database locks` and compare with A-2.1.
   - **Expected:** The app's list matches the manifest's 7 rows one-for-one, including that `Deadlocks` and `Zero-downtime migrations` link to a heading (`Lock modes`).
3. **A-2.3** "Open one of those sources from the list." From the incoming list for `Database locks`, open `Transaction isolation levels`.
   - **Expected:** `Transaction isolation levels` opens as a normal note with its content; it is the same imported note, and going back returns to `Database locks`.
4. **A-2.4** "What points to `Idempotency keys` before I add my new note?" Open `Idempotency keys` by keyboard and check its incoming links.
   - **Expected:** Exactly the 9 source notes from the manifest: `Deadlocks`, `Outbox pattern`, `Exactly-once delivery`, `Saga pattern`, `Zero-downtime migrations`, `Incident 2026-11-04 ledger lag`, `Halcyon Ledger architecture`, `Priya Raman`, `On-call runbook`.

### Scene 3 - 09:25, desk, five minutes before stand-up
*Reason: He wants to write a short replay-drill checklist that ties together three old notes. He types Markdown straight into a new note.*

1. **A-3.1** "Make a new note called `Ledger replay drill` in the same place as the imported notes." Use Notes and its new-note action from the keyboard; type the title `Ledger replay drill`.
   - **Expected:** A new note titled `Ledger replay drill` opens, empty, in Source mode with the cursor ready in the body; the sidebar footer or location shows where it lives. No existing note was overwritten.
2. **A-3.2** "Type the front matter, heading and opening paragraph, including my deliberate typos." Type this exact text from the keyboard (do not paste the whole note):
   ```markdown
   ---
   tags: [payments, postgres, drills]
   status: draft
   ---
   ## Before the drill

   > [!warnign] Never replay against production
   > Use the staging snapshot from [[Incident 2026-11-04 ledger lag]].

   Every replay request must already carry an [[Idempotency keys]] header. Check the relay queue with [[Outbox patern]].
   ```
   When the `[[` autocomplete opens, use it where it suggests a real note (`Incident 2026-11-04 ledger lag`, `Idempotency keys`); for the misspelled `Outbox patern`, type it as written (press `Escape` if a suggestion would replace the typo).
   - **Expected:** Every typed character appears in the Source editor: front matter between `---` lines, `## Before the drill`, the callout with `warnign` still misspelled, the first link to the Incident note, and the misspelled `[[Outbox patern]]` (which looks unresolved/fainter than the valid link). No keystrokes are lost and nothing is auto-corrected.
3. **A-3.3** "Stand-up is starting — leave it there." Stop typing; wait up to 5 seconds for the note's save status to read Saved or equivalent (if it stays Saving/unsaved, record it). Then act out the 20-minute meeting by reloading or closing and reopening the tab after the save; no real-time wait is required.
   - **Expected:** The note reaches a saved state before he leaves; the draft is not left only as an unsaved warning.

### Scene 4 - 10:05, desk, back from stand-up
*Reason: He returns to finish the note, fix his typos, add the table, SQL block and tags, and check that the three old notes are reachable.*

1. **A-4.1** "Pick up where I left off." Reopen the app/tab to the `Ledger replay drill` note (find it by name from the keyboard if it did not reopen).
   - **Expected:** The note still exists and contains every line typed in A-3.2 through `[[Outbox patern]]`, with the cursor or view usable for editing; nothing was lost when he left.
2. **A-4.2** "Fix my two typos." In Source, change `[!warnign]` to `[!warning]`, and change `[[Outbox patern]]` to `[[Outbox pattern|outbox relay]]` (accept the autocomplete for `Outbox pattern`, then type `|outbox relay` and close `]]`).
   - **Expected:** The raw text now reads `> [!warning] Never replay against production` and ends the paragraph with `[[Outbox pattern|outbox relay]].`; no note called "Outbox patern" was created.
3. **A-4.3** "Add the steps table." Below the paragraph, type exactly:
   ```markdown
   | Step | Owner | When |
   | --- | --- | --- |
   | Seed staging | Arjun | 10:00 |
   | Replay batch | Priya | 10:30 |
   ```
   - **Expected:** The table is in the editor with all three header cells, the separator row and both data rows; pipes and spaces are as typed, with a blank line before it.
4. **A-4.4** "Add the SQL check and my tags." Below the table, type exactly:
   ````markdown
   ```sql
   SELECT key, attempts
   FROM idempotency_keys
   WHERE created_at > now() - interval '1 day';
   ```

   #payments #drills
   ````
   - **Expected:** The fenced block starts with three backticks and `sql` and closes with three backticks; the SQL is exactly those three lines including the single quotes around `1 day`; the two inline tags are on the final line. Nothing is escaped, re-indented or dropped.
5. **A-4.5** "Read it as a note." Save if needed, then switch to Reading mode (for example `Ctrl+E`).
   - **Expected:** Reading mode shows: the front-matter properties `tags` (`payments`, `postgres`, `drills`) and `status` (`draft`) without raw `---` lines; the warning callout with its icon/colour and title `Never replay against production` (no literal `[!warning]`); a rendered 3-column table with the two rows; a rendered SQL code block in monospace; three clickable links `Incident 2026-11-04 ledger lag`, `Idempotency keys`, `outbox relay`; and the tags `#payments` and `#drills`.
6. **A-4.6** "Make sure the raw Markdown is still what I typed." Switch back to Source (or Live preview) and check the whole note against the final Markdown below; then reload the page and reopen the note.
   - **Expected:** The Source text is exactly the Markdown below (with no rewriting of quotes, fences, table spacing, front matter or links), and it is still there after reload:
     ````markdown
     ---
     tags: [payments, postgres, drills]
     status: draft
     ---
     ## Before the drill

     > [!warning] Never replay against production
     > Use the staging snapshot from [[Incident 2026-11-04 ledger lag]].

     Every replay request must already carry an [[Idempotency keys]] header. Check the relay queue with [[Outbox pattern|outbox relay]].

     | Step | Owner | When |
     | --- | --- | --- |
     | Seed staging | Arjun | 10:00 |
     | Replay batch | Priya | 10:30 |

     ```sql
     SELECT key, attempts
     FROM idempotency_keys
     WHERE created_at > now() - interval '1 day';
     ```

     #payments #drills
     ````
7. **A-4.7** "Do the three links go to the three old notes?" In Reading mode activate each of the three links in turn, returning to `Ledger replay drill` between them.
   - **Expected:** Each opens the correct existing note — `Incident 2026-11-04 ledger lag`, `Idempotency keys`, `Outbox pattern` — with its original content, not a new blank note or a "not found" message; returning shows `Ledger replay drill` again.

### Scene 5 - 10:35, desk, a colleague stops by to ask how he links notes
*Reason: Arjun wants to show that incoming links are automatic and now include the new note.*

1. **A-5.1** "What points to `Idempotency keys` now?" Open `Idempotency keys` from the keyboard and look at its incoming links/backlinks.
   - **Expected:** All 9 original sources from the manifest plus `Ledger replay drill` — 10 in total — and activating `Ledger replay drill` in that list opens the new note.
2. **A-5.2** "Check the other two old notes I linked." Open `Outbox pattern` and then `Incident 2026-11-04 ledger lag` and check incoming links on each.
   - **Expected:** `Outbox pattern` lists its 9 manifest sources plus `Ledger replay drill` (10); `Incident 2026-11-04 ledger lag` lists its 5 manifest sources plus `Ledger replay drill` (6). Each shows the new note's title exactly once and no duplicates.
3. **A-5.3** "Show me the full set that points to `Database locks` again." Open `Database locks` and check its incoming list.
   - **Expected:** Still exactly the 7 old source notes from A-2.1 (the new note does not link to `Database locks`, so it is not added).

### Scene 6 - 11:10, desk with the colleague looking over his shoulder
*Reason: The colleague says "So it's a folder tree with extra steps?" Arjun opens the map view to see whether the linked notes form a useful picture.*

1. **A-6.1** "Show these notes as a map." Open `Database locks` in Notes if needed, then switch to Mind map (for example `Ctrl+\` or Show on mind map).
   - **Expected:** The map shows the vault's 20 notes as cards/ideas in one view, and the `[[links]]` appear as connections/relationships between the right cards — every one of the 93 unique source-to-target link pairs from the manifest has a visible connecting line (dashed or otherwise distinguishable from containment).
2. **A-6.2** "From the map alone, which notes point to `Database locks`?" Select or inspect the `Database locks` card and its connections without opening other notes.
   - **Expected:** The map makes the 7 incoming notes from A-2.1 visible from `Database locks` (for example through incoming connections or a links list on the card); he can name them without going back to Notes.
3. **A-6.3** "Open a neighbour." From the map, select or open the card for `MVCC` and check its content.
   - **Expected:** `MVCC` opens or shows details with the same note text as the imported `MVCC.md`, including its callout, SQL block and tags; no duplicate or empty copy is created.
4. **A-6.4** "Go back to writing." Switch from Mind map back to Notes (keyboard).
   - **Expected:** Notes opens the same selected note (`MVCC` or whichever was selected) with its content, and the map view preference/navigation did not alter the note text or create extra notes.
5. **A-6.5** "Does the map tell me anything my links did not?" Using the map, answer: which note has the most incoming links, and which three notes connect `Ledger replay drill` to the old vault? Record his verbatim answer and whether he answered within 1 minute.
   - **Expected:** The map shows `Idempotency keys` and `Outbox pattern` as the most-linked hubs (9 original incoming each; 10 with the new note) and shows the new note's 3 connections, so he can answer both questions from the map; otherwise record that the map adds nothing he could not get from links.

### Scene 7 - 11:40, desk, before lunch
*Reason: Before deciding whether to trust Foristo with his vault, he wants his Markdown back out and compared with what he put in.*

1. **A-7.1** "Export my notes as Markdown." Use the app's project export and choose Markdown notes for the project holding the imported notes and the new note. If the notes ended up spread over several projects, export each project that contains one of the 20 originals or `Ledger replay drill`, one at a time. Save every downloaded file under `docs/persona-testing/lab/work/arjun/` and list the downloaded filenames.
   - **Expected:** The download(s) complete without error and open as UTF-8 text; the exported material includes all 20 original notes plus `Ledger replay drill` (one `.md` file per note when all 20 arrived together; if they were in separate projects, one export per project still yields them all).
2. **A-7.2** "Are the filenames and count right?" Check the exported files (unpack or inspect them if an export is a single combined file) for the 20 original titles from Setup and the new note title.
   - **Expected:** The 20 original note names are recoverable as 20 separate Markdown files with the same titles as the originals (`Database locks.md`, `MVCC.md`, ...), plus `Ledger replay drill.md`.
3. **A-7.3** "Diff the text against my originals." Compare each exported original note with its file in `arjun-files/notes/` using a text diff; also compare the exported `Ledger replay drill` with the final Markdown in A-4.6.
   - **Expected:** Every exported original note is identical to its original file: front matter, callout syntax and types, tables, code fences, tags, blank lines and `[[links]]` unchanged (a single trailing newline difference may be ignored only if the tester says so). The new note is identical to the final typed Markdown. Any rewritten heading level, added wrapper, merged notes or changed link spelling is a failure.
4. **A-7.4** "Count the links in what came out." Search the exported text for `[[` occurrences and compare against the manifest.
   - **Expected:** Across the 20 exported originals, all 94 link occurrences remain with the same source, target, heading and alias as `links-manifest.csv`; the new note still has its 3 links (`Incident 2026-11-04 ledger lag`, `Idempotency keys`, `Outbox pattern|outbox relay`). Total across everything exported: 97 occurrences.
5. **A-7.5** "Could I drop this back into Obsidian and carry on?" Create a fresh folder in the lab directory, put the exported files there, and compare the file list and text with `arjun-files/notes/` plus the new note.
   - **Expected:** The exported folder can replace his vault folder with no editing: 20 original `.md` files byte-for-byte equivalent in content, one new `.md` file, all 97 links intact, and no extra files needed to read them. Record which files, if any, would need edits.

## Persona limits

- **Keyboard first:** In Scene 1 he opens notes by name from the keyboard and does not use the mouse except in the operating system's file chooser. In Scene 3 and 4 he types the Markdown from the keyboard (no pasting the whole note). If a step in Scene 1 or the typing in Scene 3 needs more than 2 pointer clicks outside a file chooser, count it as a wrong turn.
- **Import patience:** He tries at most two ways to bring in the 20 notes together (multi-select/folder drop, then importing files one by one). If after importing 3 files one at a time they do not share one set of notes, he stops importing in character (max 3 files), records the failure, and does not spend the day importing 17 more one by one.
- **Markdown integrity:** Any change to his typed Markdown after save/reload, or any loss of front matter, callout, table, code fence or `[[link]]` syntax, is an immediate give-up on that goal; record the exact diff.
- **Wrong turns:** He gives up on a goal after 3 wrong turns (for example, a link opening a blank note counts as one, a note not found counts as one, a lost keystroke counts as one). He does not open unrelated settings, themes, templates, AI/Lena, colors or shapes.
- **Patience with speed:** He expects a note or project to open within 2 seconds and a save to settle within 5 seconds; if something takes longer, note the time and whether he waited.
- **Round-trip test is pass/fail:** He will only call the notes usable here if the exported Markdown can replace his originals without editing. A single combined Markdown file instead of his folder of files is a failure even if the words are present.

## What to measure

- Number of the 20 notes that arrived together in one project/notes set after Scene 1 (out of 20); number of files he imported in character before stopping.
- Time and first wrong turn for Goal 1: seconds from starting A-1.2 to the state checked in A-1.3 (or to when he gives up), and how many of the 20 files he had to import one at a time.
- Link integrity on import: of the links checked in A-1.5, A-1.6 and A-4.7, how many opened the correct existing note (out of the links tried); backlink counts shown for `Database locks` (expected 7), `Idempotency keys` before and after (expected 9 then 10), `Outbox pattern` (10) and `Incident 2026-11-04 ledger lag` (6).
- New note: number of characters lost or changed after save and reload (target 0); which of the five Markdown elements render correctly in Reading (front-matter properties, warning callout, table, SQL code block, 3 links/tags); whether the 3 links open the right notes (target 3 of 3); number of pointer clicks used to create and type the note.
- Map: number of the 20 notes visible as cards on the map in A-6.1 (out of 20); number of the 93 unique source-to-target link pairs visible as connections (out of 93); whether he could name the inbox links to `Database locks` and the two hub notes from the map within 1 minute.
- Export: number of original notes whose exported text matches the original exactly (out of 20); number of the 94 original link occurrences preserved unchanged (out of 94); whether the new note's text and 3 links match (yes/no); total exported `[[` count (expected 97); whether the export can replace the vault folder without edits (yes/no); number of files that would need edits.
- His one-line verdict on each of the 5 goals and the exact quote answering "So it's a folder tree with extra steps?"

## Coverage

| Scene | Persona goal(s) covered |
| --- | --- |
| 1. Kitchen table, 08:40 | Goal 1: bring in 20 existing notes with links intact (attempt, import, inspect one note, test alias and heading links). |
| 2. Desk before stand-up, 09:05 | Goal 1: links and incoming links work on imported notes; Goal 3: find every note pointing to `Database locks`. |
| 3. Desk before stand-up, 09:25 | Goal 2: write a new note from the keyboard with front matter, heading, callout and links (interrupted before finishing). |
| 4. Desk after stand-up, 10:05 | Goal 2: finish the new note with table, code block and tags, fix typos, verify Markdown is unmangled and links to three old notes. |
| 5. Desk with colleague, 10:35 | Goal 3: incoming links update to include the new note; verify all notes pointing to the old linked notes. |
| 6. Desk with colleague, 11:10 | Goal 4: view the same notes as a map and judge what the map adds beyond links. |
| 7. Desk before lunch, 11:40 | Goal 5: export as Markdown and compare files, text and links with the originals. |
