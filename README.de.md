# Better UI for Google Calendar

> 🇬🇧 [English Version (README.md)](README.md)

Ein modernes, schnelles und vollständig anpassbares Firefox-Add-on (Manifest V3), das Google Kalender mit einer aufgeräumten Oberfläche, Live-Design-Optionen, Termin-Tags, Excel/CSV-Export, Tages- & Zeitfenster-Auswahl und praktischen Produktivitäts-Tools erweitert.

## Funktionen

- **Design & Live-Anpassung**
  - 4 Schnell-Vorlagen (*Klassisch Blau*, *Modern Hell*, *Dark Pro*, *Minimal Fokus*)
  - Hell-, Dunkel- und System-Farbschema
  - Eigene Akzentfarben (8 Presets + freier Farbwähler)
  - Kopfzeilen-Stil (Akzentfarbe oder Neutral), UI-Dichte (*Kompakt / Standard / Komfortabel*), Schriftart und Eckenradius
- **Termine & eigene Tags**
  - 3 Termin-Stile (*Sanft + Balken*, *Kräftig*, *Vollfläche*) mit anpassbarer Balkenbreite, Schriftgröße, fetten Titeln, Hover-Effekt und Abdunkeln vergangener Termine
  - **Eigene Termin-Tags**: eigene farbige Tags (`[Work]`, `[Private]`, `[Meeting]`, `[Important]`, …) anlegen und direkt beim Erstellen & Bearbeiten auswählen
  - **Ganztägige Termine färben Tag ein**: tönt die gesamte Tagesspalte dezent in der Farbe des Ganztages-Termins
- **Kalender & Zeitraster**
  - **Tagesauswahl per Klick**: markiert einen Tag und springt beim Ansichts-Wechsel direkt dorthin
  - **Erst markieren, dann „+ Neuer Termin“ (optional)**: Zeitfenster im leeren Raster markieren ohne sofortiges Popup
  - **Monatswechsel per Mausrad sperren**: verhindert versehentliches Blättern in der Monatsansicht
  - **Arbeitszeiten hervorheben**, **Heute-Spalte**, **Wochentage einfärben** (beliebige Wochentage + eigene Farbe & Deckkraft), **Individuelle „Jetzt“-Zeitlinie** und **Klare Rasterlinien**
- **Werkzeugleiste & Aufräumen**
  - Direkt-Knöpfe oben: `+ Neuer Termin`, `Tagesansicht`, `Woche`, `Monat`, `Jahr`, `Terminübersicht`, `Export` und `Better UI - Einstellungen`
  - Entweder-Oder-Platzierung der Einstellungen (oben rechts in der Werkzeugleiste oder im Google-Zahnrad-Menü)
  - Unerwünschte Google-Elemente ausblenden: Upgrade-Button, rechte Google-Leiste, „Personen suchen“, Hilfe-Symbol, Gemini-Button, Google-Apps-Menü oder Mini-Kalender
- **Extras**
  - **Excel (`.xlsx`), CSV (`.csv`) & Zwischenablage-Export**: exportiert sichtbare Termine sauber ohne Excel-Warnung und mit Schutz vor Formel-Injection
  - **Firefox-Symbolleiste**: optionaler Direktstart per Icon-Klick (neuer Tab oder bestehenden Tab fokussieren & anpinnen) + aktuelles Tagesdatum direkt auf dem Icon
  - **JSON-Sicherung / Import** & **Eigenes CSS**
  - **Mehrsprachig**: Englisch (Standard) & Deutsch (`_locales/en`, `_locales/de`), automatisch passend zur Firefox-Sprache

## Datenschutz

**Kein Tracking. Keine Telemetrie. Keine externen Server.**  
Alle Einstellungen werden ausschließlich lokal in Firefox (`storage.local`) gespeichert. Das Add-on benötigt nur Zugriff auf `https://calendar.google.com/*`.

## Lokale Installation zum Testen

1. In Firefox `about:debugging#/runtime/this-firefox` öffnen.
2. Auf **Temporäres Add-on laden…** klicken.
3. Die Datei `manifest.json` aus diesem Ordner auswählen.
4. [Google Kalender](https://calendar.google.com/) öffnen.

*Hinweis:* Die Erkennung von Google-eigenen Bedienelementen (z. B. „Eintragen“ / „Create“, „Personen suchen“) ist derzeit für die **deutsche** und **englische** Google-Kalender-Oberfläche optimiert.

## Tests ausführen

Kein Build-Schritt und keine externen Pakete nötig – nur Node.js:

```bash
npm test
```

## Mitwirken & Feedback

Bug-Meldungen, Ideen, Pull Requests und neue Übersetzungen (`_locales/<sprache>/messages.json`) sind herzlich willkommen! Details stehen in [CONTRIBUTING.md](CONTRIBUTING.md) oder einfach per E-Mail an [troggi.info@gmail.com](mailto:troggi.info@gmail.com).

## Unterstützen

Better UI for Google Calendar ist kostenlos und Open Source unter der [MIT-Lizenz](LICENSE).  
Wenn dir das Add-on gefällt, freue ich mich über ein kleines Trinkgeld auf [Ko-fi](https://ko-fi.com/troggi1) (keine Anmeldung nötig).
