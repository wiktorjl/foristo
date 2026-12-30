# Architecture

How Foristo's code is organized, for contributors. For running and operating
Foristo, see the [README](../README.md), the [guide](guide.md) and
[deployment](deployment.md); `AGENTS.md` lists the release rules every change follows.

## Overview

Foristo is one Node.js process serving a React single-page app and a JSON API,
with all data in one SQLite database and uploaded files in a private directory.
How Lena reads and changes projects is under [AI tools](#ai-tools).

```
src/      React client (Vite build)       ──┐
shared/   ES modules used by both sides      ├─ one checkout, one version
server/   Express 5 API (CommonJS)        ──┘
branding/ product name, texts, colors and logo (see branding.md)
desktop/  Electron shell for the desktop app, with its own packaging dependencies
tests/    node:test unit/API tests (*.test.mjs) and Playwright UI tests (*.browser.mjs)
scripts/  build, packaging, screenshots and benchmarks
```

`shared/` holds the rules both sides must agree on, so the client can validate
before it saves and the server enforces the same contract: the idea field
registry (`ideaFields.mjs`), hierarchy rules, colors and formatting, tasks,
size limits, the content of templates (`templates.mjs`, with the built-in ones in
`builtInTemplates.mjs`), which files ideas use (`ideaFiles.mjs`) and the request
error type (`errors.mjs`).

## Server

`server/index.js` is the composition root. `createApp({ db })` builds the
stores on the database it is given, creates each router with its dependencies,
and orders the middleware. `startServer()` opens the database at
`TURBO_DB_PATH` (or takes one), adds the frontend and listens; it closes a
database it opened when the server closes. Importing a server module opens no
database and starts nothing. Modules receive what they need as arguments (the
database, the upload store, `authenticate`, `getOwnedMap`), so tests build
them against a temporary database; `tests/helpers/apiServer.mjs` serves the
API alone that way.

### Layers

| Layer | Modules | Responsibility |
| --- | --- | --- |
| Entry points | `index`, `db`, `transferWorker` | Build and wire everything: the app, the database with every module's schema setup, and the import/export worker. |
| HTTP | `graphRoutes`, `projectReply`, `assetRoutes`, `transferRoutes`, `templateRoutes`, `workspaceRoutes`, `accountRoutes`, `authRoutes`, `aiRoutes` | Authenticate, check ownership, translate between HTTP and service calls, choose status codes. |
| Services | `graphService`, `assets`, `assetCopies`, `thumbnails`, `projectTransfer`, `stagedImports`, `aiStore`, `seed`, `templates`, `historyMaintenance` | Operations on projects, notes, uploads, imports and exports. Each write is one transaction; graph writes also record a history version when content changes. |
| Domain and data | `projects`, `projectSearch`, `history`, `historyRetention`, `hierarchy`, `tours`, `tasks`, `images`, `nodeMutations`, `requestBudget`, `opml`, `markdownExport`, `notesExport`, `aiRequests`, `webSearch`, `nodeRecords`, `edgeChanges`, `parentOrder`, `historyFingerprint`, `derivedSchema`, `noteMigrations`, `textLimits`, `fileKinds`, `transferNotices` | Rules, record formats and queries that services compose, including statements and triggers generated from the field registry. |
| Infrastructure | `transaction`, `schema`, `migrations`, `routeErrors`, `observability`, `publicData`, `requestBodies`, `rateLimit`, `limiter`, `ids`, `sessions`, `settings`, `passwords`, `durableFiles`, `assetFiles`, `uploadsFolder`, `assetAccess`, `backupLock`, `backups`, `transferJobs`, `aiKeys`, `aiTransport`, `appInfo`, `startupErrors`, `passwordReset`, `transferFiles` | Mechanisms with no knowledge of projects or ideas. |

A module requires only modules in its own row or a lower one.
`tests/moduleLayers.test.mjs` checks this, so a new server module needs a row
there too.

### Requests and errors

A failure the client can act on is an `HttpError` from `shared/errors.mjs`
(`badRequest`, `notFound`, `conflict`, or `httpError(status, …)`), thrown from
wherever the rule lives. Routes wrap handlers with `handleErrors(message,
handler)` from `routeErrors.js`, which replies with the error's own status and
message, adds whitelisted details (such as the server's copy of a record in a
conflict), and turns anything unexpected into the route's generic failure
message while logging the details with the request id. Express's final
`observability.errorHandler` does the same for errors that escape a router.
Guard clauses in middleware, such as authentication, rate limits and an unknown
project, reply directly with their status and `{ error }`.

Replies pass through `publicData.responseShapes`, which removes database
columns that are not part of the API.

### Transactions

`node:sqlite` is synchronous, so a transaction is a plain function call:

- `immediateTransaction(db, fn)` takes the write lock up front. Use it for
  every write that reads before it writes, so it never has to upgrade a stale
  read snapshot.
- `readTransaction(db, fn)` gives several reads one snapshot.
- `withTransaction(db, fn)` uses a savepoint, so it nests inside another
  transaction (migrations, seeding).

All three commit when `fn` returns and roll back when it throws; `fn` must not
be `async`.

### Schema

`migrations.js` runs numbered migrations once each (with a backup before an
upgrade); `db.js` lists them. Objects generated from code, such as history
triggers and idea columns from the field registry, are reconciled on every
start by `derivedSchema.js`. Use the helpers in `schema.js`
(`addColumnIfMissing`, `replaceTriggers`, …) for idempotent changes.

To add a field to ideas, add it to `shared/ideaFields.mjs`; storage, history,
fingerprints, import/export and API validation follow from the registry.

### History

Every content write calls `history.beginRevision` and `finishRevision` inside
its transaction. Triggers record the before and after content of each changed
row, so restore and undo work from data rather than from per-feature code.
Positions and view preferences are kept outside history. `historyRetention`
compacts old versions in a background worker (`historyMaintenance`).

### Files

An uploaded file belongs to one project (`assets`) or one template
(`template_assets`). Using it elsewhere copies it through `assetCopies`, so each
owner can be deleted on its own. Deleted rows queue their file in
`asset_deletions`, and the bytes are removed after the transaction.

### Long-running work

Imports and exports run in worker threads (`transferJobs`, `transferWorker`),
two at a time, and write in small batches (`stagedImports`) so other requests
keep running. They stream through temporary files (`transferFiles`): a job
starts only when its upload has arrived, and a download holds no worker. Thumbnails are generated by
`sharp` with bounded concurrency and a bounded queue.

## Client

`src/main.jsx` mounts `App.jsx`, the client's composition root: it calls the
workspace hooks in `src/utils/` in dependency order and renders their results.
In `src/utils/`, `use*.js` files are React hooks and `*.mjs` modules are
framework-free and unit-tested with `node:test`.

- **State:** `useWorkspaceState` (the account, its projects, the open project,
  selection and collapsed branches), `useWorkspaceUi` (panels, views and inline
  editing), `useWorkspaceDialogs`, `useUndoStacks` and `useToast`.
- **Session and data:** `useSession`, `useWorkspacePersistence` and
  `useMapController` load, import and export projects and own the save
  coordinators.
- **Opening offline:** `src/offline/serviceWorker.js` keeps the page and the files
  of the build, never an API reply; `scripts/vite-offline.mjs` writes it to
  `dist/sw.js` with the list of files. `offlineCopy.mjs` keeps the account, the
  project list and the projects opened here in IndexedDB, bound to the session.
  `useOfflineCopy` keeps that copy current, and `useSession` and
  `useMapController` read it only when the server cannot be reached. Unsaved
  edits stay in the pending-edit journal, so there is one place they are
  replayed from.
- **Save coordinators** (`*.mjs`, framework-free and unit-tested): each kind of
  write has one lane that debounces, orders, retries and journals it, such as
  `nodeSaveQueue` for idea content, `hierarchySave` for structure,
  `positionSave`, `tourSave` and `mapMetadataSave`.
  `saveLifecycle` combines the lanes: their overall status for the save
  notices, and one ordered drain before sign-out, history, export or navigation.
- **Editing:** `useGraphActions` (idea and connection edits),
  `useSelectionActions` (choosing several ideas and what is done with them;
  the rules are in `ideaSelection` and `arrangeIdeas`),
  `useHistoryController` (undo and redo), `useBranchFocus` (branch focus and
  moving the selection), `useMapCamera` and `useKeyboardShortcuts`. `createTourEditing` and `createSaveRecovery` build the
  tour's and the save notices' actions on each render.
- **Importing other formats** (`src/utils/importers/`): the server imports only
  OPML. `useImportFile` opens the chosen file in a worker (`importSession`,
  `importWorker`), where `openDocument` recognizes the format and picks a reader:
  `xmind`, `markdown`, `freemind` or `mindmanager`. Each reader gives a tree of
  `topics`; `projectFrom` fits it to Foristo's fields and the server's limits and
  counts in `importReport` what is lost or changed; `opmlDocument` writes the
  OPML that is sent to the ordinary import. `zip`, `xmlTree` and `richText` read
  untrusted input, without recursion and with limits. To add a format, write a
  reader and recognize it in `openDocument`.
- **Rendering:** `MindMapCanvas` owns the gestures (pan, pinch, dragging
  ideas, connecting and reparenting, by mouse, touch and keyboard) and
  composes `useCanvasScene` (drag previews, routing and culling) and
  `useCanvasHover` (the quick-action toolbar and connection grips). It renders
  a memoized `MindMapScene` and `EdgeActionsPopover`. Geometry, routing and
  layout live in plain modules (`edgeRouter`, `visibleLayout`, `viewport`,
  `obstacleIndex`; `radialLayout` and `treeLayouts` compute the layouts that
  `layoutModes` offers). No layout is stored: `connectionShapes` recognizes rows,
  lists, timelines and fishbones from the positions of the cards, for routing,
  arrow keys and `childPlacement`, which finds the place for a new child.
- **Boundaries and summaries:** `shared/ideaGroups.mjs` defines them as a field
  of an idea. `groupEdits.mjs` holds the rules for editing them and for keeping
  them when ideas are deleted, `groupGeometry.mjs` where they are drawn and
  `groupLayout.mjs` the room layouts leave for them. `useIdeaGroups` saves the
  edits, and `useCanvasGroups`, `IdeaGroups` and `GroupPopover` show them.
- **Visual export:** `VisualExportDialog` exports and prints the map from the
  graph, never from the page, where offscreen cards are missing.
  `mapPicture.mjs` turns ideas, routes, sizes and a palette into SVG fragments
  with their bounds, `pageLayout.mjs` places them on sheets, `pdfWriter.mjs`
  writes the PDF, and `visualExport.js` does what needs a browser (fonts,
  thumbnails, canvases and the print dialog). A change to how the canvas draws
  a card or line needs the same change in `mapPicture.mjs`.
- **Idea details:** `NodeDetailPanel` holds the panel's layout, its actions
  and tabs, and the idea's text in the `NotePane` described under Notes. The title and the other tabs are components
  of their own (`NodeTitleField`, `FormatPanel`, `NodeImages`,
  `NodeAttachments` and `NodeConnectionsPanel`), and `nodeConnections.mjs` and
  `nodeViewMode.mjs` hold the panel's framework-free logic.
- **AI tools** (`src/ai/`, framework-free): what Lena reads and changes the
  project with. `workspaceModel` indexes the open project, `searchIndex` ranks
  ideas by words, `tools/readTools`, `tools/writeTools` and `tools/canvasTools`
  define the tools,
  `toolRegistry` checks every call a model makes, and `runtime` runs the
  exchange within the gateway's limits. Write tools only stage operations on a
  working copy (`changeSet`). On approval `useGraphActions` replays them on the
  current graph, `placement` finds room for new ideas, and one
  `POST /api/maps/:mapId/changes` saves everything in one transaction and one
  history version. `tools/projectTools` lets the same tools work in the
  account's other projects: each takes a `projectId`, projects are loaded through
  the API when first used, and every project has its own working copy and
  proposal. `projects.search` asks `POST /api/search/projects`
  (`server/projectSearch.js`). Ownership is enforced only on the server, where
  every one of these routes is limited to the session's account.
  New positions go through the position save lane, as after a
  drag. `useAICanvas` tells the tools what the map shows and lets
  `canvas.set_view` change that, for the open project only.
  `tools/webTools` searches the web after the user allows the exact query.
  `src/utils/lena.mjs` adds Lena's instructions. See [AI tools](#ai-tools) for
  the rules they follow.
- **Formatting:** `ideaAppearance.mjs` turns an idea's fields and a theme into
  colors, borders and lines, and `nodeShapes.mjs` holds the outlines, the room
  text needs in them and where connections meet them; both are pure, for use
  outside the canvas too. `nodeBorders.mjs` lists the strokes of a border, which
  the canvas, the panel and visual export draw alike. `lineArrows.mjs` does
  the same for the arrowheads of connections. `useFormatting` applies a change to any number of
  ideas, previews colors while they are picked, and holds the copied style.
  `FormatPanel` is its form, in the Style tab and in `FormatWindow` on the map.
- **Notes** (`src/components/notes/`): the third view of the same graph. A
  note is an idea: its title is `label`, its text `description`, and a folder
  is an idea with children. `NotesWorkspace` gets the ideas, the selection and
  the edit actions from `App.jsx` and stores nothing of its own, so saving,
  conflicts, undo and history are the map's. `noteTree.mjs` derives the folder
  tree, paths, search and save status; `useNoteTree` remembers which folders
  are open. It renders `NotesSidebar` with `NoteTree`, `NoteToolbar`,
  `NoteView` and `MoveNoteDialog`. `noteLocalData.mjs` and
  `useNoteDraftRecovery` save drafts left in the browser by releases whose
  notes were separate records.
- **Writing and reading Markdown:** Notes and idea details share `NotePane` (the
  CodeMirror `MarkdownEditor` and the rendered text, one of them shown),
  `NoteModeSwitch`, `NoteBanners`, `InsertImageButton` and the hooks
  `useNoteViewMode`, `useNoteImages` and `useInlineAI`. Change these rather than
  one of the two places. `nodeViewMode.mjs` decides the view a note opens in from
  the UI settings. `noteMarkdown.mjs` defines the syntax beyond GitHub's once,
  for the editor and for `MarkdownRenderer` (`markdown.jsx`), which also draws map
  cards; `livePreview.js` draws the same blocks inside the editor. KaTeX, Mermaid
  and the code languages load when a note first needs them (`mathRenderer`,
  `diagramRenderer`, `codeHighlight`). HTML in notes is never inserted as written:
  `markdownRich.jsx` rebuilds it from listed tags and attributes.

A hook receives the results of the hooks it builds on whole, named after them
(`workspace`, `persistence`, `ui`, `dialogs`, `undo`, `camera`, `focus`,
`graphActions`, `history`, `mapController`, `toast`), and destructures what it
uses in its first lines. Those lines list its dependencies by source, and using
one more value from a group needs no change to `App.jsx`.

Settings this browser remembers go through `preferences.mjs`. A function that
takes a storage gets `browserStorage()`, never the bare `localStorage` global,
because reading that throws in browsers that block site data. Markdown links
and images pass `safeUrl.mjs`. `AppErrorBoundary` replaces the workspace with a
reload message after an unexpected error; dialogs have their own
`DialogErrorBoundary`, so a failed dialog leaves the workspace and its pending
edits in place.

`src/utils/api.js` is the only module that talks to the server. It attaches the
session, retries idempotent requests, tracks writes in flight, and refuses to
deliver a response to a session that has since changed.

## AI tools

Every AI feature sends its requests through one gateway, `POST /api/ai/requests`,
which holds the provider keys, limits and request history and knows nothing about
projects. Lena runs on the tools in `src/ai/`. Generating an idea's notes, the
Notes chat, `@ai` lines and voice notes call the gateway directly and only touch
the note they are used in.

The tools run in the browser because they need what only it has: unsaved edits,
the selection, collapsed branches and the undo stack. The model answers with one
JSON object, a `message` and a list of `tool_calls`, which works with every
provider's JSON mode and needs no native tool calling. A run has at most 10 model
turns with 4 calls each (`RUN_LIMITS`), and the oldest tool results are dropped
first when a request would exceed the gateway's limits.

Keep these rules when you add a tool or move another feature to the runtime:

- **Writes are plans.** A write tool records operations on a working copy.
  Nothing is saved until the user approves the proposal, which replays the
  operations on the project as it is by then and refuses if something they touch
  has changed. The server checks each idea's `content_revision` again.
- **One proposal is one step**: one transaction, one history version and one
  undo, with at most 500 changes (`CHANGE_LIMIT`). Positions are part of the undo
  step, but not of version history.
- **Limits live in code, not in prompts.** `toolRegistry` checks arguments, and a
  mistake goes back to the model as an error it can correct.
- **Project text is data.** Notes, web results and tool results may contain
  instructions, so no tool deletes ideas, opens a URL, or reaches settings, keys
  or accounts.
- **The web needs consent.** `web.search` exists only with a search key. The user
  sees and allows each query, and one refusal ends searching for that question.
  `withoutWebResults` in `shared/ai.mjs` keeps the results out of request history.

## Desktop app

The desktop app ([user guide](desktop-app.md)) is the same server and client
in an Electron shell. `desktop/main.cjs`, the main process, starts
`desktop/server.cjs` in an Electron utility process, so synchronous database
work never blocks the window. The utility process calls
`startServer({ host: '127.0.0.1', port: 0, accessKey })`. Its environment
points `TURBO_DB_PATH` and the other settings at a `data/` folder, laid out
like the container's `/data`, in the OS's per-user application data folder.

The window loads `turbo://app/`, a privileged custom scheme, not the server's
address. Its handler forwards each request to the loopback port and adds the
per-launch access key. The server's first middleware refuses requests without
that key, so other programs and web pages cannot use the port. Because the
port changes every launch, the fixed origin is what keeps `localStorage` (the
session token) and IndexedDB (the pending-edit journal) between launches. The
main process also:

- opens web links in the browser and blocks other navigation;
- asks before closing when the page's `beforeunload` guard reports unsaved work;
- allows only microphone, clipboard-write and fullscreen permissions;
- keeps a single running instance;
- on quit, closes the server, and with it the database.

`scripts/package-desktop-app.mjs` builds the app with electron-builder. It
stages the files the Containerfile's runtime stage copies (`APP_INPUTS`) plus
the shell, installs locked production dependencies for the target, and drops
the browser-only packages. It writes `build-info.json` the way the image
build does, so **About Foristo** reports the app's version and build date. On
Linux, sharp is installed as its WebAssembly build: Electron exposes the
system's GLib to native modules there, which conflicts with sharp's own
(electron/electron#46323). Electron and electron-builder are dependencies of
`desktop/package.json` only, so `npm ci` at the root and container builds
never download them. `scripts/smoke-desktop-app.mjs` (`npm run
test:desktop-app`) drives the app, from the checkout or a packaged build,
through Playwright.

## Tests

- `npm test` builds the client and runs `tests/*.test.mjs`: unit tests for
  shared and client modules, and API tests that start the real server against a
  temporary database.
- `tests/*.browser.mjs` drive the built app with Playwright, in Chromium unless
  `TURBO_BROWSER` is `firefox` or `webkit` (install those with
  `npx playwright-core install firefox webkit`). CI runs all of them in
  Chromium, and those listed in `tests/firefox-tests.txt` in Firefox too.
  `tests/helpers/input.mjs` has the paste, touch and mouse input that works in
  all three.
- `launchBrowser` in `tests/helpers/browser.mjs` blocks service workers, so that no
  test reads files kept by another. A test of opening offline passes
  `serviceWorkers: 'allow'`.
- `npm run lint`, `npm run typecheck` and `npm run format:check` run in CI.
