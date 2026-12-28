# <img src="public/icons/favicon.png" alt="" width="32" height="32"> Foristo

A fast, self-hosted mind mapping app for capturing ideas and turning them into plans. Built for desktop and mobile.

See [recent features and fixes](CHANGELOG.md). In the app, **Settings and account → About Foristo** shows the changelog, commit SHA, image build date, and deployment information.

## Features

- **Capture at the speed of thought.** Add children with `Tab` or siblings with `Enter`.
- **Shape your ideas.** Drag branches, switch to notes, pick one of seven layouts, format several ideas at once, and add boundaries, summaries and labeled cross-links.
- **Reuse what you have.** Start from a template, copy branches between projects, or paste an outline or Markdown as branches.
- **Keep the context.** Write Markdown notes and checklists, preview them on resizable cards, and attach images or files. Voice notes transcribe through your configured provider.
- **Write in Markdown.** Every idea is also a Markdown note. Open **Notes** to write in them with the map's branches as folders; changes show in every view. Live preview renders each line as soon as you leave it, as in Obsidian, with source-only and reading-only modes. Math, Mermaid diagrams, footnotes and colored code work out of the box, and notes written in Obsidian keep their callouts, properties, `[[links]]`, tags and highlights. Notes save automatically.
- **Switch projects in one place.** Click the project name or press `B` to find, open, create or import a project, manage the open one, and jump to its last edited and starred ideas. The map and notes keep the full window.
- **Stay oriented.** Search every project with `⌘K` / `Ctrl+K`, star priorities, collapse branches, or focus on one subtree.
- **Tell the story.** Build ordered presentation tours with titles and speaker notes.
- **Pick your atmosphere.** Choose from 23 themes, including Sepia, Nord, Rainforest, Foristo Light/Dark, and Synthwave.
- **Keep your work.** Automatic saving, undo/redo, saved version restoration, import from Xmind, Markdown, FreeMind, Freeplane, MindManager and OPML, and export to PNG, SVG, PDF, OPML or Markdown, backed by SQLite on your server.

## Screenshots

**Sepia — plan an essay collection.** Connect memories, themes, chapters, and writing sessions.

![Essay collection in Sepia, with starred priorities and notes visible on the central card](docs/screenshots/sepia-writing.png)

**Foristo Dark — coordinate a product launch.** Color-coded workstreams, a labeled cross-link, and a Markdown checklist beside the map.

![Product launch in Foristo Dark, with colored branches, a cross-link, and an open checklist](docs/screenshots/dark-product-launch.png)

**Nord — grow a community project.** Bring people, planting, site preparation, and budget into one view.

![Community garden in Nord, with four planning branches, starred ideas, and a minimap](docs/screenshots/nord-community-garden.png)

**Project switcher — everything about projects in one menu.** Find or create a project, manage the open one, and jump to its last edited and starred ideas.

![Project switcher open over the product launch map, listing projects beside the open project's actions and starred ideas](docs/screenshots/project-switcher.png)

**Notes — every idea as a Markdown note.** The folders mirror the map's branches, with Live preview, Source and Reading modes.

![A chapter note in Sepia with a quote, lists, a checklist and a table rendered in Live preview, beside folders that mirror the map](docs/screenshots/notes-live-preview.png)

**On your phone.** Touch controls for the map, and the project switcher as a sheet with large actions.

<img src="docs/screenshots/mobile.png" width="560" alt="Two phone screens: the product launch map with its touch toolbar, and the project sheet with action tiles above the project list">

Run `npm run screenshots` to regenerate these images from the current build.

## Desktop app

Foristo also runs as a desktop app for Windows, macOS and Linux, in its own window and without Docker or a browser. Download the file for your computer from the [latest release](https://github.com/wiktorjl/foristo/releases/latest):

| Your computer | File |
| --- | --- |
| Windows (x64) | `Foristo-<version>-win-x64.exe` |
| Mac with Apple Silicon (M1 or later) | `Foristo-<version>-mac-arm64.dmg` |
| Mac with an Intel processor | `Foristo-<version>-mac-x64.dmg` |
| Debian and Ubuntu (x64) | `Foristo-<version>-linux-amd64.deb` |
| Other Linux distributions (x64) | `Foristo-<version>-linux-x86_64.AppImage` |

The apps are not signed yet, so macOS and Windows warn you the first time. See the [desktop app guide](docs/desktop-app.md) for [installing on each system and checking the download](docs/desktop-app.md#install), where your data is kept, backups, moving an existing container installation into the app, and building the installers yourself.

## Run locally with Docker or Podman

Install and start Docker Desktop or Podman, then run this from the extracted desktop bundle or repository:

```bash
docker compose -p turbo-desktop up -d --build
```

For Podman with a Compose provider, use `podman compose -p turbo-desktop up -d --build`.

Open **http://localhost:3000** and create an account. The app is accessible only from your computer by default; maps, uploads, and settings persist in the `turbo-data` volume. No host Node.js installation or private registry login is needed. The first build downloads dependencies; subsequent local use can run without an internet connection, except for configured remote AI services.

Each release is also published as a container image, `ghcr.io/wiktorjl/foristo` (Linux x64), tagged `v<version>` and `latest`. To run it on a server, see [deployment](docs/deployment.md).

See the [desktop installation guide](docs/desktop.md) for Windows/macOS/Linux setup, Podman without Compose, updates, backups, and distributing a desktop bundle.

## Run with Node.js

Requires **Node.js 24+**.

```bash
npm install
npm run build
npm start
```

Open **http://localhost:3000**. Choose **Create account**; on a new server the first account is the administrator. `npm start` accepts connections from your whole network, so create that account before others can reach it. To try Foristo with sample projects, start it with `TURBO_SEED_DEMO=1` and sign in as `demo` / `demo`. That password is public, so don't do this on a server you keep real projects on.

Forgot a password? See [resetting a password](docs/deployment.md#reset-a-password).

Foristo works in current versions of Chrome, Edge, Firefox and Safari. The oldest it is built for are Chrome and Edge 111, Firefox 121 and Safari 16.4.

To install on Android, open your HTTPS deployment in Chrome, then choose **⋮ → Add to home screen → Install** (some Chrome versions show **Install app** directly). Foristo launches in its own window from the home screen. Projects you have opened on the device also open [without a connection](docs/guide.md#working-without-a-connection); everything else needs your Foristo server. See [Android installation](docs/deployment.md#install-on-android) for hosting requirements.

For self-hosting, see [deployment, configuration, and backups](docs/deployment.md). For shortcuts, voice setup, imports, and APIs, see the [user and developer guide](docs/guide.md). See [benchmarks](benchmarks/README.md) for large-map measurements. To work on the code, start with the [architecture overview](docs/architecture.md). To build it under another name and logo, see [branding](docs/branding.md).
