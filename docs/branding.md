# Branding

The product's name, texts, colors and logo live in `branding/`. The web app, the server, the desktop app and the packaging scripts all read them from there.

| File | What it sets |
| --- | --- |
| `branding/brand.json` | Names, texts and colors, listed below |
| `branding/logo.svg` | The logo, used for icons above 64 px |
| `branding/logo-small.svg` | A simplified logo that stays legible at 64 px and below, for browser tabs and the toolbar |

Both logos are square SVGs with a transparent background. The icon scripts draw them on a tile, so leave out the tile and any lettering.

| Setting | Where it appears |
| --- | --- |
| `name` | Sentences, titles, the installed app, theme names and desktop installer file names |
| `wordmark` | Beside the logo in the toolbar and on the sign-in page |
| `slug` | The source bundle's file name, `<slug>-desktop-<version>.tar.gz`. Use lowercase letters, digits and `-` |
| `tagline` | The browser page title, after the name |
| `category` | The installed web app's full name, after the name |
| `badge` | The small label beside the wordmark on the sign-in page. Leave it empty to hide the label |
| `description` | The web app manifest |
| `backgroundColor` | The page's theme color, the web app's launch screen and the desktop window before it loads |
| `iconColors` | The icon tile's gradient, from top left to bottom right |

## Change the brand

1. Edit `branding/brand.json` and replace the two logos.
2. If you changed a logo or `iconColors`, redraw the icons in `public/icons/` and `desktop/icons/`:

   ```bash
   node scripts/generate-app-icons.mjs
   node scripts/generate-desktop-icons.mjs
   ```

3. Run `npm test`, then rebuild the app, container image or installers.

The brand is part of a build. Changing it on a running server has no effect until you rebuild. `package.json`'s description, the documentation and its screenshots name the product directly, so edit those yourself. `npm run screenshots` retakes the screenshots.

## Names that stay the same

Some identifiers contain `turbo`, the product's first name. They are not branding. Existing installations, backups and exported files depend on them, so keep them under any brand:

- `TURBO_*` settings, `turbo.db`, and the container, service, image and volume names
- Browser storage keys, `X-Turbo-*` headers and `turbo-asset://` links in notes
- The OPML extension's namespace and `turbo:` prefix
- The desktop app's id (`app.turbo.desktop`), package name, `Turbo` data folder and `turbo://` address, which its saved sign-in and unsaved edits belong to
