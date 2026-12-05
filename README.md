# Better UI for Google Calendar

> 🇩🇪 [Deutsche Version (README.de.md)](README.de.md)

A modern, fast, and highly customizable Firefox add-on (Manifest V3) that upgrades Google Calendar with a cleaner interface, instant live theming, event tags, Excel/CSV export, day & time-slot selection, and smart productivity tools.

## Features

- **Design & Live Theming**
  - 4 built-in presets (*Classic Blue*, *Modern Light*, *Dark Pro*, *Minimal Focus*)
  - Light, Dark, and System-auto color themes
  - Custom accent colors (8 curated presets + full color picker)
  - Accent or neutral header style, UI density (*Compact / Standard / Comfortable*), font selector, and adjustable corner radius
- **Events & Custom Tags**
  - Soft + accent bar, Rich, or Solid event card styles with adjustable bar width, font size, bold titles, hover highlight, and past-event dimming
  - **Custom Event Tags**: create your own color-coded tags (`[Work]`, `[Private]`, `[Meeting]`, `[Important]`, …) and pick or add them directly inside Google Calendar's create/edit dialogs
  - **All-Day Event Tinting**: softly tints the entire day column in the color of its all-day event (adjustable opacity)
- **Calendar & Grid Controls**
  - **Clickable Day Selection**: click any date header or month cell to highlight the day and jump directly to it when switching views
  - **Select before Create (optional)**: click or drag on the empty grid to mark a time slot before opening the create dialog
  - **Month Scroll Lock**: prevents accidental month switching when scrolling with the mouse wheel
  - **Working Hours Shading**, **Today Highlight**, **Custom Weekday Shading** (choose any combination of weekdays + custom color & opacity), **Custom "Now" Time Line**, and **Crisp Grid Lines**
- **Top Action Toolbar & Interface Cleanup**
  - Direct top toolbar buttons: `+ New event`, `Day`, `Week`, `Month`, `Year`, `Schedule`, `Export`, and `Better UI - Settings`
  - Either/or Settings placement (top-right toolbar button or moved into Google Calendar's gear menu)
  - One-click cleanup toggles: hide Upgrade promo button, right side panel, "Search for people", Help icon, Gemini button, Google Apps menu, or Mini-Calendar
- **Extras**
  - **Excel (`.xlsx`), CSV (`.csv`) & Clipboard Export**: export visible events cleanly with formula-injection protection and zero Excel warnings
  - **Firefox Toolbar Mode**: optional one-click calendar launcher (new tab or focus & pin existing tab) + live current day number on the Firefox toolbar icon
  - **JSON Backup / Restore** & **Custom CSS**
  - **Multilingual**: English (default) & German (`_locales/en`, `_locales/de`), automatically following your Firefox UI language

## Privacy

**Zero tracking. Zero telemetry. Zero external requests.**  
All settings are stored locally in Firefox (`storage.local`). The add-on only requests access to `https://calendar.google.com/*` and never sends your calendar data anywhere.

## Installation (Development / Local Testing)

1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` from this repository.
4. Open [Google Calendar](https://calendar.google.com/).

*Note:* Google Calendar's DOM element detection (such as "Create", "Search for people", and menu items) is currently optimized for **English** and **German** Google Calendar interfaces.

## Running Tests

No build step or external dependencies are required — just Node.js:

```bash
npm test
```

## Contributing

Contributions, bug reports, feature ideas, and new translations (`_locales/<lang>/messages.json`) are very welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for details, or send an email to [troggi.info@gmail.com](mailto:troggi.info@gmail.com).

## Support

Better UI for Google Calendar is free and open source under the [MIT License](LICENSE).  
If it helps your daily planning, you can leave a small tip on [Ko-fi](https://ko-fi.com/troggi1) (no sign-up required).
