# Foristo

Foristo is a self-hosted mind mapping app. Every idea on the map is also a Markdown note, so you can work on the same project as a map or as a folder of notes. It runs as a desktop app on Windows, macOS and Linux, or as a small web server that you open in a browser on a computer or phone.

![A product launch map with colored branches and an idea's checklist open beside it](docs/screenshots/dark-product-launch.png)

- [Install the desktop app](#desktop-app)
- [Run it with Docker or Podman](#docker-or-podman)
- [Run it from source](#from-source)
- [First steps](#first-steps)
- [Documentation](#documentation)
- [Development](#development)

## Features

- Keyboard-driven editing, several automatic layouts, cross-links between branches, themes
- Markdown notes with live preview, checklists, math, Mermaid diagrams and `[[links]]`
- Image and file attachments
- Search across all projects
- Tasks with a status, person and due date
- Undo, and version history you can restore from
- Import from Xmind, FreeMind, Freeplane, MindManager, OPML and Markdown
- Export to PNG, SVG, PDF, OPML and Markdown
- Optional AI chat, note generation and voice transcription, using a provider you configure

Data is stored in SQLite and a folder of uploaded files, on your computer or server. Nothing is sent to an AI provider unless you set one up.

## Install

### Desktop app

Download the file for your system from the [latest release](https://github.com/wiktorjl/foristo/releases/latest):

| System | File |
| --- | --- |
| Windows (x64) | `Foristo-<version>-win-x64.exe` |
| macOS 13 or later, Apple Silicon | `Foristo-<version>-mac-arm64.dmg` |
| Debian, Ubuntu (x64) | `Foristo-<version>-linux-amd64.deb` |
| Other Linux (x64) | `Foristo-<version>-linux-x86_64.AppImage` |

The builds are not code-signed, so Windows and macOS will warn you the first time:

- **Windows:** in the SmartScreen dialog, choose **More info → Run anyway**.
- **macOS:** drag Foristo to **Applications** and try to open it once. Then go to **System Settings → Privacy & Security** and choose **Open Anyway**.

On Debian and Ubuntu:

```bash
sudo apt install ./Foristo-<version>-linux-amd64.deb
```

On other distributions:

```bash
chmod +x Foristo-<version>-linux-x86_64.AppImage
./Foristo-<version>-linux-x86_64.AppImage
```

There are no downloads for Intel Macs or ARM Linux. Use a container there, or [build the app](docs/desktop-app.md#build-the-app).

The app does not update itself. To update, install the new version over the old one. The [desktop app guide](docs/desktop-app.md) covers checksums, where your data is, and backups.

### Docker or Podman

On x64, run the published image:

```bash
docker run -d --name turbo -p 127.0.0.1:3000:3000 -v turbo-data:/data ghcr.io/wiktorjl/foristo:latest
```

On ARM, including Apple Silicon, build the image from the source instead:

```bash
git clone https://github.com/wiktorjl/foristo.git
cd foristo
docker compose -p turbo-desktop up -d --build
```

With Podman, replace `docker` with `podman`. Then open <http://localhost:3000>. Only your own computer can connect. Your data is in the `turbo-data` volume.

See [running in a container](docs/desktop.md) for Podman without Compose, updates and backups. To make Foristo available to other people or devices, see [deployment](docs/deployment.md), which covers HTTPS, configuration and systemd.

### From source

You need Node.js 24 or later.

```bash
git clone https://github.com/wiktorjl/foristo.git
cd foristo
npm install
npm run build
npm start
```

Open <http://localhost:3000>. Unlike the container command above, `npm start` accepts connections from your whole network, so create your account, which becomes the administrator, before others can reach it. Without `npm run build`, it starts the development server, which only your own computer can reach. Set `PORT` to use another port.

To look around with sample projects, start it with the demo account turned on and sign in as `demo` / `demo`:

```bash
TURBO_SEED_DEMO=1 npm start                  # Linux, macOS
$env:TURBO_SEED_DEMO=1; npm start            # Windows PowerShell
```

Don't turn on the demo account on a server that others can reach.

## First steps

Choose **Create account**. Accounts exist only on your installation, and the first one is the administrator. Then create a project and select an idea on the map:

| Key | Action |
| --- | --- |
| `Tab` | Add a child idea |
| `Enter` | Add a sibling |
| `Ctrl+K` / `⌘K` | Search |
| `Ctrl+\` / `⌘\` | Switch between the map and notes |
| `B` | Switch projects |
| `?` | Show all shortcuts |

![A note in live preview, beside folders that mirror the map](docs/screenshots/notes-live-preview.png)

If you forget your password, use **File → Reset Password…** in the desktop app, or [reset it from the command line](docs/deployment.md#reset-a-password).

### On a phone

Open your server's address in the phone's browser. Over HTTPS, you can also install Foristo from Chrome on Android with **⋮ → Add to home screen**, and projects you opened recently stay available [without a connection](docs/guide.md#working-without-a-connection).

### Browser support

Chrome and Edge 111, Firefox 121, Safari 16.4, or later.

## Documentation

- [User and developer guide](docs/guide.md): editing, notes, import and export, AI setup, HTTP APIs
- [Desktop app](docs/desktop-app.md)
- [Running in a container on your computer](docs/desktop.md)
- [Deployment](docs/deployment.md): servers, configuration, backups
- [Architecture](docs/architecture.md)
- [Branding](docs/branding.md): building it under another name and logo
- [Changelog](CHANGELOG.md)

Settings, volumes and some file names contain `turbo`, the project's earlier name.

## Development

After `npm install`:

```bash
npm run build && npm start    # build the frontend and start the server
npm run lint
npm run typecheck
npm test                      # server and unit tests
npm run test:ui               # browser tests, need Chrome
```

If Chrome isn't installed, set `TURBO_BROWSER_EXECUTABLE` to the path of a Chromium binary. To run the desktop app from the checkout, use `npm ci --prefix desktop` once, then `npm run start:desktop-app`.

Report bugs and ask questions in the [issue tracker](https://github.com/wiktorjl/foristo/issues). Pull requests go to `main` and leave the version alone; [AGENTS.md](AGENTS.md) has the rules for versions, releases and changelog entries.

## License

[MIT](LICENSE)
