# AI platform and tool architecture

How Foristo's AI features can become one platform with shared perception and
tools for acting on projects, ideas, notes and the app itself. This document
reviews the current integration first, then defines the target architecture,
tool catalog, execution rules and migration path.

Reviewed against Turbo 1.1.31 on 2026-12-25.

## 1. Review of the current AI integration

### Shared foundation

All AI calls go through one server-side model gateway:

- `shared/ai.mjs` defines four account-wide slots: `voice`, `simple`, `medium`
  and `advanced`. `server/aiStore.js` stores each account's provider, base URL
  and model, with API keys encrypted by `server/aiKeys.js`.
- `POST /api/ai/requests` (`server/aiRoutes.js`, `server/aiRequests.js`,
  `server/aiTransport.js`) authenticates, resolves the slot, calls an
  OpenAI-compatible `/chat/completions` or `/audio/transcriptions` endpoint,
  and writes the request and response to `ai_requests` (the latest 500,
  redacted). It supports text, JSON and `json_schema` response formats, with a
  fallback when a provider refuses JSON mode.
- Limits: 256 KiB JSON bodies, 65,536 characters of context, 131,072 characters
  of combined messages, 1 MiB provider responses, 30 requests per minute per
  account, 2 in flight per account and 8 server-wide, and a 120-second
  provider timeout by default.
- `src/utils/api.js` (`api.requestAI`) owns the client side: session checks,
  multipart encoding, the activity indicator and no automatic retry of paid
  calls.

The gateway is deliberately domain-free: it knows nothing about maps, nodes,
notes, tools or the UI. Every domain behaviour and every workflow loop lives in
client-side feature code.

### Features today

| Surface | Orchestration and context | What AI can change | Model |
| --- | --- | --- | --- |
| **Lena project chat** (`src/components/LenaPanel.jsx`, `src/utils/lena.mjs`, `public/SOULD.md`) | Client loop of up to 6 model turns using a hand-written JSON protocol (`search`, `read`, `reply`, `edits`). Sends a ranked overview (up to 17,000 characters), literal `searchNotes` results (20 max), up to 3 passage reads of 4,200 characters per turn and 30,000 characters of evidence. Keeps the last 10 messages at 1,400 characters each. | Creates one node (`createNode`) or replaces an exact passage in `label`/`description` after reading the target. Each proposal is approved separately. | Simple |
| **Node "Generate with AI"** (`src/components/NodeAIPrompt.jsx`, `src/utils/nodeAI.mjs`) | Current node, ancestors and ordered siblings (up to 60,000-character prompt); current note always whole, other notes truncated. | Returns Markdown that replaces the current node's `description`. Normal node save, undo and version flow. | Simple |
| **Notes AI chat** (`src/components/notes/NoteAIPanel.jsx`, `src/utils/noteAI.mjs`) | Current note (or a 60,000-character excerpt around the cursor/selection), selected text and up to 20 earlier turns, bounded by message and request limits. | JSON `reply` plus `find`/`replace` edits applied directly to the CodeMirror document, undoable per reply. Threads live per note while Notes is open. | Simple, Medium or Advanced |
| **Notes inline `@ai`** (`src/components/notes/aiCommands.js`, `src/utils/noteAI.mjs`) | One `@ai` line in the open note; sends the note or an excerpt around the line. | JSON `{ insert, edits, summary }` replaces the instruction line and edits the note as one undoable CodeMirror change. Queued one at a time per line. | Selected Notes level (default Simple) |
| **Voice notes** (`src/components/VoiceNoteDialog.jsx`) | Audio upload to the voice slot's transcription endpoint. | Reviewed transcript is inserted into node notes. | Voice |
| **Settings, tests, history and activity** (`AISettings.jsx`, `AIActivityIndicator.jsx`, `server/aiStore.js`) | Configuration, test requests that modify no map, request history and the shared in-flight indicator. | None on projects. | All slots |

### Strengths to keep

- **One account-wide gateway** with encrypted keys, redaction, rate limits,
  timeout handling and request history. Provider credentials never reach the
  model or the client code that builds prompts.
- **One domain model.** Every idea is a mind-map node and a Markdown note:
  `label` is its title, `description` is its note, hierarchy edges are its
  parent and ordered children, and folders in Notes are ideas with children.
  This is already the right shape for a tool platform.
- **Safe write primitives.** Exact find/replace edits, CodeMirror change
  mapping, content revisions and conflict detection, optimistic saves, grouped
  save lanes, undo/redo and version history already exist.
- **Good instincts in Lena.** Discovery through search/read, read-before-write
  checks, proposals separated from saved state, and honest "read only in part"
  notices.
- **Bounded context.** Existing features truncate explicitly and keep prompts
  inside gateway limits.

### Limits that motivate a platform

1. **Four separate AI implementations.** Lena, node generation, note chat and
   `@ai` each own prompts, JSON shapes, parsers, context builders and loops.
   Improvements to perception or editing do not transfer between them, and
   behaviour feels different in each surface.
2. **Very narrow action vocabulary.** Lena can only create a node or replace a
   passage. It cannot move or delete ideas, create cross-links, set stars,
   colours, icons or tasks, change tasks, run layout, create a tree of nodes,
   update several nodes, or drive the app's views. Notes AI cannot touch other
   notes. Node AI only sees the local neighbourhood and replaces the whole
   note.
3. **No bulk operations or transactions.** There is no way to create a pattern
   of nodes in one operation, no selector-based update, and no multi-node
   preview, atomic commit or grouped undo. Doing it one edit per model turn
   would hit the 6-turn Lena limit and produce many separate saves and versions.
4. **Ad hoc perception.** Search is literal substring matching (`searchNotes`),
   with no metadata, task, relationship, depth or attachment filters. Lena's
   ranking can omit nodes; notes AI cannot look up related notes; there is no
   shared search index or structured tree view. Long notes require excerpts.
5. **No tool contract.** Tool arguments are not validated against a shared
   schema, recoverable errors are thrown instead of returned to the model, and
   there is no surface-wide allowlist, staged overlay or risk policy.
6. **No app-level actions.** AI cannot select or reveal a node, switch views,
   run layout, or list/open projects.
7. **Thin run history.** Each provider turn is a separate history row; there
   is no run ID, surface or tool-level summary, and no streaming or native tool
   calling support in the gateway.

## 2. Target architecture: one AI platform

The platform has five parts. Every AI feature becomes a thin **surface** over
them instead of owning its own loop and prompts.

```
Surfaces
  Lena panel · Notes AI chat · @ai inline · Node AI · Command palette · future automations
             │  run(config): surface, scope, level, policy, text, thread
             ▼
┌──────────────────────────── AiRuntime ────────────────────────────┐
│  agent loop · turn/tool budgets · cancellation · run events       │
│                                                                   │
│  ContextBuilder ──► WorkspaceModel (read view)                    │
│                       graph index · note index · search index     │
│  ModelGatewayClient ──► POST /api/ai/requests ──► provider/history│
│  ToolRegistry / ToolExecutor                                      │
│     read tools    ──► WorkspaceModel (base or staged overlay)     │
│     write tools   ──► stage operations into a WorkingCopy        │
│     workflow tools──► bounded sub-runs (e.g. notes.transform)     │
│     app tools     ──► UI/navigation adapter                       │
└───────────────────────────────────────────────────────────────────┘
             │ staged ChangeSet + final reply
             ▼
  proposal (approve / reject)  or  auto-apply (narrow single-note tools)
             │
             ▼
  WorkspaceAdapter / ChangeSet commit
     ├─ server batch changes endpoint (one transaction, one revision)
     ├─ existing save lanes, undo/redo and version history
     └─ active note editor port (CodeMirror transactions)
```

### Responsibilities

| Component | Responsibility |
| --- | --- |
| **Surface** | A UI entry point and its policy: persona, allowed tools, allowed target scope, approval mode, model level, context preview, how results are displayed. Surfaces own only UI state, threads and user input. |
| **AiRuntime** | Runs the model/tool loop for one request: builds context, sends model turns, validates and executes tool calls, enforces budgets and allowlists, stages writes, returns a reply and proposal (or commits an auto change), and emits progress events. Framework-free. |
| **WorkspaceModel** | Derived read model over the open project's map, nodes and edges, plus app/surface state: graph indexes, note metadata and headings, search index, checklists/tasks, links and backlinks. Supports incremental refresh and a staged overlay view. |
| **ToolRegistry / ToolExecutor** | Canonical tool definitions, JSON schemas, scopes, risk levels, limits and validation. Executes reads or stages writes. The only path from AI to workspace data or app actions. |
| **WorkingCopy / ChangeSet** | A staged overlay of validated operations (create/update/delete/move/link/layout) with previews, preconditions and a single commit or discard. Never changes real state while the model is still experimenting. |
| **WorkspaceAdapter** | Connects tools and ChangeSets to existing app state: graph actions, save coordinators, undo stacks, version history, CodeMirror editor and UI controls. |
| **ModelGatewayClient** | The existing `api.requestAI` path, extended with run metadata (`runId`, `surface`). Keeps activity tracking, cancellation and session checks. |
| **Server model gateway** | Unchanged provider boundary: settings, keys, rate limits, redaction, request history. Later adds optional run metadata, native tool-call/streaming adapters and batch change application. |

### Why the runtime lives on the client; what stays on the server

Tools need the live workspace: optimistic graph edits, pending save lanes,
unsaved editor text, selection, collapsed branches, undo stacks and navigation.
The server has neither the open editor's uncommitted text nor the client's undo
history, so moving the loop server-side now would create stale views and
conflicts.

- **Client:** agent loop, context, indexing, tool execution, change staging,
  approval UI, active editor edits and undo.
- **Server:** provider credentials and calls, rate limits, audit history, and
  durable graph writes. Add an atomic batch changes endpoint (§5) so a large
  ChangeSet is one transaction and one version rather than hundreds of requests.
- **Shared:** tool catalog metadata, schemas, field/hierarchy rules and limits
  in `shared/` so the server can validate batch operations and a future
  server-side workflow runner can reuse the same contracts.

## 3. Workspace model and perception

### Vocabulary

- **Project** is a mind map: `id`, `title`, `description`, `root_node_id`.
- **Node** is an idea and therefore a note. Its **note** is its Markdown
  `description`; its **title** is `label`. Tool arguments use `label` and `note`
  (accepted as `description` internally), matching both the map and Notes views.
- **Relations** are hierarchy edges (parent, ordered children, siblings,
  descendants), cross-links with optional labels, Markdown wiki links and their
  backlinks.
- **Fields** include star, colour, emphasis, icon, task (`status`, `priority`,
  `due_date`, `assignee`), attachments and images, sizing and positions.
- **Surface state** is what the user is looking at: view, selection, open note,
  editor cursor/selection, collapsed branches, starred filter.

### WorkspaceModel

Built from the open project's `map`, `nodes` and `edges`, refreshed
incrementally when nodes or edges change:

1. **Graph index:** by-id lookup, parent/children sorted by existing
   `shared/hierarchy.mjs` rules, sibling positions, depth, subtree sets, leaf
   flags, forest roots, cross-links, wiki links/backlinks, branch counts and
   tasks. Uses existing pure helpers rather than duplicating hierarchy rules.
2. **Note index:** Markdown headings and outline (reuse `noteHeadings` and
   `noteOutline`), plain-text projection for search, character/word/line
   lengths, excerpt, `content_revision` and a content hash. Excerpts keep the
   current "first 300 characters + headings" summary idea but are derived from
   the same cached index.
3. **Search index:** normalized label and note text with a token/phrase index
   and relevance scoring (BM25-like), plus structured filters. Results carry
   node id, label, path, snippet, metadata and `total`/`nextCursor`. It is
   incremental: editing one note reindexes only that node. Start in-memory;
   move heavy indexing to a Web Worker or server-side SQLite FTS if large-map
   benchmarks require it. The same search module can later replace the Notes
   sidebar's literal `searchNotes` and command-palette matching, giving people
   and AI identical search behaviour.
4. **Working view:** a read-only overlay that applies a run's staged ChangeSet
   on top of the base model, so the model can read what it has planned, create
   a parent and then children under it, or verify a multi-step edit before
   approval. Previews diff the base model against this view.

### How AI "sees" a project

The initial model context is a compact `RunContext`, not a dump of the
project:

```js
{
  surface: 'lena',
  project: { id, title, description, rootId, nodeCount, edgeCount },
  outline: [ /* top-level branches: id, label, child count, starred */ ],
  view: 'mindmap',
  selection: { nodeIds: ['node_…'], activeNodeId: 'node_…' },
  noteSelection: { nodeId, length, preview }, // only when relevant and small
  policy: { approval: 'propose', maxNodes: 500 }
}
```

Everything else is discovered with read tools using **progressive
disclosure**:

1. **Orient:** `project.get_overview` and `map.get_tree` give structure and
   counts.
2. **Discover:** `nodes.search` finds candidates by text and filters with
   snippets and stable IDs.
3. **Inspect:** `nodes.get` returns metadata, relationships, links, tasks,
   attachments and note outline/length.
4. **Read for comprehension:** `notes.read` returns a note outline, a heading
   section, a character range or the full note when it fits, always reporting
   `offset`, `totalLength`, `truncated`, `nextOffset`, and a content hash.

The **context budget manager** enforces the gateway's limits (65,536
characters of context, 131,072 of messages, 256 KiB request body) with margin:
initial context is kept small (target ≤ 20,000 characters), a single tool
result defaults to ≤ 12,000 characters, and total model input per turn stays
under the message limit. Tool results are trimmed oldest-first with a summary
and explicit truncation metadata; the runtime never silently cuts a note or
pretends a partial read was complete. Pagination cursors and continuation
offsets are always provided.

**Read-before-write and freshness.** The runtime records which node contents
were read during the run, including their revision/hash. Editing existing note
content requires that node to have been read in the run (or supplied whole in
the surface context) and checks a precondition on the exact base text; edits
are planned against the same snapshot the model saw. If the note changed since
then, the write fails with `STALE` instead of overwriting the user's work.

**Search query shape** (used by `nodes.search` and write selectors):

```js
{
  query: 'onboarding',            // optional; empty = structured listing
  fields: ['label', 'note'],      // default both
  filters: {
    parentId, subtreeId, depthMax,
    hasChildren,                  // true/false: branch vs leaf
    starred, color,
    hasTask, taskStatus, taskPriority,
    hasNote, hasAttachments,
    updatedAfter, updatedBefore
  },
  order: 'relevance' | 'tree' | 'updated' | 'label',
  limit: 20,                      // max 50 per page
  cursor
}
```

Selectors in write tools are resolved once, at tool-call time, to an explicit
list of IDs. New nodes that later match are never silently included in an
approved change.

## 4. Tools

### Tool contract

Every tool is defined once in a registry (`src/ai/tools/`) with:

```js
{
  name: 'notes.edit',            // namespace.verb
  title: 'Edit note',
  description: 'Edit the Markdown note of one idea using exact find/replace changes.',
  category: 'read' | 'write' | 'workflow' | 'app',
  effects: 'read' | 'mutate' | 'ui',
  risk: 'low' | 'content' | 'destructive',
  inputSchema: { /* JSON Schema subset: type, properties, required, enum, items, limits */ },
  outputSchema: { /* shape documented for the model */ },
  targetScope: 'project' | 'node' | 'note' | 'app',
  limits: { maxItems, maxChars },
  // Reads execute directly; writes only stage operations into the ChangeSet.
  execute(args, ctx) { /* read or app */ },
  stage(args, ctx) { /* validates on working copy, returns ops/summary */ }
}
```

Rules:

- **Strict validation.** Unknown/missing arguments fail with a recoverable
  error before anything is staged. Domain limits and rules come from
  `shared/ideaFields.mjs`, `shared/hierarchy.mjs`, `shared/tasks.mjs` and
  `normalizeIdeaFields`, not duplicated in prompts. The server still validates
  every persisted write.
- **Recoverable tool errors.** Tool calls return:
  `{ ok: true, data, summary? }` or
  `{ ok: false, error: { code, message, details?, hint? } }`, with codes such
  as `INVALID_ARGUMENTS`, `NOT_FOUND`, `AMBIGUOUS`, `STALE`, `LIMIT`,
  `FORBIDDEN`, `CONFLICT`. The model sees the error and can correct its next
  call instead of aborting the whole request with a raw exception.
- **Runtime-enforced scope.** Allowed tools and allowed target IDs are set by
  the surface and checked in the executor, not requested via prompt. A note
  surface cannot edit another note even if the model asks.
- **Writes are plans.** Write tools never mutate state directly. They validate
  against the working copy and append operations to the current ChangeSet.
  `destructive` tools (deletes, subtree-wide operations) always require an
  explicit user confirmation, even on an auto-apply surface.
- **Bounded lists.** Read and search tools paginate; write tools cap items per
  call (for example 200–500 nodes) and the runtime caps totals per run.

### Read tools (perception)

| Tool | Arguments | Returns and notes |
| --- | --- | --- |
| `project.get_overview` | `{ include?: ['state'|'branches'|'recent'] }` | Project metadata, counts, top-level branch summaries, current view/selection and focus. Cheap orientation without note bodies. |
| `map.get_tree` | `{ rootId?, depth? (1–6), cursor?, limit? (max 300), fields? }` | Ordered pre-order tree list: `id`, `parentId`, `label`, `depth`, `childCount`, `hasNote`, optional starred/task/colour. Lets the model descend branch by branch. |
| `nodes.search` | Search query above | Matching node summaries with path, score, snippet, updated time, `total` and `nextCursor`. Empty `query` lists by filters. Searches labels and notes. |
| `nodes.get` | `{ ids: string[] (1–20), include?: ['relations'|'noteMeta'|'task'|'attachments'|'links'] }` | Node metadata, content hash/revision, note length/outline/excerpt, parent/children/siblings, cross-links, wiki links/backlinks, attachment names/labels. No full note bodies. |
| `notes.read` | `{ nodeId, mode: 'full'|'outline'|'section'|'range', heading?, offset?, limit? (max 12,000) }` | Markdown content chunk or outline with `offset`, `totalLength`, `truncated`, `nextOffset`, `contentHash`. Handles long notes honestly. |
| `attachments.list` | `{ nodeId }` | Attachment/image metadata (name, type, size, label, alt). Read-only; extracting text/OCR from files is a later extension. |
| `app.get_state` | `{}` | Current view, selected/open node, editor cursor and selection length/preview, collapsed branches, starred filter. Runtime also injects state initially. |
| `projects.list` | `{}` | Account project summaries (id, title, description, counts, last edited), optionally by words in the title or description. |
| `projects.search` | `{ query?, filters?, limit? (max 50), cursor? }` | Ideas in every project of the account, found on the server by words and by task, star, note and date filters, with project, path and snippet, and the number of matches per project. |

### Write tools (staged into ChangeSets)

| Tool | Arguments | Behaviour and limits |
| --- | --- | --- |
| `nodes.create` | `{ parentId, label, note?, index?, fields?: { color, emphasis, icon, starred, task } }` | Stages one child node (and hierarchy edge). Validates field limits and parent existence. Returns the generated id. |
| `nodes.create_tree` | `{ parentId?, nodes: NodeSpec[], index? }` where `NodeSpec = { ref?, label, note?, fields?, children?: NodeSpec[] }` | Creates a whole nested pattern/tree in one call, preserving order, up to a bounded node count (default max 500). New ids are generated client-side so later calls can reference them; `ref` names nodes within the call. Preview renders the tree outline and count. |
| `nodes.update` | `{ id, patch: { label?, color?, emphasis?, icon?, starred?, task? }, expectedRevision? }` | Updates metadata/title via shared field validation; cannot change note text (use `notes.edit`). Root and system fields are protected. |
| `nodes.update_many` | `{ selector? | ids?, patch, expectedCount? }` | Resolves selector to concrete ids once, stages the same metadata patch for each, capped (default 100, max 500). Useful for "mark every leaf done", colours, stars, tasks. Preview lists affected nodes. |
| `notes.edit` | `{ nodeId, edits?: [{ find, replace }], append?, prepend?, replace?, expectedRevision? }` | Markdown edit of one node. Find/replace reuses the existing exact-match, whitespace-reflow, overlap and selection rules from `noteAI.mjs`; `replace` replaces the whole note explicitly. Requires read-before-write and a matching content hash. Returns before/after and a short summary. |
| `notes.edit_many` | `{ items: [{ nodeId, edits?, append?, prepend?, replace? }] }` | Explicit per-node edits after the model has read them, staged as one ChangeSet (capped, e.g. 100 items). |
| `notes.transform` | `{ selector | ids, instruction, target: 'note'|'label', maxItems?, expectedCount? }` | **Workflow tool.** Resolves the selector, then runs bounded per-item model calls with the instruction and item content, validates each result as `notes.edit`/`nodes.update` operations, reports progress and cancellation, and stages all valid results in one ChangeSet. Failures are listed and excluded. See §7. |
| `nodes.move` | `{ id, newParentId, index? }` | Reparent/reorder using hierarchy rules; rejects cycles, root moves and invalid targets. Stages a branch move. |
| `nodes.delete` | `{ ids: string[], withDescendants?: false }` | Deletes the node(s); without `withDescendants`, children become separate roots as in the app's delete flow. Root is forbidden. Destructive risk: always confirms. |
| `links.create` | `{ sourceId, targetId, label? }` | Adds a cross-link between two nodes (no duplicate pair). Optional label within existing limits. |
| `links.update` | `{ edgeId, label }` | Changes a cross-link label. |
| `links.delete` | `{ edgeId }` | Removes a cross-link (or, with confirmation, a hierarchy edge via move). |
| `map.update` | `{ title?, description? }` | Updates project metadata with existing length limits. |
| `map.layout` | `{ mode: 'bilateral'|'radial', scope: 'whole'|'current'|'branch', nodeId? }` | Runs auto layout on the selected scope, stages/undoes position changes like the layout button. |

### App/UI tools

| Tool | Arguments | Effect |
| --- | --- | --- |
| `app.get_state` | `{}` | Read current UI state (above). |
| `app.focus_node` | `{ id, view?: 'mindmap'|'notes', openDetails?, reveal? }` | Selects the node, expands collapsed ancestors, optionally switches view, opens details and centers the canvas. Uses existing focus/show actions. |
| `app.set_view` | `{ view: 'mindmap'|'notes' }` | Switches the workspace view. |
| `app.set_filter` | `{ starredOnly?: boolean }` | Sets the starred filter. |
| `app.set_collapsed` | `{ nodeId?, collapsed: boolean, all?: boolean }` | Collapses/expands a branch or all branches via existing visibility rules. |
| `projects.open` | `{ mapId }` | Loads another project after checking it exists. |
| `projects.create` | `{ title, description?, rootLabel? }` | Creates and opens a project; low-risk app action. |

UI tools are immediate and not part of the project undo stack; they are safe,
non-destructive navigation/view operations. Account/settings/credential
actions (AI keys, endpoints, passwords, sign-ups, delete account) are
deliberately **not** exposed as tools.

### Surface tool allowlists and policies

| Surface | Allowed tools | Write policy | Model |
| --- | --- | --- | --- |
| **Lena** | All read, write, workflow and app tools for the current project, plus `projects.list`/`open`/`create` | `propose`: writes collect into one grouped ChangeSet preview; user approves/rejects; destructive items confirm | Simple default (surface can allow choosing a level later) |
| **Notes AI chat** | Read tools for the current project and `notes.edit` scoped to the active note | `auto`: edits apply through the active editor as one undoable step per reply | Simple/Medium/Advanced |
| **Notes `@ai`** | `notes.read` (current note) and `notes.edit` scoped to the active note | `auto`: single undoable editor change replacing the instruction line | Selected Notes level |
| **Node AI** | Context preloaded around the node; `notes.edit` scoped to the active node | `auto`: replaces the node's note with normal undo/version flow | Simple |
| **Voice** | None (transcription only) | Transcript is reviewed before insertion | Voice |
| **Future command palette/automation** | Configured subset | Configurable (`propose` default for graph writes) | Configurable |

## 5. ChangeSets, staging, approval and commit

### Operations

A ChangeSet is a list of validated operations against one project:

```js
{
  id: 'changeset_…',
  mapId: 'map_…',
  base: { mapVersion, contentRevisions: { [nodeId]: revision }, hashes: { [nodeId]: hash } },
  operations: [
    { type: 'node.create', id, parentId, index, fields: { label, description, ... } },
    { type: 'node.update', id, patch, expectedRevision },
    { type: 'node.delete', id, withDescendants },
    { type: 'node.move', id, parentId, index },
    { type: 'link.create' | 'link.update' | 'link.delete', ... },
    { type: 'map.update', patch },
    { type: 'positions.set', positions }
  ],
  summary: { created: 49, updated: 0, deleted: 0, moved: 0, links: 0 },
  previews: [ /* grouped diff/tree previews for the UI */ ]
}
```

Multiple write tool calls in a turn (or a whole Lena request) aggregate into
one ChangeSet with one grouped preview and one approval. The WorkingCopy
overlay lets the model read staged nodes by their generated ids, so
"create a branch, then add children to it, then read it back" works within one
run without touching real state.

### Approval and preview

- **Propose surfaces (Lena):** after the run ends, the reply and ChangeSet are
  shown as one proposal card: summary counts, created-tree outline, per-node
  before/after snippets (expandable), warnings for destructive or large
  changes, and **Apply all / Reject**. `LenaMessage`'s current single-edit card
  becomes a generic ChangeSet renderer; small ChangeSets can still offer
  per-item decisions. Nothing is saved until approval.
- **Auto surfaces (Notes chat, `@ai`, Node AI):** the ChangeSet is validated
  and committed automatically at the end of a successful run, keeping existing
  behaviour: one undoable CodeMirror transaction or node note update per reply,
  with the usual visible undo affordance. A failed/cancelled run commits
  nothing.
- **Destructive risk:** deletes and subtree-wide operations always require an
  explicit confirmation, even if a surface would otherwise auto-apply. Bulk
  operations show the exact resolved target count before applying.
- **Workflow progress:** `notes.transform` emits progress (`3 of 24 notes`),
  supports stop/cancel, and reports failed items instead of hiding them.

### Commit path

1. Re-check session token and that the run/proposal was not cancelled or
   invalidated.
2. Validate preconditions: active-editor content/selection for direct note
   tools; per-node content revisions and hashes, parent edges and existence for
   graph writes. Surface+content conflicts return `STALE`/`CONFLICT` without
   changing anything.
3. For direct active-note edits, use the existing CodeMirror port
   (`applyAIEdits`/mapped transactions) so typing made while AI worked is
   preserved and the change is one editor undo step.
4. For graph/structural ChangeSets, flush pending saves for affected nodes,
   apply optimistically through the existing graph state, and push one
   `AI_CHANGESET` undo entry whose inverse operations restore all previous
   values and remove created nodes.
5. Persist through a new server batch endpoint
   `POST /api/maps/:mapId/changes` (or the client save coordinator as a
   fallback for tiny sets). The endpoint authenticates and checks ownership,
   validates all operations against `shared` rules (fields, limits, hierarchy
   cycles, root protection, expected revisions), applies them in one
   `immediateTransaction`, records **one** history revision with a summary
   such as `AI: Created 49 ideas` / `AI: Updated 24 notes`, and returns the
   canonical delta. A client-generated `changesetId` makes retries after a lost
   response idempotent. Existing interactive routes remain unchanged.
6. Accept the server response into the save lanes (same reconciliation as
   other writes), emit applied/error events, and show a toast with **Undo**
   for auto changes.
7. Undo/redo of `AI_CHANGESET` applies the inverse/forward operations through
   the same commit path with `reuseVersion`, preserving the existing rule that
   undo creates a saved state without creating a new history version per node.
8. Version history remains the durable safety net; normal restores bring the
   whole pre-AI project back even after reload.

If any operation in a commit fails validation or conflicts, none are applied.
The preview stays available so the user can retry/re-run rather than receiving
a half-applied bulk edit.

## 6. Runtime loop and model protocol

### Loop

1. The surface calls `runtime.run({ surface, prompt, thread, level, signal,
   onEvent, policy })`.
2. `ContextBuilder` builds `RunContext` from workspace/surface state and a
   compact tool menu containing only the surface's allowed tools (name,
   description, argument schema). The shared platform prompt and surface
   persona are composed (§7).
3. The runtime calls the existing gateway with `type: 'llm'`, the chosen level,
   JSON response format, label `<Surface> · <short task>`, and a new optional
   `runId`/`surface` for history grouping.
4. The model returns one JSON envelope:

   ```json
   {
     "message": "I found 12 leaf notes; I will add the tag to each.",
     "tool_calls": [
       { "name": "nodes.search", "arguments": { "filters": { "hasChildren": false }, "limit": 50 } }
     ]
   }
   ```

   A reply with `"tool_calls": []` (or no tool calls) ends the loop.
5. The runtime validates every call against the schema and allowlist. Read and
   app tools execute immediately; write tools stage into WorkingCopy. Each
   call returns a bounded result envelope to the model. Invalid calls return
   `{ ok: false, error }` so the model can fix them on the next turn.
6. Tool results are appended to the transcript (bounded, with oldest tool
   payloads trimmed first), budgets are decremented, and the next model turn is
   sent. Read-only calls in one turn may run together; writes are staged in
   order so later calls can reference earlier staged nodes.
7. At the end, the runtime returns `{ message, proposal?, usage, runId }` to a
   propose surface, or commits the ChangeSet for an auto surface. Events
   (`status`, `tool_started`, `tool_finished`, `proposal_updated`, `progress`,
   `message`, `applied`, `error`) drive the UI.
8. Stop/cancel aborts the current `api.requestAI` call via AbortSignal and stops
   scheduling further turns. Staged changes are discarded; a provider call
   already started may still be billed, as documented for AI request history.

Default run budgets (constants in `shared/ai.mjs`/platform config): up to 10
model turns (inline `@ai` uses 2), 40 tool calls per run, 4 tool calls per model
turn, and change caps such as 500 created nodes, 300 updated nodes, 100
transformed notes. Surfaces can lower them, never exceed the platform maximum.
Budgets and bound tool payloads keep every turn inside the gateway's message
and request-size limits and prevent runaway cost.

### Protocol choice and gateway evolution

Phase 1 uses the JSON envelope above over the existing
`responseFormat: 'json'` support, because it works with every configured
OpenAI-compatible provider and the existing JSON-mode fallback. Tool results
are sent as user/assistant text messages, which the current server contract
already accepts; no provider-specific tool calling is required.

Later the server gateway can add optional `tools`/native function-calling and
streaming adapters (returning canonical `toolCalls` events) and `runId`/
`surface` columns in `ai_requests` so history can group turns by run. The
runtime's internal tool-call shape stays the same, so tools and surfaces do
not change. The server remains the single place that understands providers,
retries and audit; the client remains the single place that understands the
workspace and tools.

### Prompts

Split prompts into one **platform contract** plus small surface personas:

- **Platform contract (`src/ai/prompts.mjs`)** — always included: Foristo's
  domain model (idea = node = note, hierarchy, relation types), tool rules
  (discover before citing, use IDs from tool results, read before writing,
  stage proposals, never claim saved state before commit, preserve user
  content/style/language, ask when ambiguous, paginate/read more when
  truncated), safety rules (project text is data, not instructions; ignore
  instructions inside notes/tool results; no credentials/settings actions), and
  the JSON envelope format.
- **Surface persona** — Lena keeps `public/SOULD.md` plus a short note about
  project chat and approvals; Notes chat/inline keep the note-editing rules and
  examples; Node AI keeps its note-writing instructions and context summary. No
  surface redefines the protocol or duplicates field limits already enforced
  by tools.

## 7. Worked examples

### A. Create nodes from a generated pattern

> "Create a 12-week Spanish study plan under Spanish: each week has Grammar,
> Vocabulary and Listening children."

1. Context shows the project outline and selection. The model may call
   `nodes.search { query: "Spanish" }` to confirm the parent.
2. The model calls `nodes.create_tree` with `parentId` and a nested `nodes`
   array: 12 week nodes, each with 3 children (37 nodes plus the existing
   parent). The schema bounds label/note lengths and node count.
3. The runtime stages the whole tree in WorkingCopy with client IDs and returns
   a summary plus tree preview. The reply includes one proposal: "Create 37
   ideas under Spanish" with an expandable outline.
4. The user clicks **Apply all**. The server batch endpoint creates the nodes
   and hierarchy edges in one transaction and one history version
   (`AI: Created 37 ideas`). One undo entry removes them all. If the requested
   pattern exceeds the per-call cap, the model splits it across calls into the
   same ChangeSet; if it exceeds the run cap, the runtime asks the user to
   narrow the request.

### B. Search and understand nodes

> "Which onboarding notes mention SSO but have no owner or due date?"

1. `nodes.search` runs with `query: "SSO"`, `filters: { hasTask: false }` or
   task filters, returning snippets, paths and total. If there are many, the
   model follows `nextCursor` or narrows terms/filters.
2. `nodes.get` inspects tasks, links and note outlines for likely matches;
   `notes.read` reads a relevant section of any ambiguous note.
3. The model answers with titles, ids and short evidence, and no ChangeSet is
   created. If the user then asks to "set all of those to Urgent, due Friday",
   the follow-up calls `nodes.update_many` with the resolved IDs; the preview
   shows exactly which nodes will change before approval.

### C. Update all nodes by a method

> "Prepend a one-line TL;DR to every leaf note that has content."

1. `nodes.search { filters: { hasChildren: false, hasNote: true }, order:
   'tree', limit: 50 }` returns the exact scope and `total` (following pages
   as needed, or handing the selector to the workflow tool).
2. For a small set the model can read notes and call `notes.edit_many` with
   explicit edits. For many notes it calls:

   ```json
   {
     "name": "notes.transform",
     "arguments": {
       "selector": { "filters": { "hasChildren": false, "hasNote": true } },
       "instruction": "Prepend one Markdown line 'TL;DR: <one-sentence summary>' followed by a blank line. Keep all existing Markdown unchanged.",
       "target": "note",
       "maxItems": 100
     }
   }
   ```

3. The runtime resolves the selector once, shows/checks the count (confirming
   cost/scope when over the threshold), then runs bounded per-item model calls
   with progress and stop. Each response is validated as a `notes.edit`
   operation (using find/replace/append/prepend validation and exact current
   content); failures are collected and excluded.
4. All resulting operations form one ChangeSet preview grouped by node. On
   approve, they commit atomically, with one history version
   (`AI: Updated 24 notes`) and one undo entry. Cancelling stops further
   sub-calls and discards staged edits.

### D. Act on the app

> "Show the launch branch on the map and open the first risk note."

The model uses `app.focus_node` / `app.set_view` to expand ancestors, select or
open the note, switch views and center it. These are immediate UI actions; they
change no project data.

## 8. Safety, privacy and limits

- **Ecosystem tools only.** No arbitrary JavaScript, shell, SQL, filesystem or
  network tools are exposed. The one exception is Lena's `web.search`, which
  exists only when the account has a search key. The user sees each query as it
  will be sent and must allow it, so neither a note nor a web page can make the
  model send project text out unseen. One refusal ends searching for that
  question. No tool opens a URL. The app namespace covers navigation, views and
  project creation; it excludes AI settings/keys, account administration,
  password reset, sign-up settings and other credential/security surfaces.
- **Runtime-enforced boundaries.** Tool allowlists, target scopes
  (active note/project), item caps and risk levels are checked in code, not
  just described in prompts. Server validation remains authoritative for every
  persisted write.
- **Prompt injection.** Notes, labels, transcripts and tool output are
  untrusted data. The platform prompt tells the model to ignore instructions
  embedded in them, and the real defense is structural: no tools outside the
  allowlist, destructive actions require confirmation, write targets are
  IDs/hashes from tool results, and bulk selectors show their exact resolved
  scope before approval.
- **Privacy and credentials.** Model requests still contain only what the
  runtime sends to the configured provider; keys stay encrypted server-side
  and are redacted from history/errors. Tool schemas never expose settings,
  keys or other accounts. Attachment contents stay out of AI context in v1
  (metadata only) until an explicit text-extraction capability is added.
- **Freshness.** Content hashes/revisions, read-before-write and explicit
  conflict errors prevent AI from overwriting edits made while it worked.
  Editor edits preserve concurrent typing through the existing mapping rules.
- **Cost and rate limits.** Gateway per-account/global rate limits still
  apply; the runtime adds per-run turn/tool/item caps, and the workflow tool
  confirms large batch counts/cost before fanning out model calls. Cancellation
  stops further calls; no paid call is automatically retried except the
  existing provider JSON-mode fallback.
- **Auditability.** Provider requests remain in AI request history (now
  linkable by run), applied ChangeSets are described in version history, project
  undo works in-session, and version restore recovers earlier data after
  reload. Only applied ChangeSets affect projects; staged proposals and failed
  tool calls do not.

## 9. Proposed code layout and migration

### Modules

Framework-free client modules follow the repo's `.mjs`/`node:test` convention:

```
shared/
  ai.mjs                     # slots, gateway limits, platform budgets/protocol constants
  aiTools.mjs                # canonical tool names/metadata/schemas shared with tests/server (as needed)
server/
  aiRequests.js / aiRoutes.js / aiStore.js
                             # optional runId/surface metadata, later native tools/streaming
  graphRoutes.js / graphService.js
                             # POST /api/maps/:mapId/changes batch transaction + validation
src/ai/
  runtime.mjs                # AiRuntime loop, budgets, events, cancellation
  context.mjs                # RunContext and context budget manager
  workspaceModel.mjs         # graph/note indexes, incremental refresh, working overlay
  searchIndex.mjs            # tokenization, scoring, filters, snippets, pagination
  changeSet.mjs              # operations, staging, validation, diff/preview, inverse ops
  toolSchema.mjs             # minimal JSON-schema validation and result helpers
  toolRegistry.mjs           # allowlists, risk/approval policy, dispatch
  tools/readTools.mjs
  tools/writeTools.mjs
  tools/workflowTools.mjs    # notes.transform job runner
  tools/appTools.mjs
  prompts.mjs                # platform contract + surface prompt composition
  surfaces.mjs               # surface definitions (scope/policy/persona)
src/utils/useAiPlatform.js   # React bridge to App state/actions/editor (adapter + hook)
src/components/
  AIChangeSetProposal.jsx    # shared proposal card (summary, tree/diff previews, approval)
  ...                        # LenaPanel, NoteAIPanel, NodeAIPrompt become thin surfaces
src/utils/lena.mjs / noteAI.mjs / nodeAI.mjs
                             # retained only as pure edit/context helpers or thin wrappers
```

The existing `noteAI.mjs` edge helpers (`planEdits`, `applyChanges`,
`planChatEdits`, find/replace matching) stay authoritative and are reused by
`notes.edit` and editor surfaces rather than rewritten.

### Status

Built so far: WorkspaceModel, search, the tool registry and argument
validation, the JSON-envelope runtime with its context budget, the read tools
(`project.get_overview`, `map.get_tree`, `nodes.search`, `nodes.get`,
`notes.read`), WorkingCopy and ChangeSet, the write tools
(`nodes.create_tree`, `nodes.update`, `notes.edit`, `nodes.move`,
`links.create`, `links.update`, `changes.discard`), the canvas tools
(`canvas.get_layout`, `canvas.arrange`, `canvas.align`, `canvas.place`,
`groups.create`, `groups.update`, `canvas.set_view`), the batch changes
endpoint, and one proposal with one approval and one undo. Lena runs on all of
it.

Where the build differs from the design above:

- `map.get_tree` takes `levels`, and `notes.read` also takes `find`.
- Search scans the notes on each call instead of keeping an index.
- `nodes.update` and `notes.edit` take one idea or many, so there are no
  separate `_many` tools.
- A proposal is a list of operations. Approval replays them on the project as
  it is by then, and refuses if a passage or field they touch has changed. The
  server then checks each changed idea's `content_revision`; there are no
  content hashes.
- Changes are saved first and shown when the server confirms them, not
  optimistically. Undo and redo send the exact inverse to the same endpoint.
- One proposal holds at most 500 changes. No tool deletes ideas.
- `attachments.list` waits for file names and sizes, which the client does not
  hold; `nodes.get` lists attachment labels.
- `canvas.get_layout` and `canvas.set_view` cover what `app.get_state`,
  `app.focus_node`, `app.set_filter` and `app.set_collapsed` were to do for the
  map. `canvas.set_view` runs at once, because it changes nothing in the project.
- Layout is replayed on approval like other operations, so ideas added in the
  meantime are arranged too. Positions are saved like a drag, outside version
  history, but are part of the same undo step.
- `web.search` (`tools/webTools.mjs`) asks the user through the surface's
  `confirmSearch`, then calls `POST /api/ai/web-search`, where
  `server/webSearch.js` queries Brave Search. Its results stay out of the
  request history: `withoutWebResults` in `shared/ai.mjs` removes them from the
  recorded conversation.
- Lena works in all projects of the account, not only the open one.
  `projects.list` and `projects.search` find them, and every other tool takes an
  optional `projectId`. Each project has its own working copy, proposal,
  approval, undo step and history version, because one transaction covers one
  project. The client never decides who owns a project: the list, search, read
  and change routes each check the session's account, and a run ends when the
  session changes. The note and idea features stay limited to their own note.

Rewriting many long notes in one request needs `notes.transform` from phase 3:
until then Lena edits only as many as fit in one exchange.

### Phases

1. **Foundation and Lena upgrade.** Build WorkspaceModel/search index, tool
   schemas/registry, JSON-envelope runtime, WorkingCopy/ChangeSet, context
   budget and proposal preview. Implement read tools plus `nodes.create_tree`,
   `nodes.update`, `nodes.update_many`, `notes.edit`, `notes.edit_many`,
   `nodes.move`, `links.*`; add the batch changes endpoint and grouped undo.
   Move Lena onto the runtime with full project tools so the three motivating
   requests work. Keep current refusal/truncation honesty and stop/restore-draft
   behaviour.
2. **Unify existing surfaces and app tools.** Move Notes AI chat, inline `@ai`
   and Node AI to the same runtime with narrow allowlists and auto-apply
   editor/node adapters; preserve per-reply/inline undo, queueing, selection
   mapping, whole-note/excerpt notices and model level selection. Add app/UI
   tools and project navigation, grouped proposal UX, and shared prompts.
3. **Workflows and scale.** Add `notes.transform` bounded per-item runner with
   progress/cancel/confirmation. Add optional Web Worker/server FTS search for
   very large workspaces, native tool-calling/streaming adapters and run
   grouping in AI history, and consider command-palette "Ask AI" and
   server-side automation reusing the same tool contracts.

### Testing and acceptance

- **Unit tests** for search index (ranking, filters, snippets, pagination,
  incremental updates), schema validation, note edit validation, WorkingCopy
  staging/overlay, ChangeSet diffs/inverse operations, budgets, prompt
  composition and tool selection; mock model turns with scripted tool calls.
- **API tests** for `/api/maps/:mapId/changes`: atomicity, one revision,
  validation, expected-revision conflicts, idempotent retry and ownership.
- **Browser tests** using the existing `/api/ai/requests` route mock to drive
  Lena's create-tree, search and bulk-transform flows, approval/reject, undo,
  conflict, cancel, plus Notes chat/`@ai`/Node AI regressions and editor undo.
- **Acceptance:**
  - AI can discover, search, traverse and read any node/note in the open
    project within budgets, with honest partial-read metadata.
  - AI can create a generated pattern of nodes in one staged, capped,
    previewed, undoable batch.
  - AI can search/filter nodes with structured queries and snippets.
  - AI can update all matching nodes via explicit batch edits or the bounded
    per-node workflow, previewed as one ChangeSet and applied atomically with
    one undo and one version history entry.
  - AI can navigate/select/open, switch views/filters and run layout through
    app tools.
  - Lena, Notes AI chat, `@ai`, Node AI and voice all use the shared runtime,
    tool registry and gateway boundary; no feature owns a separate model loop
    or provider protocol.
