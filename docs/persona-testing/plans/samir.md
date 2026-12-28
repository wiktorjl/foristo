# Samir, the beginner — testing plan

## The day in brief

Samir Haddad, 44, runs the Haddad Family Bakery. This afternoon he took his father, Kamal ("Baba"), to Dr. Amina Farouk at Cedar Road Clinic; Baba has a new heart tablet, must avoid grapefruit, and has a blood test at 8:30 the next morning, Thursday 14 May. Nadia, Samir's sister, told him to stop keeping everything in his head, so he found this app on his old laptop at the bakery and opens it for the first time. That evening, after closing, he writes down his questions for the next appointment; the next morning, in the clinic waiting room, he tries to read what the doctor said on his phone and to have his questions with him. He ends the day by telling Nadia what the app is for and whether he will open it again.

## Setup

- **Tester command:** `node docs/persona-testing/lab/lab.mjs start samir`. Use `snap samir main`, `snap samir phone`, and `run samir -`.
- **Devices and window:**
  - `main` — Samir's old laptop: Chromium at 1366×650, mouse/trackpad and keyboard. Used in scenes 1–3.
  - `phone` — Samir's Android phone: Galaxy S26 touch profile. Used in scenes 4–5. It starts at the sign-in page and has never been signed in. Leave it untouched until scene 4.
- **Account:** No account exists on the private server. Samir creates the first account in scene 1 with username `samir`. His first password attempt is `bakery7`; after the app's response, he uses `bakery2026`. Use this username and password on the phone in scene 4. No AI models are set up.
- **State at the start:** Fresh empty database, no projects, both devices showing the sign-in page. Today is Wednesday 13 May 2026; Thursday 14 May is the next morning. Samir has never used a notes or mind-mapping app and has no old notes from another app.
- **People and places (invented):** Samir Haddad, Haddad Family Bakery; his father Kamal "Baba" Haddad, 72; his sister Nadia; Dr. Amina Farouk at Cedar Road Clinic; Cedar Road Pharmacy. Today's visit was at 11:00. Next appointment: Dr. Farouk, Thursday 4 June at 11:15. Blood test: Thursday 14 May at 8:30 at Cedar Road Clinic, second floor.
- **Files:** One file, already generated for the tester at
  `docs/persona-testing/lab/work/samir-files/diltiazem-box.jpg`
  — exactly 1 file, a 1200×900 JPEG photo of Baba's Diltiazem 120 mg medicine box from Cedar Road Pharmacy (label dated Wednesday 13 May 2026; dose "ONE tablet in the MORNING and ONE tablet at NIGHT"; "Do not eat grapefruit"). Samir took this photo with his phone on Wednesday; it is in his phone gallery when he is in the waiting room in scene 4. He has no other files. (Generator: `docs/persona-testing/fixtures/samir.mjs`.)

## Recording what Samir sees

For every new screen or panel, before deciding what Samir clicks or taps, write down:
- the exact words of the screen title, headings, buttons he considers, placeholder text and messages, copied word for word in quotes;
- every word, symbol, punctuation mark or shortcut he cannot explain in his own words — quote it exactly and say what he guesses it means;
- his own plain-language description of what he thinks the screen is asking for.

Do this in every scene, including sign-in, the first workspace, the note/editor, project lists, dialogs, phone layout and error messages. A spelling or capitalization mistake on screen is evidence too; keep it.

## Persona limits (measurable)

- **No hidden shortcuts:** Samir uses only visible buttons, menus, labels and touch controls. He does not know keyboard shortcuts unless a plain-language hint on screen tells him; the tester must not use shortcuts (Tab-to-add, Ctrl+K, Ctrl+S, right-click menus, etc.) to rescue a step. Ordinary Enter to submit a form and Backspace/Delete to fix a typo are allowed.
- **Reading:** English is his third language. He reads every line once, slowly, and stops at unexplained computer words. He does not know what Markdown, a node, a branch, a template or OPML are, or any other computer word he cannot explain in his own words.
- **Patience:** For any single action he tries at most **2 different ways** or **60 seconds**, whichever comes first. If he still cannot do it, he says quietly "I don't know what I'm supposed to put here" or "This is for cleverer people", records what he tried, and gives up on that action. He never asks for help.
- **Quit rule:** If one screen needs him to understand **3 or more technical words or symbols** just to continue, or if he cannot find where to type for **2 minutes**, he closes the laptop (or locks the phone) and quietly stops. Record that as his result. Later steps are then done out of character, clearly marked.
- **Phone:** One thumb. He does not pinch-zoom unless text is too small to read; if a sentence needs sideways scrolling or zooming, he treats it as unreadable and stops trying to read that screen. He reads what fits on the screen.
- **Photo (scene 4):** He tries at most 2 ways / 60 seconds to add the medicine photo. If he fails, he gives up on the photo only and continues with the rest; record it.
- **One sentence:** He never says a word he does not understand. When telling Nadia what the app is for, he uses his own words, not words copied from the screen if he could not explain them.

## The day

### Scene 1 — Wednesday 13 May, 16:40 — Bakery back office, old laptop (`main`)

The lunch rush is over and the invoices are on the desk. Nadia told Samir at lunch to start writing things down, so he searched for a notes app and opened this page for the first time. He has no account and does not know what the app is called or what it does.

1. **S-1.1 — Look at the first screen and decide what this place is.**
   Read the title and every visible line on the sign-in page without clicking anything yet. Record word for word what he sees and any word or symbol he cannot explain.
   **Expected:** Before doing anything else, Samir can say in one plain sentence what kind of app this is and whether he needs to make an account. Nothing on the screen looks like it is only for people who already know the app.

2. **S-1.2 — He has never been here and needs an account; find how a new person starts.**
   Look around the sign-in screen for the way a new person creates an account (do not sign in with someone else's account). Record the exact labels he reads and any hesitation about which one to press.
   **Expected:** He finds the place for a new person within 15 seconds; the screen does not ask for a card, email code or invitation.

3. **S-1.3 — Start making an account, choosing username `samir`, with password `bakery7`.**
   Type the username and password and submit. If the form does not seem to submit, look closely at the password field for any message or highlight (including a message shown by the browser itself) and record it word for word.
   **Expected:** The screen tells him in plain English what is wrong with the password and what to do (for example, how many characters are needed), without losing his username or showing a code.

4. **S-1.4 — Fix the password to `bakery2026` and create the account.**
   Correct the password and submit. Record the exact first screen after the account is made and every word or symbol he does not understand there.
   **Expected:** The account opens without email, phone number or payment. He can tell he is inside his own account and that nothing is broken.

5. **S-1.5 — Look at what the app put in front of him after signing up.**
   Before touching anything, read the whole first workspace: project names, map words, open panel text, buttons, symbols and shortcut hints. Write down word for word which part he thinks belongs to him and which part he does not understand. Do not skip any panel or line because it looks technical.
   **Expected:** Within 30 seconds he can explain what this screen is and which part is his to write in. Nothing he must pass to reach his own writing requires understanding unexplained symbols or feels like another person's work.

6. **S-1.6 — He wants his own place for Baba's health; make a new project called `Baba's health`.**
   Find how to start a fresh project and type `Baba's health`. Record what he tries and the exact name that appears.
   **Expected:** A project called `Baba's health` appears and he can tell it is his and ready for his notes; creating it asks no question about file formats or computer terms.

7. **S-1.7 — Write the first thing about today's doctor visit: `Doctor visit - Wednesday 13 May 2026`.**
   Put this as a new idea/note inside `Baba's health`, in his own plain words. Record how many ways he tries to add writing and what he sees while typing. If he is unsure where to type, record the exact words on the screen that did not help.
   **Expected:** The words `Doctor visit - Wednesday 13 May 2026` appear clearly inside `Baba's health`, and not in any other place, after at most 2 attempts. He does not have to learn a shortcut or type a symbol to get the title in.

8. **S-1.8 — Check that the first words are really saved and he can find them again.**
   Wait 5 seconds, then leave that idea (go back to the map or project), reopen it, and look at what the app shows about saving. Record exact save wording/symbols and how he knows it is kept.
   **Expected:** After at least 5 seconds and leaving/reopening, the title is still there and he can find it within 30 seconds. There is a clear plain sign that it is saved, without him needing a special key or a save button he does not know.

### Scene 2 — Wednesday 13 May, 17:15 — Same desk, after a short phone call

A supplier called about the Saturday wedding order. The pharmacy bag is still on the desk. Samir sits down again, worried he will mix up Baba's instructions, and wants to write everything the doctor said in one place.

9. **S-2.1 — Open the doctor visit note and find where the longer sentences go.**
   Open `Doctor visit - Wednesday 13 May 2026` (or the item he made) and look for the place meant for what the doctor said. Record every tab, heading, button and symbol he sees, and which one he thinks is for writing notes.
   **Expected:** He can point to a clear place for longer notes and start typing there; the words are ordinary ("notes", "write", or a blank page) or explain themselves. He does not have to pick a format first.

10. **S-2.2 — Write the medicine instruction, exactly:**
    `New medicine: Diltiazem 120 mg. One tablet in the morning and one at night (twice a day).`
    Type it as one message in the doctor visit note. Record exactly how it looks on screen while typing and after.
    **Expected:** The full sentence appears exactly as typed, readable, with no extra symbols, boxes or marks inserted around his words, and he can tell it will be kept.

11. **S-2.3 — Write `No grapefruit.` but make the typing mistake `No grapefuit.` first, then fix it.**
    Type the line with the mistake, notice it on re-reading, fix it to `No grapefruit.`, and check nothing else changed.
    **Expected:** He can correct one word with ordinary Backspace/Delete; the corrected line reads `No grapefruit.`; the earlier medicine sentence is untouched and still complete.

12. **S-2.4 — Add the blood test, exactly:**
    `Blood test: Thursday 14 May at 8:30 in the morning. Cedar Road Clinic, second floor.`
    Put it with the other instructions.
    **Expected:** The blood test line appears in full, with `Thursday 14 May`, `8:30` and `second floor` readable in the same place as the medicine; no words are cut off or hidden below an awkward edge.

13. **S-2.5 — Add the next appointment, exactly:**
    `Next visit: Dr. Farouk, Thursday 4 June at 11:15.`
    **Expected:** The next visit line appears in full and stays with the medicine and blood test instructions in one note, not in a separate place he would have to remember.

14. **S-2.6 — Check the instructions saved themselves.**
    Wait 5 seconds, go back to the map/list, then open the doctor visit note again. Look for any save wording or warning. Record exact wording.
    **Expected:** Every line is still there after leaving and reopening, and the screen clearly says (in plain words or a plain symbol he understands) that saving is finished. Samir does not need to know a secret save key.

15. **S-2.7 — The supplier calls back about the wedding order (interruption).**
    Act this out honestly: leave the page untouched for 20 seconds (this stands for 20 minutes on the phone), then come back to the same laptop. Do not reload yet. Look at what the screen shows on return.
    **Expected:** When he comes back, his note is still there or can be returned to in one obvious action, with no error, no lost lines and no changed words.

16. **S-2.8 — Read the instructions aloud as if telling Nadia.**
    Read from the screen, without hunting in menus, the medicine, the grapefruit rule, the blood test day/time/floor and the next visit. Record any fact that is missing, misspelled, cut off or in a different place from the others.
    **Expected:** Samir can read all five facts in one place: Diltiazem 120 mg; one in the morning and one at night; no grapefruit; blood test Thursday 14 May 8:30, Cedar Road Clinic second floor; next visit Dr. Farouk Thursday 4 June 11:15.

17. **S-2.9 — He is afraid of missing tomorrow's blood test; look for a reminder.**
    Look for a way in the app to be reminded about the 8:30 blood test tomorrow morning, or to make tomorrow's test stand out when he opens the app. Try at most 2 places (for example, on the note itself or in the app's menus). Record the exact words of anything that looks like a date, alarm, task, reminder or calendar, and say whether he is confident.
    **Expected:** Either Samir sets something that will visibly remind him on Thursday morning, or he plainly understands that the app will not remind him and says what he will do instead so he does not miss the test. He does not leave believing he will be reminded when nothing was set.

### Scene 3 — Wednesday 13 May, 19:25 — Bakery after closing, old laptop reopened

The bakery is closed and the chairs are up. While counting the till, Samir thought of questions he wants to ask Dr. Farouk at the next visit. He opens the old laptop again to put them with Baba's health where he can find them tomorrow in the waiting room.

18. **S-3.1 — Come back three hours later and find his project again.**
    Act this out: reload the `main` page (this stands for closing the laptop at 17:30 and opening it after closing; if the app asks him to sign in, use `samir` / `bakery2026`). Find `Baba's health` and the doctor visit note without help. Record how long it takes, how many clicks, and the exact first screen.
    **Expected:** Within 30 seconds and at most 3 clicks, his saved doctor's note is on screen again with all the instructions; nothing is lost and he does not have to remember a special command.

19. **S-3.2 — Add a place for questions for the next visit, titled exactly:**
    `Questions for Dr. Farouk - Thursday 4 June`
    Put it inside `Baba's health`, beside or under the doctor visit, not in a different project.
    **Expected:** The new title appears in the same project as the doctor's instructions and is clearly for the next visit; he did not have to choose a technical type or format.

20. **S-3.3 — Write the first question, exactly:**
    `Can Baba take the new tablet with his other blood pressure tablet?`
    **Expected:** The full question appears readable and saved, with no extra symbols around it, and it is clearly one of his questions for the doctor.

21. **S-3.4 — Change his mind about the second question.**
    Start by typing `What if he forgets a dose? Is that dangerous?` Then decide it is too long and replace the whole thing with `What should we do if he forgets a tablet?` Check there are no leftover words from the first version.
    **Expected:** The shorter question completely replaces the longer one; no pieces of the old sentence remain; the first question is unchanged.

22. **S-3.5 — Add the third question, exactly:**
    `How long will he need the new medicine?`
    **Expected:** All three questions appear together, each as a complete readable question, on the laptop screen without needing sideways scrolling.

23. **S-3.6 — Make sure he will find these questions in the waiting room tomorrow.**
    Leave the questions and go back to the map or project, then reopen them. If marking them so they stand out (for example a star or mark) is obvious in plain words, use it; otherwise leave them directly under `Baba's health`. Record what he did and where he plans to look tomorrow.
    **Expected:** All three questions are still there, complete and saved, in the same project as the doctor visit; Samir can say exactly where he will look on his phone tomorrow without needing to search. If he marks them, he can explain in plain words what the mark means.

24. **S-3.7 — Finish for the night and check nothing is waiting to save.**
    Wait at least 5 seconds after the last edit and look for any save wording, warning or error. Do not close or reload yet. Record exact status wording.
    **Expected:** The screen shows no warning, error or unfinished-saving message; Samir is confident everything is kept before he stops using the laptop.

### Scene 4 — Thursday 14 May, 08:05 — Cedar Road Clinic waiting room, phone (`phone`)

Baba is called in for the blood test. Samir sits in the waiting room with his phone, on mobile data, and wants to read what the doctor said and look at his questions for the next visit. The phone is in his hand, not the laptop.

To act out the night passing honestly: after scene 3 is finished, run
`node docs/persona-testing/lab/lab.mjs restart-server samir`
(the app restarts on the same saved data). Then use the `phone` device: reload its page so it is like taking the phone from his pocket and opening the app fresh. Leave `main` alone from now on.

25. **S-4.1 — Open the app on his phone and sign in.**
    On the `phone` device, look at the sign-in screen, then type username `samir` and password `bakery2026`. Record the exact labels and any messages, and whether he can read the fields with the phone keyboard open.
    **Expected:** He signs in on the first try with the username and password he used yesterday; nothing asks for a code from an email he cannot reach; the screen and keyboard are usable with one thumb; record the exact first screen after sign-in and any words he does not understand.

26. **S-4.2 — Find what he wrote yesterday.**
    From opening the app, find `Baba's health` and the note he made, `Doctor visit - Wednesday 13 May 2026`. Count taps and seconds. Record every screen on the way and anything he does not understand.
    **Expected:** Within 30 seconds and at most 3 taps he can see `Baba's health` and the doctor visit note on the phone, without searching or remembering a special gesture.

27. **S-4.3 — Read the doctor's instructions on the phone screen.**
    Read the note as it appears, without pinch-zooming or scrolling sideways. Record exactly which lines he can read, which words are tiny or cut off, and whether he has to turn the phone or scroll a lot.
    **Expected:** All five facts are readable in full sentences on the phone at normal reading: Diltiazem 120 mg; one tablet in the morning and one at night (twice a day); no grapefruit; blood test Thursday 14 May 8:30, Cedar Road Clinic second floor; next visit Dr. Farouk Thursday 4 June 11:15. Nothing important requires zooming or sideways scrolling.

28. **S-4.4 — Find the questions for the next visit while waiting.**
    Look for the questions for Dr. Farouk on the phone. Count taps/time and read all three without zooming or sideways scrolling. Record what he sees and any word he does not understand.
    **Expected:** Within 30 seconds and at most 3 taps from the doctor's note (or opening the project) he finds all three questions in full, readable on the phone; he can read them out to show the doctor later.

29. **S-4.5 — A new question comes to mind and he adds it on the phone, exactly:**
    `When will we get the blood test result?`
    Add it with the other questions for the next visit. Then leave that idea and open it again to see whether it stayed.
    **Expected:** The new question appears with the other three, full and readable; it stays saved after leaving and reopening, and the phone keyboard does not hide it permanently.

30. **S-4.6 — He has a photo of Baba's medicine box on his phone and wants it with the doctor's note.**
    Find how to add the photo from the phone gallery, using this exact file:
    `docs/persona-testing/lab/work/samir-files/diltiazem-box.jpg`
    Try at most 2 ways or 60 seconds. Record what he tries, what labels he sees, and whether the photo ends up with the visit note. If he cannot find it, record that he gives up on the photo only (his limit) and continues.
    **Expected:** The photo of the medicine box is kept with the doctor visit note and can be seen again on the phone without going back to the gallery; Samir can explain in his own words that the photo is with the instructions.

31. **S-4.7 — Put the phone away, then open the app again from scratch.**
    Act this out: close the phone tab/page (or reload it) and open it again; if signed out, sign in with `samir` / `bakery2026`. Find the doctor's instructions, the four questions and the photo if it was added. Record taps/time and what is there.
    **Expected:** After closing and reopening, the instructions, all four questions and the photo (if added) are still there; he finds them again within 30 seconds and at most 3 taps; nothing is missing, blank or scrambled.

### Scene 5 — Thursday 14 May, 08:55 — Clinic entrance / bus stop, phone (`phone`)

The blood test is done and Baba is waiting for the bus. Nadia rings to ask how it went and whether the app she told him about was any use. Samir stays on the phone with her for a minute before putting it away.

32. **S-5.1 — Tell Nadia in one sentence what this app is for.**
    Say it in Samir's own words, aloud or written in the report as the exact sentence he would say. Do not use any word he did not understand on screen.
    **Expected:** One sentence that a person who has never seen the app understands, in plain words, matching what he actually did with it (writing down what the doctor said and his questions for Baba's health). It contains none of the technical words he met on screen or could not explain in his own words (for example node, branch, Markdown, OPML or template).

33. **S-5.2 — Tell Nadia whether he will open the app again tomorrow (Friday), and why.**
    Record the exact yes or no and his reason in his own words.
    **Expected:** A clear yes or no with a reason that fits his real experience in scenes 1–4. If yes, he names a plain need it helps him with (for example, having Baba's instructions with him); if no, he says plainly what stopped him.

34. **S-5.3 — Before putting the phone away, check whether anything in the app will bring him back for the next visit (Thursday 4 June 11:15).**
    Open the app once more from closed and look at what is on screen when it opens. Record whether anything shows a reminder or appointment for 4 June, and his exact reaction.
    **Expected:** Either he sees a clear reminder of the next appointment, or he plainly knows the app will not remind him and names what he will rely on instead (for example, Nadia, a paper calendar or his phone alarm).

## What to measure

Record these numbers in the report:

1. **Time to first saved words on day 1:** from seeing the sign-in page to `Doctor visit - Wednesday 13 May 2026` being saved after reopening. Also record the number of wrong turns before it.
2. **Unfamiliar words and symbols:** count per scene, with the exact quoted list of every word and symbol Samir could not explain (including on the first screen, the first workspace, the note screen and the phone screens).
3. **Self-blame moments:** number of times he says anything like "I don't know what I'm supposed to put here" or "this is for cleverer people", with exact quotes and step IDs.
4. **Doctor facts kept:** how many of the 5 facts (medicine name and dose, twice a day / morning and night, no grapefruit, blood test Thursday 14 May 8:30 second floor, next visit 4 June 11:15) are readable in one place on the laptop and again on the phone, and whether any are missing, misspelled or cut off.
5. **Waiting-room finding:** time and taps from opening the app on the phone to seeing the doctor's note, and to seeing all questions for the next visit. Count questions found out of 4.
6. **Reminder confidence:** yes/no — did he find any reminder for the Thursday blood test (scene 2) or the 4 June next visit (scene 5)? Quote exactly what he found or said he would rely on. Is he confident he will not miss the test?
7. **Sister's sentence:** exact one-sentence answer in S-5.1, whether it contains any technical word, and exact yes/no and reason in S-5.2.
8. **Photo:** whether the medicine-box photo is attached to the note and still visible after reopening (yes/no), number of attempts, and where he looked.

## Coverage

| Goal | Covered by | Evidence the tester records |
| --- | --- | --- |
| 1. First time: get to the point where you can write something | Scene 1, S-1.1–S-1.8 | Account made, own project `Baba's health` created, first title written and still there after reopening; time and wrong turns; quoted confusing words |
| 2. Write what the doctor said today: new medicine twice a day, no grapefruit, blood test Thursday | Scene 2, S-2.1–S-2.8; read back on phone in S-4.3 | All instructions readable in one place on laptop; typo corrected; survives interruption and reopening; all facts readable on phone |
| 3. Add questions for the next visit and put them where they are found in the waiting room | Scene 3, S-3.2–S-3.6; found on phone in S-4.4–S-4.5 | Three questions saved under `Baba's health`; fourth added on phone; all four found in waiting room with time/taps |
| 4. Next day: open the app on the phone and read what the doctor said | Scene 4, S-4.1–S-4.3 and S-4.7 | Signs in on phone; finds note within 30 seconds; reads all instructions without zooming/sideways scrolling; survives close and reopen |
| 5. Tell his sister in one sentence what the app is for, and whether he will open it tomorrow | Scene 5, S-5.1–S-5.2 | Exact one-sentence explanation with no jargon; exact yes/no and reason for opening it tomorrow |

Extra needs also tested: being reminded of tomorrow's blood test and the next appointment (S-2.9, S-5.3), and keeping the medicine-box photo with the instructions (S-4.6).
