# Daniel, the explainer — testing plan

## The day in brief

Daniel is a 52-year-old secondary-school history teacher, red-green colour blind, who maps for an audience rather than to think. On Sunday afternoon at home he brings in last year's Coggle map of the causes of the First World War, updates it to 25 ideas in chronological order, makes it readable from the back of a classroom without relying on red and green, and prepares a six-step presentation tour with a private reminder for each step. On Monday morning he opens the same laptop in his classroom, presents the six steps on the projector one at a time without the class seeing anything private, and after the lesson prints a one-page copy for a student who was ill. He takes the same Firefox laptop between home and school.

## Setup

- **Account:** a new Foristo account, username `daniel.reyes`, password `ChalkDust1914!`. Signed in, no AI models configured, no templates saved. The lab starts on the sign-in screen; create the account and sign in before Scene 1.
- **Device and window:** the lab's `daniel` browser: Firefox, device `main`, 1366 × 768. This is Daniel's school laptop, which he takes home on Sunday and brings back on Monday. Stay in the same browser context all day so the browser's own appearance and text-size preferences are the same at home and at school. On Monday the full browser content area stands for the projector image: take screenshots to record what the class sees.
- **State at the start of the day (Sunday 15:45):** signed in, empty workspace, no projects.
- **Time passing:** act out Daniel leaving and returning by reloading the page. Act out Sunday night becoming Monday morning before Scene 5 by running `node docs/persona-testing/lab/lab.mjs restart-server daniel`, then reloading the page. If the session asks for sign-in again, sign in with the same account.
- **Files Daniel brings (already generated; do not edit):**
  - `docs/persona-testing/lab/work/daniel-files/Causes-of-the-First-World-War.mm`
  - This is one file: last year's Coggle map exported as FreeMind. It contains exactly **20 ideas**: 1 central idea ("Causes of the First World War"), 4 main branches, and 15 events. It also contains **1 private note** on the central idea: `Chase Riley's absence slip with the office before Tuesday.`
  - The map Daniel ends Sunday with should contain exactly **25 ideas**: the same central idea, 4 main branches, and 20 events (the 15 old events plus the 5 he adds).

## The day

### Scene 1 — Sunday 15:45, home study: bringing in last year's map

Daniel has taught this lesson for years. He wants to start from last year's Coggle map instead of typing 20 ideas again.

1. **D-1.1** Start a new project from last year's Coggle export at `docs/persona-testing/lab/work/daniel-files/Causes-of-the-First-World-War.mm`. Check what will come in before accepting it, then import it.  
   **Expected:** the preview names the project "Causes of the First World War" and shows 20 ideas in the right shape: four main branches in the order `1871-1888: A new balance of power`, `1890-1904: Alliances harden`, `1905-1913: Crises and rivalry`, `1914: The July Crisis`, with their 15 events underneath. After importing, all 20 idea labels are on the map.
2. **D-1.2** Check that the old private note came across, and that it is not showing on the face of the map. Open the central idea's details, read the note, then close the details.  
   **Expected:** the note in the central idea's details reads `Chase Riley's absence slip with the office before Tuesday.` The map card for the central idea shows only `Causes of the First World War`; the note text is not on the map face.
3. **D-1.3** Go and make a cup of tea, come back, reload the page, and check the project is still there.  
   **Expected:** after reloading, the project is still open (or is listed in the workspace), and it still has all 20 ideas in the same order.

### Scene 2 — Sunday 16:20, home study: bringing the story up to date

Daniel has five events from his updated notes that were missing last year. He wants the map to have about 25 ideas, in the order they happened, with the new events in their proper places.

4. **D-2.1** Add `1882: Triple Alliance adds Italy` under `1871-1888: A new balance of power`, immediately after `1879: Dual Alliance: Germany and Austria-Hungary`.  
   **Expected:** the new idea appears as the last child of the `1871-1888` branch, after 1879 and before the `1890-1904` branch. The map now has 21 ideas.
5. **D-2.2** Add `1906: HMS Dreadnought starts the naval race` under `1905-1913: Crises and rivalry`, between `1905-06: First Moroccan Crisis` and `1907: Anglo-Russian Entente completes Triple Entente`.  
   **Expected:** the new idea appears in that branch in that position, with the exact text. The map now has 22 ideas.
6. **D-2.3** Add `1908: Austria-Hungary annexes Bosnia-Herzegovina` under `1905-1913: Crises and rivalry`, after the 1906 Dreadnought idea and before `1911: Second Moroccan Crisis at Agadir`. Type it carefully; if you slip (for example `Austrai` or `Herzgovina`), correct the label before moving on.  
   **Expected:** the final label is exactly `1908: Austria-Hungary annexes Bosnia-Herzegovina`, in the right place, with no typo. The map now has 23 ideas.
7. **D-2.4** Add `1912-13: Balkan Wars weaken the Ottoman Empire` under `1905-1913: Crises and rivalry`, after `1911: Second Moroccan Crisis at Agadir`.  
   **Expected:** the new idea is the last child of that branch, with the exact text. The map now has 24 ideas.
8. **D-2.5** Add `12 Aug: Britain and France declare war on Austria-Hungary` under `1914: The July Crisis`, after `4 Aug: Germany invades Belgium; Britain declares war on Germany`.  
   **Expected:** the new idea is the last child of the 1914 branch, with the exact text. The map now has 25 ideas, and reading the four main branches and their events in order runs chronologically from 1871 to 12 August 1914.

### Scene 3 — Sunday 17:05, home study: making it readable from the back

The classroom projector washes colours out, and Daniel is red-green colour blind. He wants the map large, high-contrast, ordered left to right, and distinguishable without relying on red versus green.

9. **D-3.1** Turn on the app's high-readability look, set the text size to its largest setting (130%), and make the connection lines 4 px thick.  
   **Expected:** the display settings show high contrast on, text size 130%, and edge width 4 px. Labels on the map are noticeably larger and still sit inside their cards.
10. **D-3.2** Arrange the whole map as a timeline so the four dated phases run left to right from 1871 to 1914.  
    **Expected:** the central idea sits at the left and the four main branches stand on one horizontal line in this order: `1871-1888`, `1890-1904`, `1905-1913`, `1914`. Each branch's events are arranged in order above or below its heading.
11. **D-3.3** Give the `1871-1888: A new balance of power` branch heading a distinct look that does not depend on red or green: shape **rectangle**, fill `#1e3a8a`, text `#ffffff`, border `#ffffff` at 3 px. Apply it to the branch heading only, not its events.  
    **Expected:** the heading is a navy rectangle with white text and a 3 px border; its three events stay readable dark-on-light.
12. **D-3.4** Give the `1890-1904: Alliances harden` branch heading a different shape and non-red/green colour: shape **pill**, fill `#92400e`, text `#ffffff`, border `#ffffff` at 3 px. Apply it to the heading only.  
    **Expected:** the heading is a dark amber-brown pill with white text and a 3 px border, clearly different in shape and brightness from the 1871-1888 heading; its three events remain readable.
13. **D-3.5** Give the `1905-1913: Crises and rivalry` branch heading: shape **hexagon**, fill `#5b21b6`, text `#ffffff`, border `#ffffff` at 3 px. Apply it to the heading only.  
    **Expected:** the heading is a violet hexagon with white text and a 3 px border, different in shape and brightness from the first two headings; its six events remain readable.
14. **D-3.6** Give the `1914: The July Crisis` branch heading: shape **parallelogram**, fill `#1f2937`, text `#ffffff`, border `#ffffff` at 3 px. Apply it to the heading only.  
    **Expected:** the heading is a charcoal parallelogram with white text and a 3 px border, different in shape and brightness from the other three headings; its eight events remain readable.
15. **D-3.7** Check the back-row view: fit the map to the window, take a screenshot, and inspect it at 100% size. Check every label is readable, nothing is clipped or overlapping, and the four headings are told apart by shape and contrast rather than by red versus green alone.  
    **Expected:** all 25 labels are fully visible and readable at fit view; no label is clipped, overlaps another card, or sits outside its card; the four branch headings have four different shapes and four clearly different brightness levels, with no red/green-only distinction.

### Scene 4 — Sunday 20:15, home study, after dinner: preparing six steps and private reminders

Daniel does not want to hunt for the next point while 28 teenagers wait. He prepares six stops in order, each with a reminder that is only for him.

16. **D-4.1** Add stop 1 to the presentation tour: target the central idea `Causes of the First World War`, show this branch and its descendants (the whole map), title `The question`, speaker reminder `Ask who can name the two alliance blocs from last week. Do not call on Toby until he has settled.`  
    **Expected:** stop 1 is saved with that target, whole-branch view, title, and reminder.
17. **D-4.2** Add stop 2: target the branch `1871-1888: A new balance of power`, show this branch and its descendants, title `A new balance of power`, reminder `Stress that Germany was unified only in 1871. Mention the Franco-Prussian War.`  
    **Expected:** stop 2 is saved with that branch, title, and reminder.
18. **D-4.3** Add stop 3: target the branch `1890-1904: Alliances harden`, show this branch and its descendants, title `Two armed camps`, reminder `Ask why Britain ended its isolation. Point to the Entente Cordiale.`  
    **Expected:** stop 3 is saved with that branch, title, and reminder.
19. **D-4.4** Add stop 4: target the branch `1905-1913: Crises and rivalry`, show this branch and its descendants, title `Crises before the storm`, reminder `Slow down on Morocco and the Balkans. Say clearly that these crises were survived.`  
    **Expected:** stop 4 is saved with that branch, title, and reminder.
20. **D-4.5** Add stop 5: target the branch `1914: The July Crisis`, show this branch and its descendants, title `The July Crisis`, reminder `Read the dates aloud. Ask who was bound to defend whom after 28 July.`  
    **Expected:** stop 5 is saved with that branch, title, and reminder.
21. **D-4.6** Add stop 6: target the single idea `12 Aug: Britain and France declare war on Austria-Hungary` (this idea only), title `A world war`, reminder `Set the homework question: was the war inevitable? Chase Riley's absence slip with the office after the lesson.`  
    **Expected:** stop 6 is saved with that single idea, title, and reminder, and there are six stops in order.
22. **D-4.7** Change your mind about stop 4: retitle it `Three crises, 1905-1913` and add to its reminder `Link the Dreadnought to the naval race.`  
    **Expected:** stop 4's title is now `Three crises, 1905-1913` and its reminder includes the new sentence; the other five stops are unchanged.
23. **D-4.8** Preview the sequence from stop 1 through stop 6, then leave the preview and close the tour.  
    **Expected:** the preview runs in order 1 to 6: stop 1 shows the whole map; stops 2 to 5 show the matching branch and its events; stop 6 shows the single 12 August idea. Each stop's private reminder matches what was typed, and the tour reports changes saved.

### Scene 5 — Monday 08:40, classroom before the lesson: checking what the class will see

Overnight has passed. Daniel opens the laptop in the classroom before the students arrive and checks the saved project and tour.

24. **D-5.1** Act out the overnight break with `restart-server daniel` and reload the page; sign in again if asked, and open `Causes of the First World War`.  
    **Expected:** the project opens with all 25 ideas, the timeline arrangement, the four styled branch headings, the 130% high-contrast display, and the six-stop tour still saved.
25. **D-5.2** Open the presentation tour and check the six stops, titles, and reminders without editing anything.  
    **Expected:** all six stops are present in order; the titles and reminders match Scene 4 (including `Three crises, 1905-1913` and the added Dreadnought sentence); every stop still points to an existing idea.
26. **D-5.3** Start the lesson at stop 1 so the class can see it on the projector. Treat the full browser content area as the projected screen and take a screenshot.  
    **Expected:** the class sees a clean view of the whole 25-idea map for stop 1: all 25 labels readable, the four branch headings clear, and nothing else on the projected screen — no tour editor, no stop list, no reminder or note text, no unfinished ideas, no browser or app controls over the map.

### Scene 6 — Monday 09:05, classroom during the lesson: giving the lesson

The class is watching. Daniel reveals the story one step at a time and must find each next point without fumbling.

27. **D-6.1** Move from stop 1 to stop 2 while the class watches.  
    **Expected:** within 5 seconds the projector shows only the `1871-1888: A new balance of power` branch — its heading and three events — large enough to read from the back. No reminder, stop list, editor, or other branch is visible.
28. **D-6.2** Advance to stop 3.  
    **Expected:** the projector shows only the `1890-1904: Alliances harden` branch and its three events, cleanly, with no reminder or other stops visible.
29. **D-6.3** Advance to stop 4. A student asks whether the crises meant war was certain; stay on stop 4, answer, then continue.  
    **Expected:** the projector shows only the `1905-1913: Crises and rivalry` branch and its six events in chronological order (1905-06, 1906, 1907, 1908, 1911, 1912-13). No reminder, notes, or other stops appear while Daniel answers.
30. **D-6.4** A late student arrives and asks what he missed. Go back to stop 3, show it briefly, then return to stop 5.  
    **Expected:** going back shows only the `1890-1904` branch cleanly; returning shows only the `1914: The July Crisis` branch with its eight events in order (28 Jun through 12 Aug). Neither move shows a reminder, stop list, or editor, and each move takes no more than 2 attempts and 10 seconds.
31. **D-6.5** Advance to stop 6.  
    **Expected:** the projector shows only the single idea `12 Aug: Britain and France declare war on Austria-Hungary`, readable, with no reminder (in particular nothing about Chase Riley's absence slip), no stop list, and no editor.
32. **D-6.6** Finish the lesson by returning to the whole map for the homework question and leave it on the screen.  
    **Expected:** the class sees the whole 25-idea map, in chronological order, all labels readable, with no private note text and no tour controls over it.

### Scene 7 — Monday 10:00, staff room after the lesson: printing one page for an absent student

One student was ill. Daniel wants one sheet he can hand over, with the whole map and nothing private.

33. **D-7.1** Open the export for the whole project, choose **PDF**, A4, landscape orientation, normal margins, white background/light theme, and **Fit on one page**. Look at the preview.  
    **Expected:** the preview summary says **1 page, A4 landscape** and includes all 25 ideas; all labels are readable in the preview, none are cut off, the four branch headings are distinguishable without red/green, and no note or reminder text appears.
34. **D-7.2** Download the PDF and save it as `docs/persona-testing/lab/work/daniel/absent-student.pdf`. Open the saved file and inspect the page.  
    **Expected:** the file is a single page. On that page all 25 labels are present and readable, no label is clipped or overlapping, the four headings are distinguishable by shape and contrast without relying on red versus green, and neither `Chase Riley's absence slip with the office before Tuesday.` nor any tour reminder appears.
35. **D-7.3** Check the saved copy is complete enough to hand to a student who missed the lesson, including the title, the dates, and the final 12 August event.  
    **Expected:** the single page carries the central title `Causes of the First World War`, all four dated branch headings, and all 20 events ending with `12 Aug: Britain and France declare war on Austria-Hungary`.

## Persona limits

- **Patience:** on Sunday, Daniel abandons any single editing or formatting change after **3 failed attempts** or **5 minutes** and notes the problem instead of fighting it.
- **Legibility:** he will not accept a map for the projector if any of the 25 labels is clipped, overlapping, or unreadable at fit view; he tries at most **2** layout or style adjustments to fix it, then records a failure.
- **Privacy:** if any reminder, private note text, or half-finished idea appears on the class-facing screen for more than **2 seconds**, he stops the lesson scene at once and records a failure.
- **Presenting:** if the class-facing screen shows anything other than the current step (such as an editor, a stop list, or another stop) for more than **5 seconds**, he stops presenting and records a failure.
- **Finding the next point:** during the lesson, if moving to the next or previous stop takes more than **2 attempts** or more than **10 seconds**, he stops presenting and records a failure.
- **No editing in front of the class:** if he has to edit content during Scenes 5 or 6 to make the lesson work, he records a failure.
- **Printout:** he will not hand out a PDF that is more than one page or has any unreadable or missing label; he tries at most **2** paper/orientation adjustments, then records a failure.
- **AI:** he does not configure or use any AI feature.

## What to measure

- Time from starting the import on Sunday to closing the tour (total preparation time), and time to reach 25 ideas.
- Number of ideas on the final map (target **25**) and number of chronological-order errors (target **0**).
- Number of the five missing events successfully added with exact labels (target **5 of 5**).
- Number of failed attempts and wrong turns on Sunday.
- Display settings: text size (target **130%**), high-contrast on, edge width (target **4 px**); number of distinct shapes among the four main branch headings (target **4**); number of distinctions that rely on red versus green alone (target **0**).
- Number of labels clipped, overlapping, or unreadable at fit view on screen (target **0**) and on the one-page PDF (target **0**).
- Number of tour stops saved (target **6**) and reminders saved (target **6**).
- During the lesson: number of stops where the projected screen shows only the current step (target **6 of 6**); total seconds any reminder, private note, stop list, or editor is visible on the projected screen (target **0**); seconds to advance each stop (target **≤ 5**); wrong turns or hunts (target **0**).
- Number of pages in the saved PDF (target **1**); number of ideas visible on it (target **25**); number of private notes or reminders visible on it (target **0**).

## Coverage

| Goal | Scenes that cover it |
| --- | --- |
| 1. Make a map of the causes of the First World War, in the order they happened | Scenes 1 and 2 build the 25 ideas from last year's map in chronological order; Scene 3 arranges them as a timeline; Scenes 5 and 7 check the order is still intact. |
| 2. Make it readable from the back of a room, without relying on red and green | Scene 3 sets high contrast, 130% text, thick lines, timeline layout, four distinct shapes and non-red/green colours, and checks the back-row view; Scenes 5, 6 and 7 check readability on the projected screen and the PDF. |
| 3. Prepare six steps to walk the class through, with a reminder to yourself for each | Scene 4 creates and previews the six stops with private reminders; Scene 5 confirms they survived overnight. |
| 4. Give the lesson: show the steps on the projector, one at a time | Scenes 5 and 6 start and run the lesson, move forward and back through all six stops, and check what the class can see. |
| 5. Print it on one page for a student who was ill | Scene 7 exports, inspects and verifies the one-page PDF. |

Also covered by the day: reusing last year's Coggle map with small changes (Scenes 1 and 2), preparing on Sunday and presenting on Monday (Scenes 1-4 vs. Scenes 5-7), Firefox throughout, interruptions and returning (D-1.3 reload, overnight restart in D-5.1, late student in D-6.4), a typing slip and correcting it (D-2.3), changing his mind (D-4.7), and keeping a private student note and all speaker reminders off the class-facing screen and printout (Scenes 5-7).
