# Right Click Widget

[![License](https://img.shields.io/github/license/brianmcleer/rightclick-widget)](LICENSE) [![Release](https://img.shields.io/github/v/release/brianmcleer/rightclick-widget?display_name=tag)](https://github.com/brianmcleer/rightclick-widget/releases) [![Issues](https://img.shields.io/github/issues/brianmcleer/rightclick-widget)](https://github.com/brianmcleer/rightclick-widget/issues)

A custom widget for ArcGIS Experience Builder that adds a configurable
right-click context menu to map widgets. Right-click anywhere on the map
to get zoom, copy coordinates, ground elevation, plot markers, measure,
What's Here, and
options to launch companion widgets like Property Report and Mailing
Labels at the clicked location.

By Brian McLeer, GIS Administrator/Developer, City of Grand Junction, CO.

## Links

- Esri Community blog post (downloads, changelog, discussion):
  https://community.esri.com/t5/experience-builder-custom-widgets/right-click-widget/bc-p/1625489
- Releases (downloadable widget zip):
  https://github.com/brianmcleer/rightclick-widget/releases
- Issues: https://github.com/brianmcleer/rightclick-widget/issues

## Quick install

Download `rightclick.zip` from the latest release, extract, and drop the
`rightclick/` folder into `client/your-extensions/widgets/` in your
Experience Builder install. From `client/`, run `pnpm install` (Experience
Builder 1.21 and later; `npm install` on 1.20 and earlier) and `npm start`.
The widget then appears in the Custom section of the builder.

Full install steps and configuration tips are in the widget's own
[README](rightclick/README.md).

### The release zip and the editor shims

The zip is the widget only. The Visual Studio type shims in the repo (`rightclick/src/exb-editor-shims.d.ts`, `rightclick/src/vendor-shims.d.ts`) are left out on purpose: their ambient `declare module` blocks are not file-scoped and would rewrite the react, jimu and esri types for every other widget in your `your-extensions` folder.

If you clone the repository instead of using the zip, delete `rightclick/src/exb-editor-shims.d.ts` and the other shim files listed above before building; nothing else depends on them.

## Compatibility

Built and tested on ArcGIS Experience Builder Developer Edition **1.22**
(`exbVersion` 1.22.0, Maps SDK for JavaScript 5.2). EB 1.18 and earlier (React 18) are not supported.

## Repository layout

```
rightclick-widget/
├── README.md             this file (GitHub landing page)
├── LICENSE               Apache 2.0
├── .gitignore            ignores node_modules, .vs, etc.
├── publish.ps1           one-command sync/commit/publish script
└── rightclick/           the actual widget
    ├── manifest.json
    ├── config.json
    ├── icon.svg
    ├── package.json
    ├── package-lock.json
    ├── README.md
    ├── LICENSE
    ├── .gitignore
    ├── .npmignore
    └── src/
```

The `rightclick/` subfolder is the only thing downstream users need. The
release zip is built from that folder.

## Publishing updates (maintainers only)

This repo uses a single PowerShell script that syncs the widget from the
local Experience Builder folder, commits, pushes, and optionally cuts a
release.

### One-time setup

- Install GitHub CLI: `winget install --id GitHub.cli`, then reopen the
  terminal.
- Authenticate: `gh auth login` (GitHub.com, HTTPS, "Yes" to authenticate
  Git, log in via web browser).
- Edit the three variables at the top of `publish.ps1` if needed
  (`$WidgetName`, `$RepoName`, `$ExbWidgetPath`). For this repo they're
  already set to `rightclick`, `rightclick-widget`, and the standard
  EB 1.22 path.

### Every later update

From a terminal opened in the repo folder:

```powershell
# Code update only
powershell -ExecutionPolicy Bypass -File .\publish.ps1

# Code update plus a new release
powershell -ExecutionPolicy Bypass -File .\publish.ps1 -Release v2.1.0
```

The script does the following on every run:

1. Pulls the latest translations (skip with `-SkipTranslations`), then
   mirrors the widget from `client\your-extensions\widgets\rightclick`
   into the `rightclick/` subfolder of this repo, skipping `node_modules`,
   `.vs`, `Claude outputs`, `i18n\backup` and zips. It stops if the
   manifest and `package.json` versions differ or the tag already exists.
2. Runs `git init` if the repo isn't initialized yet.
3. Commits any changes.
4. Pushes to GitHub (creating the repo via `gh` on the first run).
5. If `-Release vX.Y.Z` was passed, zips a staged copy of the `rightclick/`
   folder (without the editor shims and the `i18n` working folder) and cuts
   a GitHub Release with the zip attached.

### Version tag rules

Tags must increase and never repeat (GitHub rejects duplicates).
- Bug fix: `v1.0.1`, `v1.0.2`
- New feature: `v1.1.0`, `v1.2.0`
- Major change: `v2.0.0`

<!-- exb-i18n:languages -->
## Languages

The widget follows the Experience Builder app language: the ArcGIS profile language, the browser, `?locale=xx` in the URL, or the Language Switcher widget. Interface text lives in `src/runtime/translations/default.ts` (and `src/setting/translations/default.ts` for the settings panel), with language files for all 39 Experience Builder locales made by [exb-i18n-kit](https://github.com/brianmcleer/exb-i18n-kit).

- Esri's own Experience Builder translations are used first, so shared words match the out-of-the-box widgets.
- Other strings come from the kit's shared translation memory. Machine translations are marked for review.
- Anything not translated yet shows in English.
- Coverage per language: `rightclick/i18n/STATUS.md`.
- To fix a translation for every widget that uses it, open a pull request on `memory/<locale>.json` in exb-i18n-kit.

## License

Apache 2.0. See [LICENSE](LICENSE).
