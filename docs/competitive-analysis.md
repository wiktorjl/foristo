# Foristo competitive analysis and feature roadmap

[← README](../README.md) · [Feature comparison](#feature-comparison) · [Tier 1](#tier-1--must-provide) · [Tier 2](#tier-2--gaps-in-competing-products) · [Roadmap](#proposed-roadmap)

Reviewed 2026-12-24 against Foristo 1.1.26 and updated 2026-12-25 for 1.1.36, which completes ranks 1 to 9 of [Tier 1](#tier-1--must-provide). Priorities assume individuals, knowledge workers and small teams are the primary audience.

**Everyday mapping is in place.** People can export and print a result, reuse branches across projects, turn existing notes into a map and bring maps from other apps. Next, build on Foristo’s strongest feature for knowledge work. Every idea is already a Markdown note, and every branch is a folder in Notes.

The longer-term opportunity is a private, self-hosted workspace where people can move between writing and mapping while keeping their files portable. Use Xmind as a benchmark for map editing, Obsidian for Markdown workflows and MindMeister for sharing.

## Major competitors

Reach figures come from vendors and app stores. They cover different populations, including platform users and downloads, so they cannot establish market share. Competitive pressure is an assessment of how closely each product overlaps with Foristo’s audience and workflows.

| Competitor | Reported reach | Main advantage | Competitive pressure |
| --- | --- | --- | --- |
| [Xmind](https://xmind.com/about) | 100M users | Map layouts, polished exports and AI | Very high |
| [Miro](https://miro.com/about/) | 100M+ platform users | Collaborative visual workspace for workshops | High |
| [MindMeister](https://www.mindmeister.com/pages/product-tour) | 40M+ users | Sharing, comments and live editing | Very high |
| [EdrawMind](https://edrawmind.wondershare.com/) | 25M+ users | Documents attached to nodes, AI and presentations | Very high |
| [GitMind](https://gitmind.com/) | 10M+ users | Generating maps from documents, websites and recordings | High |
| [Coggle](https://coggle.it/) | 10M+ people and businesses | Simple collaborative mapping | High |
| [Mindomo](https://www.mindomo.com/) | 8.5M+ users | File compatibility, tasks and planning | Very high |
| [SimpleMind](https://play.google.com/store/apps/details?id=com.modelmakertools.simplemindfree) | 5M+ Android downloads of Lite | Simple offline mapping | High |
| [MindManager](https://www.mindmanager.com/en/company/about/) | 2M+ users | Enterprise planning and project management | Medium |
| [WiseMapping](https://www.wisemapping.com/opensource) | No comparable figure verified | Open-source, self-hosted mapping | Very high |

Two competitors deserve particular attention. EdrawMind supports full documents on individual map nodes, closely overlapping Foristo’s integration of notes and maps. WiseMapping serves people who want to host their own software or work locally. [EdrawMind](https://edrawmind.wondershare.com/) · [WiseMapping Desktop](https://www.wisemapping.com/desktop)

## Feature comparison

Foristo has two editable project views, **Mind map** and **Notes**. Version 1.1.23 removed the separate Outline mode. Version 1.1.26 added inline image uploads, wiki-link autocomplete and backlinks. Version 1.1.36 added the features marked as done in Tier 1. [Changelog](../CHANGELOG.md) · [User guide](guide.md) · [Desktop guide](desktop-app.md)

| Capability | Foristo 1.1.36 | Competitor benchmark |
| --- | --- | --- |
| Keyboard-first mapping | Tab and Enter create children and siblings | Xmind, Coggle |
| Layouts and diagram structures | Balanced tree, radial, logic chart, organization chart, vertical tree, fishbone and timeline | [Xmind](https://xmind.com/) also offers matrices |
| Markdown notes and backlinks | Live preview, source and reading modes, wiki links and backlinks within a project | [EdrawMind](https://edrawmind.wondershare.com/) integrates documents with map nodes |
| Images and attachments | Inline images and attached files | Xmind, Mindomo |
| Voice and AI writing | Transcription, configurable providers, inline AI commands and note chat | GitMind, EdrawMind |
| AI map generation | No prompt-to-map or document-to-map workflow | [Xmind Agent](https://xmind.com/user-guide/xmind-ai-chatbot/web), [GitMind](https://gitmind.com/) |
| Presentations | Ordered tours with speaker notes | Xmind, Mindomo |
| Export and printing | PDF, PNG, SVG and printing for a project or selected branches, with multipage previews and transparent backgrounds. OPML and Markdown export | [Xmind](https://xmind.com/user-guide/export-new) supports PDF, PNG and SVG. [Mindomo](https://help.mindomo.com/basics/printing-mind-maps/) prints selected branches |
| Import | Xmind, Markdown, FreeMind, Freeplane, MindManager and OPML, with a preview that lists unsupported content | [Mindomo](https://help.mindomo.com/basics/import-mind-maps/) imports competing formats and Markdown |
| Clipboard operations | Copy, cut, paste and duplicate branches within and between projects, including files. Paste outlines, Markdown and task lists as branches | [Mindomo branch copying](https://help.mindomo.com/basics/copy-paste-branch/), [Coggle multiline paste](https://coggle.help/article/79-pasting-multiple-lines-of-text) |
| Reusable templates | 11 built-in templates, personal templates and reusable branches | [Miro](https://miro.com/mind-map/), [Mindomo](https://help.mindomo.com/getting-started/) |
| Boundaries and summaries | Labeled boundaries and summary brackets | Xmind, Mindomo |
| Visual formatting | Shapes, borders, line styles, custom colors, branch-wide formatting and style copying | Xmind, EdrawMind |
| Multiple selection | Move, format, align, star and delete several ideas together | Xmind, Miro |
| Tasks and schedules | Markdown checklists, no consolidated task or Gantt view | [Mindomo task search](https://help.mindomo.com/tasks/search-filter-tasks/), [Xmind Gantt charts](https://xmind.com/pricing) |
| History | Restore a saved project version, no visual comparison | [Coggle](https://coggle.help/article/112-go-back-to-a-previous-version-of-a-diagram) can recover an older branch |
| Sharing and collaboration | No guest links, node comments or simultaneous editing | [MindMeister](https://www.mindmeister.com/pages/product-tour), [Coggle](https://coggle.it/) |
| Offline desktop and self-hosting | Local desktop app and self-hosted server available separately | [WiseMapping](https://www.wisemapping.com/), [Mindomo](https://www.mindomo.com/) |
| Cross-project search | Searches projects, ideas and notes | [Mindomo](https://help.mindomo.com/basics/searching-mind-maps/) also supports structured queries |

## Tier 1 — Must provide

These additions address common reasons to switch tools during everyday mapping. Effort estimates are relative. S means small, M medium, L large and XL substantial architectural work. Ranks 1 to 9 were completed in version 1.1.36; the [user guide](guide.md) describes them.

| Rank | Feature | Proposed scope | Effort | Status |
| --- | --- | --- | --- | --- |
| 1 | Visual export | PDF, PNG, SVG, printing, selected branches, transparent backgrounds and multipage previews | M | ✅ Done in 1.1.36 |
| 2 | Branch copy, cut and paste | Duplicate branches and transfer them between projects with notes, formatting and attachments | M | ✅ Done in 1.1.36 |
| 3 | Paste text as a map | Convert indented lines, Markdown headings and lists into branches under the selected idea | S | ✅ Done in 1.1.36 |
| 4 | File import | Start with Xmind and Markdown, then FreeMind, Freeplane and MindManager. Preview the hierarchy and flag unsupported content | L | ✅ Done in 1.1.36 |
| 5 | Visual formatting | Node shapes, borders, line styles, custom colors, branch-wide formatting and style copying | M | ✅ Done in 1.1.36 |
| 6 | Multiple selection | Move, format, delete and reorganize several ideas together | M | ✅ Done in 1.1.36 |
| 7 | Boundaries and summaries | Draw labeled containers around related ideas and summarize groups of branches | M | ✅ Done in 1.1.36 |
| 8 | Templates | Built-in starter maps, personal templates and reusable branches | S | ✅ Done in 1.1.36 |
| 9 | Additional layouts | Logic chart, organization chart, fishbone, timeline and vertical tree | L | ✅ Done in 1.1.36 |
| 10 | Read-only sharing | Revocable links on hosted servers, passwords, expiration and control over included content | M | Planned |
| 11 | AI map generation | Generate a map or expand a branch from a prompt, note or transcript with a preview | M | Planned |
| 12 | Document conversion | Convert PDFs, Word documents, webpages and transcripts into structured maps | L | Planned |
| 13 | Task management | Due dates, priorities, progress, reminders, filters and an aggregated task view | M | Planned |
| 14 | Advanced search | Filter by tags, colors, icons, dates, attachments, task status and relationships | M | Planned |
| 15 | Comments and collaboration | Node discussions, mentions, permissions, simultaneous editing and collaborator presence | XL | Planned |
| 16 | Cross-device synchronization | Connect desktop installations to a Foristo server with offline editing and conflict handling | XL | Planned |

Clipboard operations rank highly because they support frequent, short interactions. For example, someone can paste a meeting agenda, develop each item as a branch and copy the resulting action plan into another project. [Coggle](https://coggle.help/article/79-pasting-multiple-lines-of-text) and [Mindomo](https://help.mindomo.com/basics/copy-paste-branch/) already support parts of this workflow.

## Tier 2 — Gaps in competing products

These are opportunities to combine capabilities that users currently find across several tools. Potential reflects the expected value to Foristo’s target audience and the fit with its existing features. The examples below identify where competitors already cover part of the workflow.

| Rank | Opportunity | What users could do in Foristo | Potential |
| --- | --- | --- | --- |
| 1 | Two-way Markdown folder sync | Open a folder as a map, move files by reorganizing ideas, preserve links and attachments, and review conflicts with external edits | Very high |
| 2 | Convert writing into branches and back | Split selected paragraphs into linked ideas or merge a branch into a structured document while preserving references and formatting | Very high |
| 3 | Cross-project knowledge graph | Link ideas across projects, navigate backlinks and visualize related concepts across the workspace | Very high |
| 4 | Workspace-wide AI search | Ask questions across projects and open the exact note passages behind each answer | Very high |
| 5 | Local AI | Run reasoning, embedding and transcription models entirely offline | Very high |
| 6 | Visual version comparison | Highlight additions, deletions, moves and text edits, then restore selected changes | Very high |
| 7 | Selective branch publishing | Publish one subtree as a live map or document and preview exactly what recipients can see, including links into private branches | Very high |
| 8 | Relationship discovery | Find duplicates and suggested connections with an explanation for each match | High |
| 9 | AI-assisted restructuring | Preview a reorganized map, review proposed merges and accept individual changes | High |
| 10 | Reusable live branches | Reference a branch in several projects and propagate edits from its source | High |
| 11 | Capture inbox | Collect browser, mobile, desktop, voice and API submissions for later organization | High |
| 12 | Interactive HTML export | Open a portable, searchable map with expandable notes, attachments and presentation tours in a browser | High |
| 13 | Source-aware research maps | Trace claims to PDF passages, website excerpts or recording timestamps and identify gaps in supporting evidence | High |
| 14 | Semantic zoom | Reveal structure, titles and readable notes or images progressively as the user zooms in | High |
| 15 | Plugins and automation | Extend Foristo through a public API, webhooks, custom commands and integrations | High |
| 16 | Project evolution timeline | Replay decisions, abandoned ideas and structural changes over time | Medium |

### Where competitors already cover part of the workflow

| Existing capability | What would distinguish Foristo |
| --- | --- |
| [Obsidian mdmap](https://github.com/pererinha/mdmap) edits an individual Markdown note as a map | Synchronize entire folders, attachments and interlinked notes |
| [Coggle](https://coggle.help/article/112-go-back-to-a-previous-version-of-a-diagram) copies branches from older versions | Show a visual comparison and selectively restore individual changes |
| [Mindomo](https://help.mindomo.com/tasks/search-filter-tasks/) searches tasks across maps | Combine Markdown checklist items and map tasks in one editable view |
| [MindMapAny](https://mindmapany.com/) traces generated nodes to source material | Extend traceability across a private knowledge base |
| [MindManager](https://www.mindmanager.com/en/product/mindmanager/) aggregates topics from multiple maps | Integrate live branch references with Markdown links and backlinks |
| [MindView](https://www.matchware.com/help/mindview6/en/en/html/IDHELP_Collaborating_on_an_online_document.htm) supports individual branch permissions | Let a guest open one isolated branch after the author previews exactly what will be visible |

## Proposed roadmap

The phases group related work. The ranked backlog below prioritizes individual features across phases.

### Phase 1 — Everyday mapping (completed in 1.1.36)

- [x] Export PDF, PNG and SVG.
- [x] Copy, cut, paste and duplicate branches.
- [x] Paste structured text as branches.
- [x] Import Markdown and Xmind files, plus FreeMind, Freeplane and MindManager.
- [x] Select and edit multiple ideas together.
- [x] Expand node formatting and add boundaries and summaries.
- [x] Save personal templates.
- [x] Add logic chart, organization chart, vertical tree, fishbone and timeline layouts.

### Phase 2 — Knowledge management

- [ ] Synchronize Markdown folders in both directions.
- [ ] Convert note sections to branches and back.
- [ ] Add cross-project links, backlinks and a knowledge graph.
- [ ] Expand search and filtering.
- [ ] Compare versions visually and restore individual branches.

### Phase 3 — AI and research

- [ ] Generate maps and import documents with a preview.
- [ ] Review AI-proposed changes to map structure.
- [ ] Search across the workspace with citations.
- [ ] Support fully local AI workflows.
- [ ] Suggest relationships between ideas.

### Phase 4 — Sharing and collaboration

- [ ] Share read-only maps and publish selected branches.
- [ ] Export interactive HTML for offline recipients.
- [ ] Add comments and access permissions.
- [ ] Synchronize devices and handle conflicting edits.
- [ ] Support real-time collaborative editing.

## Features to build next

The first five of the original top 10 are done: visual export, branch copy and paste, pasting text as branches, Xmind import and multiple selection. The other five follow in their order.

| Rank | Feature | Reason |
| --- | --- | --- |
| 1 | Two-way Markdown folder sync | Let people use existing note libraries in Foristo |
| 2 | Note-to-branch conversion | Connect long-form writing and visual planning |
| 3 | Cross-project knowledge graph | Make related ideas discoverable as the library grows |
| 4 | AI-generated maps with preview | Accelerate drafting while giving the author control |
| 5 | Selective branch sharing | Share a useful part of a project while keeping the rest private |
