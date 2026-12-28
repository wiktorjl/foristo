# Ingrid, the archivist — testing plan

## The day in brief

Monday morning Ingrid brings her nine-year Freeplane archive of 6,000 ideas into Foristo and checks the import against the manifest she keeps beside it. At mid-morning she searches for Marit Vold, reads all eight labeled connections around her, and tries to return to the court case she was reading before a phone call. In the afternoon she records a labeled link between Harbourline Logistics Ltd and Tidewater Cold Storage AS, then at the end of the day deletes the wrong correspondence branch while tidying Sources. Tuesday morning she adds a leaked board minute and a note to Marit Vold, discovers the branch is gone, gets it back without losing the morning's work, and exports a Markdown copy she can read without the app.

## Setup

- **Account:** a new, empty account. Sign up in the lab as `ingrid` with a password of at least 8 characters. No AI models are configured, and there are no other projects.
- **Device and window:** the browser version in the lab (Chromium), window 1280×720 at device scale factor 1.5. The lab has no desktop app; this smaller window stands in for her 150% text size. Do not change browser zoom or text size; judge readability at this window. She uses mouse and keyboard.
- **State at the start:** signed in, empty workspace, no projects. She is an established Freeplane user bringing a file from another app. She has just exported her archive from Freeplane to the two files below and has not imported it into Foristo before.
- **Files she brings:**
  - `docs/persona-testing/lab/work/ingrid-files/Solheim_Archive_2026.mm` (571,115 bytes)
  - `docs/persona-testing/lab/work/ingrid-files/Solheim_Archive_manifest.txt`
- **What is inside the `.mm` file (her manifest):**
  - 6,000 ideas including the central idea `Solheim Archive — North Sea Investigations`.
  - Six main branches: People 1,600; Companies 1,200; Court cases 800; Sources 1,000; Filings 800; Timeline 599.
  - 480 note blocks and 60 details blocks on 540 ideas; 300 attributes on 240 ideas; 12 local file links (`file:/...`); 25 web links (`https://...`); 15 starred ideas; 40 ideas using the named style `Key`; 10 attach icons.
  - 180 labeled arrow links: 174 default black, 6 blue (`#336699`), 0 unlabeled, 0 links to missing ideas, 0 self links.
  - 53 folded branches (every idea with children except the central idea).
  - Spot checks: `Marit Vold` is under `People > Shipping executives > Bergen` and has 8 connections; `Harbourline Logistics Ltd` is under `Companies > Shipping & freight > Coastal shipping`; `Tidewater Cold Storage AS` is under `Companies > Property & cold storage > Cold storage`; `Kestrel Marine Holdings` is under `Companies > Finance & holding`; `Northsea Trawlers v. Kestrel Marine` is under `Court cases > 2024`; `Whistleblower correspondence` is under `Sources > 2024` and holds 9 ideas (the branch and 8 letters/notes), 5 notes (the branch's own note plus 4 on its letters) and 2 arrow links (`Memo on Harbourline board meeting, 14 Mar 2024` -> `Harbourline Logistics Ltd` labeled `contradicts`; `Letter from A. Lindqvist, 12 Mar 2024` -> `Marit Vold` labeled `names`); `Harbourline correspondence` is under `Sources > 2024` and holds 6 ideas (the branch and 5 letters/emails).

## The day

### Scene 1 — Monday, 08:10 — Kitchen table at home, before the working day

**Why she opens the app:** she wants to know whether Foristo can hold her whole archive before she trusts it with the next nine years.

1. **I-1.1 — Bring in the archive.** She wants to see what Foristo will make of her Freeplane file before committing. Choose `docs/persona-testing/lab/work/ingrid-files/Solheim_Archive_2026.mm` as a new project. **Expected:** a preview appears before import with the title `Solheim_Archive_2026`, the count `6,000 ideas`, and an outline starting with `Solheim Archive — North Sea Investigations` and its six main branches.
2. **I-1.2 — Check the preview against her manifest.** She reads the preview's counts and every list of what will be left out or changed. **Expected:** the preview accounts for every item in the manifest: 6,000 ideas; 10 attach icons; 6 blue links; 252 ideas whose attributes or local file links will be listed in notes; 12 local file links kept as text. Nothing else is listed as lost or changed.
3. **I-1.3 — Spot-check the outline.** She looks for the branches and the person she knows best. Expand the preview outline to find `People` > `Shipping executives` > `Bergen` > `Marit Vold`, and check the six main branches are present. **Expected:** all six main branches appear; `Marit Vold` is under `Bergen`; the outline matches the manifest's structure.
4. **I-1.4 — Import the map.** She confirms the import. **Expected:** the project opens without error; the central idea `Solheim Archive — North Sea Investigations` is visible with six folded main branches; each branch shows how many ideas are hidden inside it, and the six counts are 1,599, 1,199, 799, 999, 799 and 598 (5,993 hidden plus the central idea and six branches = 6,000).
5. **I-1.5 — Check one person arrived in full.** She searches for `Marit Vold` and opens her. **Expected:** `Marit Vold` is selected; her note contains `Born 1968, Bergen. CFO of Kestrel Marine Holdings 2015–2022; director of Harbourline Logistics Ltd from 2022. Resigned from Kestrel on 14 March 2024.`; the attributes `Role: Director`, `Born: 1968` and `Nationality: Norwegian` appear in her notes; she is starred. Close her details.
6. **I-1.6 — Read the map at her text size.** She looks at the central idea and the six branch labels without zooming out or changing browser zoom. **Expected:** all seven labels are fully visible and readable at the lab window; no label is clipped or overlaps another.

### Scene 2 — Monday, 10:40 — Home office, after a phone call with a colleague

**Why she opens the app:** she needs to check everything she knows about Marit Vold before an interview, then get back to the court case she was reading before the call.

1. **I-2.1 — Mark where she was.** Before the call she was reading a court case. Find and open `Northsea Trawlers v. Kestrel Marine` (under `Court cases` > `2024`) and leave it selected on the map. **Expected:** the idea is selected and in view; its note contains `Case no. 24-0441. Northsea Trawlers alleges misrepresentation over the 2021 vessel sale. Hearing listed for 2 May 2024.`
2. **I-2.2 — Search for the person, with a typo.** She opens search and types `Marit Vlod`, notices the mistake, then corrects it to `Marit Vold`. **Expected:** the search updates as she types; after the correction, `Marit Vold` appears in the results.
3. **I-2.3 — Open Marit Vold.** She opens the result. **Expected:** the map reveals her branch and selects `Marit Vold`; her note and attributes are visible; she can see she is under `People > Shipping executives > Bergen`.
4. **I-2.4 — See everything connected to her.** She opens Marit Vold's connections and reads every connection and label. **Expected:** all 8 connections are listed with their labels: `director of`, `former director of`, `named in`, `signed`, `consultant to`, `appointed`, `records vote of`, `names`; both outgoing and incoming connections are shown; no connection is missing or unlabeled.
5. **I-2.5 — Return to where she was.** She wants to go back to the court case she was reading before the call, without starting a new search. **Expected:** `Northsea Trawlers v. Kestrel Marine` is selected and in view again, as it was before the search, without typing a new search.

### Scene 3 — Monday, 14:20 — Home office, after a document arrives from a source

**Why she opens the app:** a leaked board minute says Harbourline sold its cold-storage arm to Tidewater, and she wants to record that link between the two companies, which sit far apart on the map.

1. **I-3.1 — Open the first company.** She searches for `Harbourline Logistics Ltd` and opens it. **Expected:** the company is selected; its note mentions the 14 March 2024 sale to Tidewater Cold Storage AS; its existing connections include `director of` from Marit Vold, `owns 34% of` from Kestrel Marine Holdings, and `registers charge over` from the Companies House filing.
2. **I-3.2 — Open the second company.** She searches for `Tidewater Cold Storage AS` and opens it. **Expected:** Tidewater is selected under `Companies > Property & cold storage > Cold storage`; its note mentions buying Harbourline's cold-storage arm in 2024; it is in a different part of Companies from Harbourline (`Shipping & freight > Coastal shipping`).
3. **I-3.3 — Record the link and how.** She connects `Harbourline Logistics Ltd` to `Tidewater Cold Storage AS` with the label `sold to`. **Expected:** a dashed connection with the label `sold to` appears between the two ideas; the connection is saved (shows saved, not an error).
4. **I-3.4 — Check the link from both sides.** She opens Harbourline's links and then Tidewater's links. **Expected:** Harbourline shows an outgoing connection to Tidewater labeled `sold to`; Tidewater shows the incoming connection from Harbourline labeled `sold to`.
5. **I-3.5 — Add the confirmation to the note.** She adds a line to Harbourline's note: `Confirmed by leaked board minutes, 4 Nov 2024.` **Expected:** the note shows the new line and saves; the earlier note text is still there.
6. **I-3.6 — Leave and come back to make sure it stuck.** She reloads the page and reopens the project. **Expected:** the `sold to` connection and label are still present on both companies, and Harbourline's note still has the new line.

### Scene 4 — Monday, 17:45 — Home office, end of the day tidying Sources

**Why she opens the app:** she wants to clear a stale correspondence branch before stopping for the day.

1. **I-4.1 — Look at the two correspondence branches.** She opens `Sources` > `2024` and looks at `Whistleblower correspondence` and `Harbourline correspondence`. **Expected:** both branches are visible; `Whistleblower correspondence` holds 9 ideas (the branch and 8 children) and `Harbourline correspondence` holds 6 ideas (the branch and 5 children).
2. **I-4.2 — Delete the wrong branch by mistake.** She means to remove the stale `Harbourline correspondence` branch. She selects the branch she thinks is that one; in fact the selection is on `Whistleblower correspondence`. Delete the selected branch and everything inside it. Do not undo. **Expected:** `Whistleblower correspondence` and its 8 children disappear; `Harbourline correspondence` remains; no error is shown.
3. **I-4.3 — Stop for the day.** She closes the tab (or reloads the page) and restarts the app server with the lab's `restart-server` command (`node docs/persona-testing/lab/lab.mjs restart-server ingrid`) so the break is real. Do not use Undo. **Expected:** the app is closed and reopened with the deletion still in effect; no Undo is used; the next scene starts as the next morning.

### Scene 5 — Tuesday, 08:15 — Kitchen table, next morning

**Why she opens the app:** she returns to add a new leaked source and a note from a call, then searches for Lindqvist to connect them and discovers yesterday's branch is missing. The break was acted out at the end of Scene 4 by closing the page and restarting the server, with no Undo.

1. **I-5.1 — Open the project again.** She opens Foristo and the project. **Expected:** the project opens quickly and without error at the lab window; the six main branches are there; the map is usable.
2. **I-5.2 — Add the new leaked source.** Under `Sources` > `2024`, she adds an idea named `Harbourline board minutes (leaked), 4 Nov 2024` with the note `Received from A. Lindqvist by courier. Confirms the 14 March transfer of cold-storage assets to Tidewater Cold Storage AS.` **Expected:** the new idea appears under `Sources > 2024` and its note is saved.
3. **I-5.3 — Record the call with Marit Vold.** She opens `Marit Vold` and adds a line to her note: `25 Nov call: Vold confirms she signed the 14 March board minutes.` **Expected:** the note shows the new line and saves; the original note text is still there.
4. **I-5.4 — Search for the Lindqvist letters.** She wants to connect the new source to the letters. Search for `Lindqvist`. **Expected:** the results include `Letter from A. Lindqvist, 12 Mar 2024` and `Letter from A. Lindqvist, 2 Apr 2024` (and the `Whistleblower correspondence` branch).
5. **I-5.5 — Confirm what is missing.** If the letters do not appear, she checks without deleting anything: search for `Whistleblower correspondence` and inspect `Sources` > `2024`. **Expected:** she can confirm that `Whistleblower correspondence` and its 8 children are gone, while `Harbourline correspondence`, the new board-minutes source, and Marit Vold's new note line are still present.
6. **I-5.6 — Get the branch back without losing today's work.** She recovers `Whistleblower correspondence` and all 8 children, their notes, the local file link on `Envelope scan note, 12 Mar 2024`, and the two arrow links (`Memo on Harbourline board meeting, 14 Mar 2024` -> `Harbourline Logistics Ltd` labeled `contradicts`; `Letter from A. Lindqvist, 12 Mar 2024` -> `Marit Vold` labeled `names`), while keeping `Harbourline board minutes (leaked), 4 Nov 2024` and Marit Vold's new note line. **Expected:** all 9 ideas are back under `Sources > 2024` with their notes and both links; today's new source and Marit Vold's new note line are still there; no duplicate branch; nothing from today is lost.
7. **I-5.7 — Check the recovery survives a reload.** She reloads the page and reopens the project. **Expected:** the recovered branch, its notes and links, today's new source, and Marit Vold's new note line are all still present.
8. **I-5.8 — Finish the connection she started.** She connects `Harbourline board minutes (leaked), 4 Nov 2024` to `Whistleblower correspondence` with the label `confirms`. **Expected:** a dashed connection labeled `confirms` appears and is listed in both ideas' links; it is saved.

### Scene 6 — Tuesday, 11:00 — Home office, before filing the story notes

**Why she opens the app:** she wants a copy she could still read if Foristo disappeared, and she wants to check it includes the recovered branch and today's work.

1. **I-6.1 — Export a readable copy.** She exports the project as Markdown notes and saves the download to the lab's `ingrid` folder as `Solheim_Archive_2026.md`. **Expected:** the download completes; the file is a single `.md` file; no error; the export includes the whole project, including collapsed branches.
2. **I-6.2 — Open the copy without Foristo.** She opens the downloaded file in a plain text editor. **Expected:** the file opens as readable UTF-8 plain text; it starts with the project title and lists ideas as Markdown headings; no app is needed to read it.
3. **I-6.3 — Check the recovered branch is in the copy.** She searches the file for `Whistleblower correspondence`, `Letter from A. Lindqvist, 12 Mar 2024`, `Posted from Bergen; envelope postmarked 11 March. Original held in safe.`, `Memo on Harbourline board meeting, 14 Mar 2024`, and `States that the cold-storage sale was approved before the board minutes were circulated. Contradicts the filed minutes.` **Expected:** all are present as readable text.
4. **I-6.4 — Check today's work is in the copy.** She searches for `Harbourline board minutes (leaked), 4 Nov 2024`, `Received from A. Lindqvist by courier. Confirms the 14 March transfer of cold-storage assets to Tidewater Cold Storage AS.`, and `25 Nov call: Vold confirms she signed the 14 March board minutes.` **Expected:** all are present.
5. **I-6.5 — Check the labeled connections are in the copy.** She looks in the cross-links section for `Harbourline Logistics Ltd` -> `Tidewater Cold Storage AS` with `sold to`, `Memo on Harbourline board meeting, 14 Mar 2024` -> `Harbourline Logistics Ltd` with `contradicts`, `Letter from A. Lindqvist, 12 Mar 2024` -> `Marit Vold` with `names`, and `Harbourline board minutes (leaked), 4 Nov 2024` -> `Whistleblower correspondence` with `confirms`. **Expected:** all four labeled connections are listed in the file, readable as plain text.
6. **I-6.6 — Check the copy is complete and file it.** She counts the idea headings and cross-link lines and notes the file's name, size and location. **Expected:** 6,001 idea headings (the 6,000 archive ideas plus today's new source) and 182 cross-link lines (the 180 archive links plus `sold to` and `confirms`); the file is in the lab's `ingrid` folder and can be opened without Foristo.

## Persona limits

- **Three wrong turns:** a wrong turn is a click that opens the wrong thing, a search that returns nothing for a name she knows is in the archive, or a control that does not do what its label says. After 3 wrong turns on the same task, she stops that task and records what she would say.
- **Import trust:** if the preview's counts or notices do not account for her manifest, she cancels the import and does not continue with that file. If the import shows no progress for more than 30 seconds, she cancels.
- **Readability:** if a label or note cannot be read at the lab window without zooming out or horizontal scrolling, she marks it unreadable and stops that task. She may zoom the map in; she does not change browser zoom.
- **No lost work:** she will not accept any recovery that loses today's work. Before she trusts a recovery, she checks that today's new source and Marit Vold's new note line are still there. If the only recovery she can find would discard today's work, she stops that task and keeps today's work; record the failure and continue with the remaining steps out of character.
- **Backup:** if the exported file cannot be opened as plain text or is missing the recovered branch or today's work, she counts the backup as failed and tries once more; if it fails again, she stops.
- **No AI:** she never opens AI features or sends text to an AI model; if a task seems to need one, she refuses and records it.
- **Patience:** she does not read documentation during the day; she tries what she knows from Freeplane and what is visible on screen.

## What to measure

- **Import:** time from choosing the file to the preview; time from confirming import to a usable map; preview idea count (expected 6,000); whether the four notice counts match the manifest (10 attach icons, 6 blue links, 252 ideas with details, 12 local file links); whether the six folded branch counts sum to 5,993.
- **Search and connections:** time from opening search to `Marit Vold` selected; number of connections shown for Marit Vold (expected 8) and how many labels are readable; number of actions or seconds to return to `Northsea Trawlers v. Kestrel Marine` (or fail).
- **Cross-link:** time to create the `sold to` link; whether the label is visible on the map and in both companies' links; whether it survives a reload.
- **Recovery:** number of actions or seconds to recover `Whistleblower correspondence`; whether all 9 ideas, 5 notes and 2 links are restored; whether today's new source and Marit Vold's new note line survived; whether anything was lost.
- **Export:** time to export Markdown; file size in bytes; number of idea headings (expected 6,001); number of cross-link lines (expected 182); whether the file opens as plain text and contains the four checked connections.
- **Readability:** how many labels or notes needed zooming out or were clipped at the lab window; whether the central idea and six branch labels were readable without zooming out.

## Coverage

| Scene | Goals covered |
| --- | --- |
| 1. Monday 08:10 — import and verify | Goal 1: bring in the big Freeplane map and satisfy herself that everything arrived. |
| 2. Monday 10:40 — search, connections, return | Goal 2: find one person by name, see everything connected to them, and return to where she was. |
| 3. Monday 14:20 — link two companies | Goal 3: record that two companies far apart on the map are linked, and how. |
| 4. Monday 17:45 — delete the wrong branch and leave | Goal 4: the mistake that makes yesterday's deletion real. |
| 5. Tuesday 08:15 — today's work, discovery, recovery | Goal 4: get the deleted branch back without losing today's work. Also reuses Goal 3's labeled connection skill. |
| 6. Tuesday 11:00 — readable export | Goal 5: make a copy she could still read if this app disappeared. |
