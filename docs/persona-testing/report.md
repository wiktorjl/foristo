# Persona testing: final report

Foristo 1.1.42, tested 26 December 2026.

Eight invented people each spent a typical day with Foristo. For each of the [personas](../personas.md), one AI worker wrote a plan and another carried it out in a real browser, on a private copy of the app. This report combines their eight reports. I repeated the most important results myself, and say where.

## The short version

**Foristo is good at taking things in and keeping them. It is weaker at giving them back in the form a person needs next.** No typed text was lost through a fault, not even without a connection. But Renée cannot see what is late, Daniel cannot show his lesson without showing his private reminders, Ingrid's imported archive opens as an almost empty map, and Arjun cannot bring in his folder of notes.

Four of the eight would keep using it. The other four would not use it for the job they came with.

| Persona | Came to | Would they keep it? | Pass | Partly | Fail | Not tested | |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Maya | Empty her head | Yes, for thinking. Not for slides. | 34 | 0 | 2 | 0 | [plan](plans/maya.md) · [report](reports/maya.md) |
| Tomasz | Memorize | Yes, except in the tunnel | 34 | 4 | 1 | 0 | [plan](plans/tomasz.md) · [report](reports/tomasz.md) |
| Lucia | Catch quick notes | Yes | 19 | 3 | 2 | 2 | [plan](plans/lucia.md) · [report](reports/lucia.md) |
| Samir | Start keeping notes | Yes, with reminders kept elsewhere | 30 | 4 | 0 | 0 | [plan](plans/samir.md) · [report](reports/samir.md) |
| Ingrid | Keep an archive | Not yet | 22 | 8 | 4 | 0 | [plan](plans/ingrid.md) · [report](reports/ingrid.md) |
| Daniel | Teach a class | No | 23 | 4 | 8 | 0 | [plan](plans/daniel.md) · [report](reports/daniel.md) |
| Arjun | Move linked notes in | No | 17 | 7 | 9 | 0 | [plan](plans/arjun.md) · [report](reports/arjun.md) |
| Renée | Run an event | No | 12 | 6 | 16 | 0 | [plan](plans/renee.md) · [report](reports/renee.md) |
| **All** | | | **191** | **34** | **44** | **2** | 271 steps |

Don't read the counts as a score. One missing feature can fail many steps: most of Renée's 16 failures come from tasks that cannot be seen or edited.

## What to fix first

These two look small next to what they give back. I repeated both myself.

1. **Open an imported map with its branches in view.** Ingrid's 6,000 ideas arrived complete, but the map showed only the center. Its six main branches were 34,000 to 127,000 pixels away, as if every closed branch were open. **Fit map to overview** then showed nothing at all. One click on **Arrange map → Balanced tree** brought all six into view, so the import could do that itself. ([Ingrid, finding 1](reports/ingrid.md), [screenshot](reports/images/ingrid-map-branches-offscreen.png))
2. **Put an exact title first in Find.** Searching for "Database locks" selects "Advisory locks", which only mentions it, so `Enter` opens the wrong idea. Arjun and Ingrid both start from search. ([Arjun, F4](reports/arjun.md); [Ingrid, finding 8](reports/ingrid.md))

## What stops people from staying

In the order I would tackle them.

### 1. Tasks can be stored but not seen or edited
Renée could not give any of her eight items a person, date or status, and nothing answers "what is late?". The people and due dates in her old plan's tasks are not shown after the import. The preview says that seven ideas will have details moved into their notes, but not that these will be out of sight. Only Lena, imports, templates and pasted lists can set these values. Samir has the same need in a smaller form: nothing reminds him of Thursday's blood test.

**Suggestion:** Show and edit person, date and status in an idea's details, show them on the card, and add a list of what is late and due this week. Reminders can come later. ([Renée, findings 1–2](reports/renee.md); [Samir, finding 1](reports/samir.md))

### 2. A lesson cannot be shown without its private notes
The tour preview is the only way to play the steps, and it shows the speaker notes on the same screen. In the test, the projector showed Daniel's reminder about a named pupil's absence. I checked this in the [screenshot](reports/images/daniel-lesson-stop6-notes-visible.png).

**Suggestion:** Add a full-screen view for the audience, without notes. Until then, say in the tour editor that notes are visible during the preview. ([Daniel, F1](reports/daniel.md))

### 3. Notes from other apps arrive and leave one file at a time
None of Arjun's 20 notes could arrive together. Each file becomes its own project, and links do not work between projects. Export gives one merged file, not the 20 he had. The map also draws none of the 93 `[[link]]` connections, which was the one thing he hoped a map would show. On a set entered by hand, his Markdown, links and backlinks were all exact, so the editor is not the obstacle.

**Suggestion:** Import a folder of Markdown files into one project, export one file per note, and offer to draw note links on the map. ([Arjun, F1–F3](reports/arjun.md))

### 4. Getting one branch back means losing the work done since
Restoring a version replaces the whole project. Ingrid's deleted branch came back complete, but the source and note line she added that morning left the map. They remain in the newer version, but she cannot have both without retyping. The dialog says only that "node positions and later history are kept" ([screenshot](reports/images/ingrid-version-restore.png)).

**Suggestion:** Allow a single branch to be copied back from an older version. As a first step, list what a restore would remove. ([Ingrid, finding 2](reports/ingrid.md))

### 5. The first screens speak to experts
Samir finished his day, but his tester kept going past words that might have made a real beginner leave: "MIND ENGINE", "ROOT", "Smart routing", "Lena". The blank note offers a line of Markdown symbols. On the phone, the app opens on a cropped map with unlabeled symbols, and reading a note is behind **Details**. New notes open in Source, so Lucia's photo appeared as `![…](turbo-asset://…)`. Several testers did not know what the sample project in their new account was.

**Suggestion:** Open new notes in Live preview with a plain prompt such as "Write here", label the main buttons on the phone, and mark the sample project as an example that can be deleted. ([Samir, findings 2–4, 6–7](reports/samir.md); [Lucia, finding 3](reports/lucia.md))

### 6. Larger maps do not fit, or cannot be read when they do
**Fit map to overview** stops at about 32%. Maya still had 11 of 58 ideas off the screen. Daniel's 25-idea timeline did fit, but its labels were 4 to 5 pixels high, far too small for the back row.

**Suggestion:** Let Fit go as far out as the map needs, and give the audience view larger labels, one part at a time. ([Maya, finding 4](reports/maya.md); [Daniel, F2](reports/daniel.md))

## Smaller problems worth fixing

- **No way back.** After following a link or search result there is no "previous idea", and the browser's Back button leaves the app. The source has no handling for it. (Arjun F6, Ingrid 5)
- **The hide button shrinks with the map.** On the phone I measured 14.5 pixels at 33% zoom, with little extra touch area. Tomasz uses it constantly to test himself. (Tomasz 2)
- **The app cannot be opened without a connection.** An app that is already open works offline and catches up by itself. (Tomasz 1)
- **No voice button in Notes.** It exists only in an idea's details on the map, and needs a transcription service. (Lucia 1)
- **Photos in notes cannot be enlarged**, so Lucia cannot read the label on a fuse. (Lucia 2)
- **The map does not say when work is saved.** (Tomasz 3, Samir 5)
- **Moving ideas is awkward.** Moved ideas keep their old positions, arrow keys jump to unexpected targets, placing an idea between two others is hard to discover, and it is unclear how to link to an idea far away. (Maya 2–3, Daniel F3, Ingrid 4)
- **Details in import and export.** "Clear task progress" leaves progress text in notes. Choosing two branches for a PDF is hard to discover. The export preview is too small to judge. A project takes the file's name, not the map's title. The import screen does not mention plain text files, though it accepts them. (Renée 4–5, Daniel F4–F5, Lucia 4)
- **Details in search and notes.** Results do not show enough of where an idea sits. A line added after a list of attributes joins the list. Backlinks do not name the heading. The High Readability preset stops looking selected after the text size changes. (Ingrid 6–7, Arjun F9, Daniel F7)

## Findings I would not treat as faults

The testers reported 49 findings. I changed the reading of six:

- **Quotes continue on the next line when you press Enter** (Arjun F5). Markdown editors normally do this, including Obsidian.
- **`Ctrl+\` does nothing while typing in Source** (Arjun F8). The guide says the shortcut works outside text fields.
- **A template drops attachments** (Renée 3). The dialog says so. It still hurts anyone who reuses last year's plan.
- **A very long connection is drawn as a solid line** (Ingrid 3). This is deliberate. That its direction is hard to see is a fair point.
- **A "Leave site?" question appears when closing an unsaved note** (Lucia 5). This comes from the test browser and is not expected on her iPhone. Her text survived either way.
- **The exported map is unreadable on a slide** (Maya 1, reported as High). The picture is complete and sharp. Fitting 58 ideas on one slide is most of the problem, so I would call this Medium. Exporting one theme per slide may help; it was not tried.

## What already works well

- **Fast entry.** Maya's 48 thoughts went in by keyboard alone, with none lost or misplaced. Fifteen lines from an email became 15 ideas in one paste.
- **Nothing lost offline.** Lucia's text survived all three ways of losing the connection.
- **The same map everywhere.** Tomasz's colors and positions matched at every check between phone and laptop, and all his Polish and Latin labels were exact.
- **Quick capture.** Lucia's gate code took two taps and 15 characters, and she found it on every search.
- **An honest import of a big map.** Ingrid's preview counted 6,000 ideas and 180 links correctly.
- **Complete exports.** Ingrid's Markdown file held every idea and link. Daniel's one-page PDF was clear and contained none of his private notes.

## How far to trust this

- **The testers were AI workers, not people.** They read every label and do not get tired or embarrassed. "Would keep it" is a judgment made in character. Samir's result is probably too kind.
- **Times are not human times.** They show only that the app kept up.
- **Phones were imitated** in desktop Chromium. Safari was not tested, so Lucia's iPhone results need a check on a real one. Daniel's day did run in Firefox.
- **No AI model, transcription or web search was set up.** Lena could do some of what Renée needed, and Lucia's two untested steps depend on dictation.
- **Ingrid used the web app**, not the desktop app she would choose.
- **What I repeated:** the blank imported map and its remedy, the search order, the size of the hide button, the missing Back handling, and the missing task controls, the last two by reading the source. I also checked every results table against its plan, and Daniel's and Maya's screenshots. Everything else rests on one tester's account.

The best next step after fixing the first items is to watch one real beginner and one real teacher for twenty minutes each.

## Running it again

[The lab](lab/README.md) starts a private copy of the app and a browser for each persona, and creates the files they bring. To check a fix, repeat only the scenes it affects.
