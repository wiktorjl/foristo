# Brief: carry out one persona's day and report

You are testing Foristo, a mind mapping and notes app, by living through one persona's day in a real browser.

Read first, and in this order: your persona's section of `docs/personas.md`, which the coordinator gives you (who you are), `docs/persona-testing/lab/README.md` (your browser), `docs/persona-testing/plans/<persona>.md` (your day). **Do not read** the rest of `docs/personas.md`, the app's source, its tests or its guide until every step has been tried: this person has not read them either.

## Doing the day
- Carry out every step in order, in the live browser. Act, look (`snap`), then decide the next action from what is on the screen, as the persona would. Do not write one long script for the whole day.
- Use only what a person can do: click, tap, type, press keys, choose files, drag. Never call the app's API, change its database or storage, or force hidden elements to get a step to pass. You may *read* the page or a downloaded file to check a result.
- Stay in character. If the persona would give up, record that, then carry on out of character, marked as such, so that later steps are still tested.
- **Separate the app's faults from your own.** When a step fails, try it again the way a person would, with real mouse and keyboard input, and look at a snapshot or the state of the page. A wrong selector, a timeout in your own code or a missed click is not a finding. A finding needs an observation you can repeat. Try twice before calling anything a bug, and say how to reproduce it.
- After the last step you may look at the guide or source, only to explain a finding. Say when an explanation comes from the source.
- Take a screenshot at the end of each scene and at every failure.

## The report
Write `docs/persona-testing/reports/<persona>.md`:
1. **Verdict**: two or three sentences. Would this persona keep using the app? Then one line with the counts of passed, partly passed, failed and not tested steps. The counts must match the table.
2. **The day as it happened**: a short account per scene, with what the persona did, felt and got stuck on.
3. **Results**: a table with every step ID from the plan, result (Pass, Partly, Fail, Not tested) and what was actually observed.
4. **Findings**: ordered by how much they hurt this persona. For each: type (Bug, Missing feature, Hard to use), severity (High, Medium, Low), steps to reproduce, expected, observed, evidence.
5. **What worked well**: specific things.
6. **Measurements**: the numbers the plan asked for.
7. **Limits of this test**: what was simulated or could not be judged. You are a scripted browser, so your typing speed is not a person's, and you cannot judge beauty.

Report only what you did and saw. If you did not try it, it is Not tested. Never fill in a likely result. Copy at most three telling screenshots to `docs/persona-testing/reports/images/<persona>-<name>.png` and show them in the report with relative links. Write plainly, for someone who has not seen the plan.

Change nothing else in the repository. No commits, no installs, no other agents. When the report is written, run `node docs/persona-testing/lab/lab.mjs stop <persona>`. Reply with at most fifteen lines: verdict, counts and the top three findings.
