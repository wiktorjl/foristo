# Changelog

Recent features and fixes, newest first. Each image includes the changelog from its source checkout.

Each section is headed by the version that first included it and its UTC release date. Changes under **Unreleased** are finished but not in a release yet. A version without a section contains no user-visible changes. Sections headed only by a date shipped as version 1.0.0.

## Unreleased

### Changed

- AI request history keeps your latest 500 requests, or fewer once they take more than 64 MB together, so it can no longer fill the server's disk.
- An account stays signed in at up to 1000 places. One more sign-in ends the session that was used least recently.
- When you start Foristo from its source without building it first, only your own computer can reach it. Run `npm run build` first to serve other computers.
- On a new installation, only the user that runs Foristo can read the database file. Existing files keep their permissions.

### Fixed

- Someone without an account can no longer keep the server busy with large or very slow requests. Sign-in requests are limited to 16 KB and 30 seconds, and other requests are read only from signed-in accounts. Large uploads and imports over slow connections still work.
- New usernames can no longer contain line breaks or invisible characters, which could imitate another name or forge a line in the server's log. Existing accounts can still sign in.
- The sign-up setting changes only when a request says `true` or `false`. Before, `"false"` as text opened sign-ups.
- AI endpoints at reserved IPv6 addresses are refused however the address is written.
- Updated components with known security problems.

## 1.1.55 - 2026-12-28

### Changed

- Foristo is now open source under the [MIT license](https://github.com/wiktorjl/foristo/blob/main/LICENSE): you may use, change and share it, also commercially, as long as you keep the copyright notice.

## 1.1.53 - 2026-12-28

### Changed

- The Mac download is for Apple Silicon (M1 or later) only. On an Intel Mac, build the app from the source or use Foristo in a browser.

### Fixed

- After you restore chosen ideas from an earlier version, keyboard shortcuts such as Undo always work on the map right away. On a busy computer, you sometimes had to click the map first.

## 1.1.52 - 2026-12-28

### Added

- Download Foristo for Windows, macOS and Linux from the [Releases page](https://github.com/wiktorjl/foristo/releases), with checksums and what changed in each version.

### Changed

- The container image is now `ghcr.io/wiktorjl/foristo`. A server that uses the old address no longer gets updates until you change it, as the deployment guide describes.

### Fixed

- The Linux AppImage starts without installing FUSE 2 (`libfuse2`).
- The `.deb` installs the sound library Foristo needs (`libasound2`), without which it did not start on a minimal system.

## 1.1.51 - 2026-12-27

### Added

- Open Foristo without a connection: in a browser where you are signed in over HTTPS, the projects you opened last are there to read and edit when the server cannot be reached, and your changes are saved once it answers. Signing out removes them from the device.
- Templates keep the files and images attached to their ideas, and every project started from one gets its own copies. Untick the choice when saving to leave them out.

## 1.1.50 - 2026-12-27

### Added

- Give an idea a status, a person and a due date in its details. The card shows them, in red once the task is late, and **Tasks** in the project menu lists what is late and what is due this week. It can also hand the dates to your calendar, which then reminds you.
- **Present tour** plays a presentation tour full screen on the map, without showing your speaker notes to the audience.
- Import a whole folder of Markdown notes, or several files or a zip of them, as one project with their links intact, and export a project as a folder with a file for each idea.
- Version history shows what restoring a version would bring back, change and remove, and can restore single ideas or branches while everything newer stays.
- Go back to the idea or note you were at with the browser's Back button or `Alt+←`.
- **Draw links between notes on the map** in Find turns the `[[links]]` in your notes into lines on the map.
- Click a picture in a note or in an idea's details to see it at full size.
- Record a voice note directly in Notes.
- `Shift+Enter` adds an idea above the selected one, and after moving an idea or adding one between others, **Tidy up** puts the cards in order.
- Export one main branch at a time as an image or PDF, so that it stays readable on a slide, and open the preview larger.

### Changed

- Find lists ideas with exactly the name you typed first, and shows where each result sits in its project.
- Large maps open with their main branches in view instead of an almost empty screen, and **Fit** zooms out far enough to show the whole map.
- New and empty notes open in Live preview with a plain invitation to write. Settings can change it back to Source.
- On a phone, the main buttons have names, and the selected idea's note is one tap away.
- The top bar says whether everything is saved. The first screens explain mind maps and notes in plainer words, and the line styles are called joined, square and curved.
- Cross-links have an arrow to the idea they point to, and **Links** says which way each one goes. While linking or moving an idea, **Find…** reaches ideas that are far away.
- Arrow keys no longer jump to the other side of the map when nothing lies in that direction.
- An imported project is named after its main idea, and a preset you adjusted stays recognizable in Settings.
- Links from other notes name the heading they point to.

### Fixed

- The button that hides a branch is large enough to tap when the map is zoomed out.
- Clearing task progress in a template also removes progress percentages that came from an import.
- Text added below the details of an imported idea no longer joins their list.

## 1.1.49 - 2026-12-27

### Changed

- The text limit of an account now also counts connections, presentation tours and restored versions, so one account can no longer fill the server's disk with them. Deleting, and undoing what you added, still work at the limit.

### Fixed

- Bringing back or moving thousands of ideas at once takes a fraction of a second instead of up to half a minute, during which nobody else could use the server.

## 1.1.48 - 2026-12-27

### Changed

- Lena keeps summaries short and avoids technical words such as Markdown unless you ask about files. A new project's first note says “The main idea of this project.” instead of “Root node of the mind map.”

### Fixed

- Lena answers in your language when you ask her to translate something into another one, and asks which idea you mean more reliably when nothing is selected.

## 1.1.47 - 2026-12-27

### Added

- Ask Lena to put ideas side by side or one above the other, and they end up in the order you named, each with room for what is under it.
- Lena can tell you where to find what she cannot do herself, such as presentation tours, exports, undo and templates, and says when she is not sure instead of guessing.

### Fixed

- Lena's reply no longer leaves out the answer when she looked something up after writing it.
- “Add a branch here” adds it under the selected idea instead of at the top of the project. When nothing is selected and it is unclear which idea you mean, Lena asks instead of picking one.
- Lena replies in the language you write in, describes her proposals in everyday words, and no longer shows links that open nothing.
- When an AI provider answers Lena in the wrong format, she asks again instead of ending with an error.

## 1.1.46 - 2026-12-26

### Added

- Three themes from the forest and the jungle, in the new **Nature** category: **Fern Glade** is light, with pale moss and fern green, **Rainforest** is deep green with bright leaves, and **Redwood** has dark bark, soft moss and amber.

### Fixed

- When your projects cannot be loaded, the page says so instead of inviting you to start your first project. It keeps trying and opens the project you last used once the server answers.
- The Lena button moves beside an idea's open details instead of covering part of them, such as a color in the **Style** tab.

## 1.1.45 - 2026-12-26

### Fixed

- Text you select while editing an idea's notes in its details is now highlighted, in Source and Live preview. Selecting with Ctrl/⌘+A, Shift and the arrow keys, or the mouse already worked there, but nothing showed it.

## 1.1.44 - 2026-12-26

### Added

- Give ideas more character with three new borders: **Sketch** looks drawn with a pen, **Crayon** like wax, and **Notepad** turns a card into a ruled page. Rounded cards can also have slightly rounded, very rounded, cut, scooped or square corners. The new looks appear in exported images and PDFs, and Lena can use them too.
- The line from an idea's parent can have an arrow at the idea, at the parent, or at both ends. Choose it under **Line from parent** in the Style tab. Exported images and PDFs show the arrows.

### Changed

- The **Style** tab and the formatting panel are shorter and grouped by what each setting changes: **Card**, **Text** and **Line**. Each setting is one row that shows its current look and opens when you click it, so everything about a border is behind **Border**. The Style tab starts with a picture of the idea and its line.
- Choosing a fill or a border for an idea that is only text turns it into a card, so that you see what you chose.
- Clicking or tapping the empty map deselects the selected ideas. Details that are open stay open.

## 1.1.43 - 2026-12-25

### Fixed

- Opening or reloading the page while the server restarts or is briefly unavailable no longer signs you out in every tab. You stay signed in, and your workspace opens by itself once the server answers.
- An import or export started right after another one finished is no longer refused because one of yours is “still running”.

## 1.1.42 - 2026-12-25

### Added

- Notes, idea details and map cards show more of the Markdown you know from Obsidian, VS Code and GitHub: math between `$` or `$$`, Mermaid diagrams, footnotes, colored code, nested lists, reference links, bare web addresses, links to a heading, image sizes such as `|300x200`, and safe HTML such as `<kbd>` and `<details>`.
- Choose how notes open under Settings → Display & UI settings → Notes & Editing: the view for new and empty notes, and the view for notes with text, including the one you last used for each note.
- Type a mark such as `*` or a bracket over selected text to put it around the text, or paste a web address over it to make a link.

### Changed

- Notes and idea details now edit Markdown the same way. New and empty notes open in Source, ready to write; notes with text open in Reading. Both places have the same view switch, **Insert image** button, `@ai` lines and shortcuts, and double-clicking the text in Reading starts editing there.
- An image pasted or dropped into an idea's text in the details panel goes into the text, as in Notes. Elsewhere in the panel it is still attached to the idea.

### Fixed

- Switching between Live preview, Source and Reading keeps your place in a long note, and headings keep their size.
- A note's title can be edited while reading it.

## 1.1.41 - 2026-12-25

### Added

- Lena can look things up on the web with Brave Search, once you add a search key under **AI models → Web search**. She shows you the exact words of each search first, and nothing is sent until you choose **Search**. Answers list the pages that were found, with links. Request history shows what was searched for, but not the results.

### Changed

- Without web search, Lena says that she cannot look something up instead of answering as if she had.

## 1.1.40 - 2026-12-25

### Added

- Lena can see how the map is laid out and arrange it: apply any layout to the map or a branch, align, space out and place ideas, and set sizes, shapes, colors and line styles. She can also draw boundaries and summaries. The proposal shows a picture of the result, and one undo brings everything back.
- Ask Lena to show you something, and she selects the ideas, moves the view to them, or expands and collapses branches right away.

### Fixed

- After you add a stop to a presentation tour and move straight on to its title or notes, the focus stays there, so the first letters are no longer lost on a slow device.

## 1.1.39 - 2026-12-25

### Added

- Lena works across all of your projects. Ask what is due this week in any of them, look something up in another project, or have her add to or edit one without opening it. Each project's changes are a separate proposal to approve, with their own undo and history version. She only ever reaches projects of your own account.

## 1.1.38 - 2026-12-25

### Fixed

- Switching an idea's notes to Source or Live preview places focus in the Markdown editor so `Ctrl+A` / `⌘A` and other editing shortcuts work immediately.

## 1.1.36 - 2026-12-25

### Added

- Export a project or selected branches as PNG, SVG or PDF, or print them. Choose the theme, a transparent background and the paper size, and preview large maps split across several pages.
- Copy, cut, paste and duplicate ideas with everything inside them, including notes, formatting, tasks, images and files, within a project or into another one. Cut ideas stay in place until they are safely pasted.
- Paste an outline, Markdown or a task list onto the map to turn it into branches. Longer text opens a preview that you can edit first.
- Import maps from Xmind, Markdown, FreeMind, Freeplane and MindManager with their notes, tasks, images, attachments and connections. A preview shows the outline and lists what will be left out or changed before anything is saved.
- Give ideas a shape, their own fill, text and border colors, and a line style. Format one idea, several, or a whole branch in a panel beside the map, and copy a style from one idea to others.
- Select several ideas with `Shift` or `Ctrl`/`⌘`+click, by dragging an area, from the keyboard, or with **Select** on a phone. Move, format, star, align, tidy or delete them together. **Move to…** finds a new parent by name.
- Draw a labeled boundary around ideas, or sum them up with a bracket and a short text. Both follow the ideas as you move, collapse or add to them.
- Start a project from one of 11 templates, insert a template inside an idea, and save a branch or project as a template of your own. Foristo tells you what a template leaves out, such as attached files.
- Arrange a map as a logic chart, organization chart, vertical tree, fishbone or timeline. New ideas join the row, list, timeline or rib they are added to, and arrow keys follow the arrangement.
- Open every action for the selected ideas with a right click, `Shift+F10`, or **More** on a phone, or find them by name in **Find**. Each change is a single undo step.

### Changed

- `Shift`+click adds an idea to the selection, and `Shift`+drag on the empty map selects an area instead of panning.
- On phones, **Star** moved from the toolbar into **More**.
- Connections to children in a row or column leave from the side facing them, and new ideas continue the line color of their branch.
- Balanced tree keeps the branches of one boundary together. Layouts other than Radial leave room for boundaries and summaries.
- Markdown exports list labeled boundaries and summaries with their ideas.

## 1.1.35 - 2026-12-25

### Changed

- Turbo is now called Foristo and has a new leaf logo in the app, browser tab, installed web app and desktop app. Accounts, projects, settings and backups carry over. On a Mac, delete the old Turbo app after installing Foristo; both open the same projects.
- The name, logo, texts and icon colors now come from one `branding` folder, so you can build the app under your own brand.

## 1.1.34 - 2026-12-25

### Added

- Lena can add whole branches of ideas with notes and tasks, update many ideas at once, edit several notes, move ideas, and add, rename or remove links.

### Changed

- Everything Lena proposes in one answer is now a single proposal to approve or reject, saved as one version and undone in one step. If something it touches has changed in the meantime, nothing is overwritten and Turbo says why.

## 1.1.33 - 2026-12-25

### Changed

- Lena finds her way around larger projects. She can search every idea and note by words, task status, priority, assignee, due date, star, color, branch or edit date, follow links and backlinks, and read long notes by section, so questions such as "What is overdue under Launch?" are answered from the whole project instead of its first excerpts.

## 1.1.30 - 2026-12-25

### Fixed

- Restoring a very large version of a project now refuses safely when the server does not have enough memory, instead of risking a crash.

## 1.1.28 - 2026-12-24

### Added

- Server administrators can reset forgotten passwords and limit how much space each account uses for notes and history. New servers give the first account administrator access and start with demo access disabled.

### Fixed

- Turbo retries interrupted saves and recovers pending edits to ideas and tours. A rejected title no longer blocks later changes.
- Uploads survive switching databases. Upgrades report missing files and preserve the available data in a backup.
- Large projects open and transfer with less server memory. OPML exports include images pasted into notes and preserve edit dates.
- AI edits use the whole note or explain why it is too long. You can stop a Lena request without losing your draft.
- Radial maps stay compact, very long cross-links use solid lines for faster drawing, and typing in large notes preserves expanded sections.
- Touch controls are easier to reach when rotating a phone or opening the keyboard. Fixed zoom, text composition and downloads in Firefox and Safari.
- The desktop app offers to reload a crashed window and waits for imports that take longer than five minutes.

## 1.1.26 - 2026-12-20

### Added

- Paste, drop, or use the **Insert image** button in Notes to upload images directly into a note's Markdown. Uploaded images render inline in Live preview, Reading mode, and expanded mind-map cards, and stay protected with the project's files while referenced in live notes or version history.
- Type `[[` in Notes or idea details to open autocomplete for every note and idea in the open project (or create a new note), and see incoming backlinks in the note footer and the idea **Links** tab alongside outgoing `[[links]]`.

### Changed

- Mind map idea details now use the same Markdown editor as Notes, with **Live preview**, **Source**, and **Reading** modes, `Ctrl+E` / `⌘E` mode toggling, Obsidian syntax rendering, `[[links]]` navigation, and Markdown formatting shortcuts instead of a separate plain text box.

## 1.1.25 - 2026-12-20

### Added

- Download a [macOS installer](docs/desktop-app.md#macos) for Apple Silicon or Intel from GitLab without building Turbo yourself.

## 1.1.24 - 2026-12-20

### Added

- Turbo desktop app for macOS, Windows and Linux. Turbo runs in its own window with its own icon, without Docker, Podman or a browser, and keeps your projects, uploads and settings in your user account's application data folder. Build the installers with `npm run package:desktop-app`; the [desktop app guide](docs/desktop-app.md) covers installing, backups, and moving a container installation into the app. Only Turbo's own window can reach its built-in server. Web links in notes open in your browser, and closing while changes are still saving asks first.

## 1.1.23 - 2026-12-18

### Changed

- Removed Outline mode, so each project is worked on in the Mind map and Notes. `Ctrl+\` / `⌘\` now switches between the two.

## 1.1.21 - 2026-12-15

### Added

- Delete an idea together with everything inside it, as one step you can undo. Tick **Also delete the ideas inside it** when confirming; in Notes it is already ticked for folders.
- **Show on mind map** on a note and **Open in Notes** on an idea go straight from one view to the other.

### Changed

- **Every idea is now a note, and Notes mirrors the mind map.** An idea's name and description are its note's title and text, and an idea with ideas under it is a folder. Writing, adding, moving, renaming or deleting in one view changes the others. Notes are now part of version history, undo, and project import and export, and an idea can hold up to 2,000,000 characters.
- Existing notes and folders move into their project's mind map on the first start after the update, under a new **Notes** branch if the project already has ideas. Text not saved before the update is recovered. Back up first: older releases cannot open the updated database.
- Find shows each note once, lists the open project's matches first, and shows the text around a match.

## 1.1.20 - 2026-12-15

### Fixed

- Notes keep unresolved drafts across tabs and reloads, including notes deleted elsewhere. Sign-out waits for saves and warns about unresolved drafts.
- Refreshing a project or retrying an idea save now protects newer edits. Ideas added on another device can be edited immediately, and retrying a completed deletion clears the save notice.
- Version history asks you to refresh before restoring if someone kept typing in the same version.
- Notes AI follows the original selection while you type, rejects incomplete sets of edits and keeps long requests within size limits. On phones the keyboard stays in the open assistant.
- Radial layout leaves room for tall, resized cards around the central idea.
- Retried uploads verify the original file contents, including uploads from older releases.
- Notes open even when their IDs match the `search` or `lena-summary` endpoints.
- Backup rotation preserves manual snapshots and unrelated folders. The backup command rejects missing or unrecognized databases, and release publication stops when the registry cannot verify a version tag.

## 1.1.19 - 2026-12-15

### Changed

- Removed the Focus on branch and Capture an idea widgets from the Mind map and Outline views to keep the workspace clean and uncluttered.

## 1.1.18 - 2026-12-13

### Added

- Chat with Lena beside your project to find answers across notes and ideas, add ideas, and review each proposed change. Copy messages, revise prompts, or regenerate replies from the chat.

## 1.1.17 - 2026-12-10

### Added

- **AI in Notes.** Write `@ai` and an instruction, on its own line (`@ai rewrite the following paragraph as a haiku`) or after text on a line (`…what words I kept, @ai make this line all caps`), and press Enter at the end of the line (or its **Run** button): AI edits the note in place, putting its answer where the instruction was or rewriting the text it names. `@ai` inside code is left alone. Each edit is a single undoable step, briefly highlighted. You can keep writing while it works, cancel a running instruction, and a failed one stays on its line with **Retry**; Shift+Enter starts a new line instead of running. The ✦ button in the note toolbar opens an AI chat beside the note to ask about it or say what to change; it uses your selected text, applies edits directly with an **Undo** on each reply, keeps each note's conversation while Notes is open, and lets you pick the Simple, Medium or Advanced model from AI models. Closed, the chat is just that button; on narrow windows it floats over the note, and on phones it fills the screen.

## 1.1.16 - 2026-12-10

### Added

- Open notes show when they were last edited below the title, and the timestamp updates after autosave.

## 1.1.15 - 2026-12-09

### Changed

- Mobile navigation and touch ergonomics are refined across portrait and landscape phones: the Mind map toolbar gives all eight primary controls equal width (moving hover-only auto-hide and the duplicate Commands trigger out of the phone bar while keeping Commands & shortcuts in Settings), **Notes** adds a **Browse notes** button when no note is open and closes the notes drawer with `Escape`, **Outline** keeps Quick Capture beside its heading on landscape phones so the hierarchy has room, **Theme picker** places category filters on a single swipeable row to show more themes at once, **Account settings** opens as a full-screen touch sheet, and **Find** hides desktop keyboard-only hints on touch screens.

### Fixed

- Wide Markdown tables in Notes Live preview no longer stretch sibling blocks (such as properties or callouts) past narrow phone screens, and the Notes toolbar keeps its controls within 320px viewports with full touch-height buttons.
- Connection actions and branch reconnection prompts on the Mind map stay clear of Quick Capture and the branch focus bar, and creating a new project from the Project switcher scrolls to the top and wraps cleanly on narrow phones.
- Inputs, selects, and action buttons across sign-in, Account settings, Display & UI settings, Theme picker, Outline move, Branch visibility, Map layout, Version history, Presentation tour, and Commands & shortcuts keep 44px+ touch targets, 16px+ form fields (preventing unwanted iOS zoom), and safe-area padding across both portrait and landscape phones.

## 1.1.14 - 2026-12-08

### Added

- **Display & UI** settings in the Settings menu let you customize Turbo's look and feel with live previews and quick presets (**Default**, **Compact**, **Comfortable**, **Editorial**, and **High Readability**): choose interface and notes fonts (Inter, System UI, Serif, or JetBrains Mono), scale interface and notes text sizes, adjust line height and letter spacing, tune interface spacing/density, corner roundness, notes column width, and outline indentation, customize the canvas grid style, grid spacing, and connection thickness, switch accent colors, and toggle higher border contrast or reduced motion. Preferences apply immediately across Mind map, Outline, Notes, and Details, sync across tabs, and persist in your browser.

## 1.1.13 - 2026-12-08

### Added

- Notes written in Obsidian read as they do there, in Live preview and Reading, and so do idea notes. Callouts such as `> [!warning] Be careful` or `> [!info]` show as coloured boxes with their type's icon and title, for all of Obsidian's types and aliases and GitHub's `> [!NOTE]` alerts. A `+` or `-` after the type makes a callout fold, starting open or closed, and callouts can nest and hold lists, tasks and tables. Live preview keeps a callout rendered until the cursor enters it.
- Front matter at the top of a note (between `---` lines) shows as the note's properties, with its tags as tags, instead of as a rule and a heading.
- `[[Note]]`, `[[Note#Heading]]` and `[[Note|shown text]]` links open the project's note with that title, at the heading if they name one. A link to a note that does not exist yet looks fainter and creates the note. `![[…]]` embeds show what they embed by name.
- `==Highlights==` are highlighted, and `#tags` show as tags that search the notes when clicked. `%% Comments %%` and `^block-ids` are hidden in Reading and muted while editing.

### Fixed

- Quotes in Reading and idea notes render the Markdown inside them, such as lists, tasks, tables, code and nested quotes, and include lines continued without `>`. Tasks inside quotes and callouts can be checked there.
- Reading and idea notes show `_italic_` and `__bold__`, and Markdown inside bold or italic text, as Live preview does. A `\|` in a table cell shows as `|` instead of splitting the cell.

## 1.1.12 - 2026-12-07

### Changed

- Ids that API clients choose for new projects, ideas and connections may contain only letters, digits, `_` and `-`, at most 128 characters, as note ids already could. Other values are refused with HTTP 400 instead of being stored. The app's own ids always had this form.

### Fixed

- An unexpected error now shows a message with a **Reload** button instead of a blank page.
- Turbo no longer shows a blank page in browsers that block the site's storage. You can sign in and work as usual; your session and view settings last until the page is reloaded.
- Opening a project from the project switcher, or deleting the open project, returns keyboard focus to the project name in the top bar, where the switcher opens. Loading the project no longer moves focus to the map a moment later.

## 1.1.10 - 2026-12-07

### Changed

- In notes, the Live preview / Source / Reading switch sits on the right of the note's bar, after the save status and before the note's actions, in a plain style. It no longer looks like a second row of views under **Mind map**, **Outline** and **Notes** in the top bar.

## 1.1.9 - 2026-12-07

### Changed

- The top bar stays exactly the same in the mind map, outline and notes: the project on the left, **Mind map**, **Outline** and **Notes** in the middle of the window, and **Find** and **Settings** on the right (the Turbo logo is no longer a second way into Find). Switching views no longer resizes, moves or swaps anything in it, and on phones all three views, Find and Settings share one row in every view. Each view keeps its own tools in its own area: the capture field floats at the top of the mind map and sits in the outline's header, and a note's location, Live preview / Source / Reading switch, save status and actions sit in a bar above the note.
- **Find** (`Ctrl+K` / `⌘K`) works the same everywhere and also finds the open project's notes, opening the one you choose; in notes it lists notes before ideas. The notes list keeps its own search box. `B` opens the project switcher in notes too, outside the editor.

## 1.1.8 - 2026-12-07

### Changed

- Projects live in one place: the project name in the top bar opens a project switcher, and the projects sidebar is gone, so the map, outline and notes use the full window width. Type to find a project and press Enter to open it, or to create one when nothing matches; **New project** and **Import project** sit under the list. Beside it, **This project** gathers rename, version history, presentation tour, export and delete, and **Jump to** reaches the last edited idea and starred ideas, with a toggle to highlight the stars on the map. `B` now opens the switcher. On phones it opens as a sheet with the open project's actions as large tiles above the project list, and an empty workspace offers **New project** and **Import a project** buttons.

## 1.1.7 - 2026-12-07

### Changed

- The Notes view switch (Live preview, Source, Reading) sits in the middle of the top bar instead of beside the save status. To leave it room, **Mind map**, **Outline** and **Notes** show as icons while notes are open, with their names on hover. On phones the notes list button moves down beside the view switch, so the project name has room on the first row.

### Fixed

- Tables in a note look the same in Live preview and Reading: full width, lined up with the text, with a shaded header and striped rows in both modes. Bold text in a table cell stays ordinary bold.

## 1.1.6 - 2026-12-07

### Changed

- Notes now belong to a project. Choose **Notes** beside **Mind map** and **Outline** to write the current project's notes, with the projects sidebar still at hand; switching projects switches notes too. The sidebar shows how many notes each project has, and deleting a project deletes its notes after the confirmation says so. Each account's existing notes and folders moved, unchanged, into a new project called **Notes**. The separate Maps / Notes switch is gone.

## 1.1.5 - 2026-12-07

### Changed

- Notes puts the open note's location, view switch, save status and actions in the top bar, in one compact row, instead of a second header bar under a mostly empty top bar.
- A long note scrolls as a whole page: the scrollbar runs along the window's right edge instead of beside the text, and the title scrolls away with the text. The text column keeps its width.

### Fixed

- Choosing a heading in the outline of the note that is already open now shows that line's Markdown for editing, as live preview does for the line you're on, instead of leaving it rendered.

## 1.1.4 - 2026-12-07

### Added

- Notes in the sidebar expand into an outline of their headings, nested by level, with subheadings you can fold. Choosing a heading opens the note at that heading, in any mode, and the open note's outline updates as you type.

## 1.1.3 - 2026-12-06

### Added

- Markdown notes: a second workspace beside mind maps, opened with the **Maps / Notes** switch in the toolbar (on phones, from **Settings** while a map is open). Write notes in Markdown and organize them in nested folders. Drag notes and folders to reorganize them, or use **Move to…**. Search finds notes by their title or text.
- Notes open in **Live preview**: every line is shown rendered (headings, bold and italic, links, lists, checkable tasks, quotes, code blocks, tables and images) except the line you are editing, which shows its Markdown. **Source** shows the plain Markdown, and **Reading** shows the rendered note without editing. `Ctrl+E` / `⌘E` switches between reading and editing, and Turbo remembers your mode and last note.
- Notes save automatically as you type. Unsaved text is kept in the browser if you go offline or close the tab and is saved when you return. If the same note changed on another device or tab, Turbo keeps your text and asks which version to keep.

### Fixed

- Colored ideas with notes no longer let a label that just fills the card spill over its bottom edge, and selecting a colored idea with a bold outline no longer rewraps its label.

## 1.1.2 - 2026-11-26

### Changed

- Dragging and resizing ideas stays smooth in large projects. A drag now previews only the moved ideas and their connections, and saves them once when you let go. Previously every frame updated the whole workspace. With 5,000 ideas, a single-idea drag measured over 200 ms per frame before this change. The map overview updates when the drag ends and no longer redraws every idea while you type. Connection routing for a dragged branch is several times faster.
- Restoring an old version in a long history is faster and blocks other requests for less time, and typing in notes writes the local draft backup less often without delaying saves.

## 1.1.1 - 2026-11-25

### Added

- Released images also carry their version: each default-branch image is tagged `v<version>` in the registry and labelled with it, so you can pin or roll back to a specific version.

### Changed

- The changelog now groups entries by version, so the version in About Turbo tells you exactly which entries your build includes.
- Desktop bundles built from unmerged changes are named and report themselves as prereleases (for example `1.1.1-pre.gabc1234`) instead of claiming the version their merge will release.

### Fixed

- A new image that keeps failing after upgrading the database no longer replaces the pre-upgrade snapshot with copies of the upgraded data on each restart, so the restore point needed to go back to the previous image is kept.
- When an older image cannot start because a newer one already upgraded the database, the error and the automatic-update guide now explain that the pre-upgrade snapshot must be restored, and where it is.

## 1.1.0 - 2026-11-16

### Changed

- Turbo is now version 1.1.0. Each merged change increments the patch version, while major and minor releases are chosen deliberately, so About Turbo reflects the build you are running.

## 2026-11-14

### Fixed

- A new idea keeps attachments, formatting, task details, size and position when its first label is saved, and discarding an unsaved new idea no longer reports a missing idea.
- Upload retries verify the file bytes, not only the name and length, so a changed retry cannot silently reuse the previous file.
- A repeated project deletion succeeds after a lost response instead of reporting that the already-deleted project was not found.
- Preview/Write mode follows the saved project value across devices; a stale local choice no longer permanently overrides it.
- Pressing `Z` on the canvas no longer opens or maximizes the idea details, and keyboard commands wait while a connection is being dragged.
- Image details load the full image directly instead of requesting and discarding a thumbnail first. Opening Turbo over plain HTTP on a LAN no longer breaks editing because browser UUID generation is restricted to HTTPS.
- When the bounded login-rate-limit store is full, new attempts are refused instead of evicting live counters and resetting a client's limit.

## 2026-11-13

### Added

- Turbo reopens the last project you viewed after a reload and restores its pan and zoom position. Each project keeps its own viewport, per account.

### Changed

- Edge reconnection grips now stay hidden until you hover an edge or select its idea, keeping routes uncluttered. Touch screens keep the grip visible for dragging.
- Turbo has a new app logo: a neon pixel-dissolve lightning bolt now appears in the favicon, home-screen and maskable launcher icons, the sign-in screen, and the workspace toolbar.
- Dragging an idea in a large project is smoother: only the connections the idea touches are redrawn (about 3.5× faster per frame at 5,000 ideas), and unchanged connections and card measurements are reused.
- Find searches a large workspace faster and stalls other users less, with the same matching rules.
- Deleting an idea or connection and reordering siblings no longer download every connection of the project in the reply.
- Text edited in one long session now shares a single history version for up to a minute even when typing continues past the five-second save interval, instead of making a version per save.
- Upgrades that change the image no longer copy uploaded files into the automatic snapshot; they are linked instead, so start-up stays fast and the snapshot takes no extra space. Abandoned partial snapshots are cleaned up.
- Pending structural edits made while typing are written to the browser's recovery journal in batches, which keeps typing responsive in very large projects.

### Fixed

- History compaction no longer freezes or fails other people's saves. It now removes old versions in short batches (the first pass after upgrading a project with many keystroke-sized versions used to hold the database for seconds or abort).
- Adding a field to ideas in a later release can no longer leave an existing database without history, revision tracking or conflict detection for that field; the database is checked and repaired at every start.

## 2026-11-12

### Added

- Export any open project from the **Export project** button beside **Import project** in the Projects sidebar, with the existing Project actions entry still available. Finding and downloading a project's OPML backup no longer depends on opening the project-title menu.
- Export a project as a single Markdown notes file from the same dialog. Every idea becomes a heading in hierarchy order with its notes, task details, attachment names and cross-links; OPML remains available for complete project transfers.

### Fixed

- The Import and Export buttons in the Projects sidebar now use inward and outward arrows that match their actions.
- Queue and deduplicate concurrent image thumbnail generation, reuse newly verified upload previews directly in the workspace, and evict deleted image derivatives from the preview cache.
- Clear rejected local undo and redo entries when choosing **Take theirs** on a conflicting idea edit or discarding a deleted idea's draft so Undo cannot overwrite the adopted server state.
- Check total embedded attachment storage quotas before writing staged OPML import files to disk, and count only published projects toward account storage usage.
- Save the selected note view mode (`Preview` after AI generation and `Write` after voice note insertion) to the server so cross-device sessions open in the expected mode.

## 2026-11-10

### Added

- Hide the map overview directly from its header; your preference is saved, and the canvas toolbar can show it again.
- Pending idea edits and structural changes recover from browser storage after interrupted sessions, with explicit choices when another tab has changed the same idea.
- Account settings support password changes, revoking other sessions, and account deletion. Administrators can bootstrap an account and configure registration, storage quotas, and request limits through the environment.
- Online backups include the database, uploads, and encryption key; upgrades snapshot existing data before applying numbered migrations.

### Changed

- Moved AI generation beside Voice in the Notes toolbar, keeping the current description visible while you write an editing prompt.
- Projects load their graphs on demand, Find searches across saved projects, and successful saves update the workspace directly, reducing traffic while keeping pending local edits visible.
- Large outlines render only the rows near the viewport while preserving keyboard navigation and active editors; mobile layouts share one breakpoint and dialogs reserve their keyboard shortcuts consistently.
- Text saves wait for a short typing pause and consecutive edits share history entries. Automatic history retention keeps recent detail and older hourly/daily checkpoints, with a configurable 90-day default horizon.
- Import parsing and export generation run in workers, with bounded transfer concurrency so large transfers leave the interface and other requests responsive.
- Release pipelines smoke-test the exact container image before promoting it to `latest`; installations continue to receive immutable build metadata.

### Fixed

- Align the workspace view buttons with the quick capture input so the destination label no longer offsets the controls.
- Large-project deletion and ordinary edits use indexed lookups and incremental history fingerprints, avoiding server-wide pauses that grew with the full project.
- Typing notes reuses unchanged edge routes, while dragging uses spatial obstacle lookup; pan and zoom update the canvas without rendering the whole workspace shell.
- Cached, compressed frontend assets reduce repeat loading, and an update prompt helps older tabs finish saving before reloading a new server version.
- API failures return readable JSON errors with request identifiers, and server diagnostics record failures and slow requests.

## 2026-11-09

### Added

- Switch between Mind map and Outline with `Ctrl/⌘+\` and open Settings with `Ctrl/⌘+,`. Matching key badges in the toolbar and shortcut guide make both commands easy to discover.
- Arrange only the selected branch, keeping its starting point and other branches in place, with undo support.
- Generate a node's Markdown notes with the configured simple AI model using a magic-wand prompt in its detail tools. The prompt starts with the selected node name, while ancestors and ordered siblings provide context for direct answers, explanations, methods, and examples.

### Changed

- Press P on a selected idea to choose its branch parent with arrow keys and Enter, without tabbing through every edge. Edge handles follow routed paths without extra layout measurements.
- OPML exports enforce the same 10 MiB limit as imports and explain when a larger project needs a full backup.

- Project commands now live beside the project title, Import sits beside project creation, and Settings groups preferences, AI, help, administration, and account controls. Quick capture keeps its destination visible while you type.
- Outline uses compact Add, Move, and More menus, preserves branch colors, and wraps long rename fields while retaining keyboard shortcuts.
- Details uses labeled Notes, Style, Files, and Links sections with wrapping titles and a full-width editing area. Switching sections preserves note drafts, selections, and scroll positions.
- AI setup shows model readiness and one configuration at a time. Request history and presentation tours use separate list and detail screens on phones, preserving your place when you return.
- Finder shows compact results with readable note excerpts and project deletion in an action menu. Theme filtering keeps controls in place; import, history, help, and About use clearer controls and secondary details.

### Fixed

- Clicking an edge opens its actions without changing the selected idea or details. Touch drags on edge lines pan the map; dragging a circular grip reparents. Keyboard connection previews keep following the selected target after mouse movement.
- Returning to a tab refreshes only the open project and no longer interrupts the initial workspace load. Reloading from the server clears that project's stale undo and redo history.
- Project lists and map cards keep consistent creation order after edits, including starred ideas.
- The canvas toolbar stays clear of an open projects rail and details drawer, and installations at different URL prefixes have distinct app identities.
- Failed server startup does not record a deployment live date. Historical colors are normalized during version restores and undo saves, and creation times require a consistent UTC format for correct ordering.

- Mind map, Outline, Find, and Settings now share consistent button heights, padding, and icon sizes in the top bar, with equal square controls on phones.
- AI settings keeps Save and unsaved status visible and asks before discarding edits. Voice notes explain missing setup or microphone access and provide a direct path to transcription settings.
- Short, wide touch screens consistently use full-screen Details, including landscape widths above 960 pixels. Long titles remain readable as fonts and screen sizes change.
- Active Cross-link labels stay readable, and color selection and keyboard focus use distinct indicators without shifting controls.

## 2026-11-08

### Added

- Reparent branches directly in the mind map by dragging their parent edges or using keyboard-accessible edge handles. A live preview follows the pointer and highlights valid targets, preserving descendants and cross-links with undo and redo support.
- About Turbo shows the app version, commit SHA, image build date, deployment live date, and recent deployments.
- Deployment dates persist across restarts. Upgrades and rollbacks record a new deployment when the server starts serving.
- Local Docker and Podman desktop bundles include the app and deployment instructions.

### Fixed

- Node cards and the minimap refresh text measurements when fonts finish loading, keeping long labels and their controls inside their cards.
- Map cards keep their creation order after refresh, preventing clicks from landing on a different card.
- OPML imports enforce a 10 MiB size limit.

## 2026-11-07

### Fixed

- Concurrent sign-in configuration requests share the demo-account check.
- Fonts ship with the app instead of requiring Google Fonts.
- Session expiry extends with use, and password hashing runs off the server event loop.
- Node colors, creation times, and supplied root IDs are validated.
- Structural saves adopt changes made in other tabs instead of getting stuck.
