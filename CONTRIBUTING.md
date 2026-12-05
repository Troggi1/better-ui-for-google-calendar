# Contributing to Better UI for Google Calendar

Thank you for your interest in contributing! Whether you want to report a bug, suggest an idea, add a translation, or submit a pull request, every contribution is welcome.

## Adding a Translation

This add-on uses the standard WebExtensions i18n API (`_locales/`). You do **not** need to touch any JavaScript or HTML to add a new language:

1. Copy `_locales/en/messages.json` to `_locales/<your-locale-code>/messages.json` (for example `_locales/fr/messages.json` or `_locales/es/messages.json`).
2. Translate the `"message"` values while keeping keys and `$PLACEHOLDER$` tokens intact.
3. Run `npm test` to verify valid JSON and 100% key parity.
4. Open a Pull Request!

## Development Setup

No build step or bundler is required — Firefox loads all files directly:

1. Clone the repository.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and pick `manifest.json`.
4. After making edits, click **Reload** in `about:debugging` and refresh Google Calendar (`Ctrl+F5`).

## Running Automated Checks

Before opening a Pull Request, please run:

```bash
npm test
```

This checks:
- `manifest.json` structure and referenced files
- JavaScript syntax and security rules (no wildcard `postMessage`, strict schema sanitization)
- Balanced CSS braces and selector alignment with `SETTINGS_SCHEMA`
- 100% i18n key parity and coverage across all `_locales/*/messages.json` files

## Project Layout

- `manifest.json` – Firefox Manifest V3 configuration
- `_locales/` – Translations (`en` default, `de`)
- `shared/defaults.js` – Single Source of Truth (`SETTINGS_SCHEMA`, defaults, presets, color math, i18n helpers, constants)
- `background/background.js` – Live date toolbar icon, quick-open/pinned tab mode, right-click context menu
- `content/content.js` & `content/better-ui.css` – Google Calendar UI enhancements, toolbar, tags, day selection, event extraction
- `popup/popup.html`, `popup.css`, `popup.js` – Settings UI (works as toolbar popup, in-calendar slide-over drawer, and standalone tab)
- `test/validate.js` – Automated validation & unit tests
