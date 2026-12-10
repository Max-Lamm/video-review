# Resolve-Anbindung: Bericht

Stand: 2026-12-10. In `main` gemergt und deployt, noch nicht gepusht. Backup: `review-data/review-bunny.sqlite.vor-resolve-20261210-1504`.
Spec: `docs/specs/2026-12-10-resolve-anbindung-design.md`. Plan: `docs/plans/2026-12-10-resolve-anbindung-plan.md`.

## Stand

Alle elf Tasks sind erledigt. Max hat die Abnahme in Resolve durchgeführt, alle Schritte laufen.

Gebaut:

- API-Tokens für den Admin (`server/token.php`, nur CLI). Der Server speichert nur den SHA-256-Hash. Das Token für den Mac liegt im Schlüsselbund (Dienst `review.maxlamm.de`, Konto `resolve`).
- Framerate und Start-Timecode beim Anlegen von Video und Version. Neuer Endpunkt `GET /admin/versions/<id>/comments`.
- Skript *Review hochladen*: rendert mit einem Preset, legt bei Bedarf Projekt und Video an, lädt per TUS hoch und setzt nach Abbruch fort. Ziel ist standardmäßig eine neue Version des zuletzt gewählten Videos.
- Skript *Review Marker holen*: setzt Kommentare als Marker auf die Timeline. Eigene Marker bleiben stehen. Belegte Frames verschieben den Review-Marker um einen Frame.
- `resolve/install.sh` kopiert die Skripte nach *Workspace → Scripts → Utility*.

Tests: `unit.php` 229, `smoke.sh` 395 (plus 2 Fehler, die schon vorher auf `main` bestanden), `e2e.sh` 384, Python 59 (mit Python 3.13 und ResolvePython 3.14). Live-Smoke 43 von 43.

## Abnahme in Resolve (Max)

| Schritt | Ergebnis |
|---|---|
| Erste Preview in neues Projekt „Test Resolve“ | läuft |
| Kommentare, einer auf einem Frame mit eigenem Marker | läuft |
| Marker holen, Timeline ab 00:59:50:00 | läuft, eigene Marker bleiben |
| Zweite Version, Ziel „Neue Version von …“ | läuft |
| 23,976 mit In/Out | läuft |
| WLAN aus beim Upload, Fortsetzen | läuft |

## Befund aus der Abnahme

Die Review-Seite zeigte den Timecode immer ab `01:00:00:00`. Der Server speicherte `start_tc` richtig, und EDL und Marker nutzten ihn. Nur `assets/timecode.js` rechnete mit einer festen Stunde. Behoben in `9f26837`: die Seite bekommt `startTc` im Boot-Block, Anzeige, Eingabe, Zeit-Chip und Karten zählen ab dem Start. Live geprüft: die Testseite bekommt `00:59:50:00`.

## Erkenntnisse

- Timer-Ereignisse des UIManagers kommen nur über `disp.On.Timeout` an (steht in `CLAUDE.md`).
- `GetMarkers()` und `AddMarker()` zählen ab dem Start der Timeline (steht in `CLAUDE.md`).
- Ob `MarkIn` eines Render-Jobs absolut oder relativ zählt, entscheidet eine Heuristik (`mark_in_is_absolute`). Der Test mit In/Out lief richtig.
- Uberspace reicht den `Authorization`-Header per `RewriteRule` an PHP weiter. `CGIPassAuth` ist nicht nötig.

## Offen

- Push von `main`.
- Projekt „Test Resolve“ in den Papierkorb (Max).
- Die Branch-Historie enthält in d86deb6 bis 2aca9ed noch `__pycache__`-Dateien. Seit c7ade08 sind sie entfernt und ignoriert.
- Die 2 alten Smoke-Fehler („trash_days“, „Projektseite ohne Skript“) sind nicht Teil dieser Arbeit.
- Stufe 2 laut Spec: Erledigt-Status von Resolve zurück an Review.
