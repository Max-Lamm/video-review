# Video-Review

Betrieb, Deploy und Tests stehen in der `README.md`. Hier stehen nur Stolperfallen.

## Stolperfallen

- Die CSS-Klasse `.review` gehört nur dem Player. Sie setzt ein Raster mit einer festen Kopfzeile von 44 px. Andere Seiten brauchen eine eigene Klasse, sonst rutschen Elemente aus dem Raster (Fehler auf der Projektseite, behoben am 2026-11-30 mit der Klasse `project`).
- Die CSP ist scharf (`CSP_REPORT_ONLY = false` in `server/index.php`). Der Browser-Test (`server/tests/e2e.sh`) schlägt bei jedem CSP-Verstoß fehl. Neue Quellen in `csp_header()` in `server/db.php` eintragen.
- Aktuelles Chrome spielt HLS nativ (`canPlayType` meldet „maybe“) und lädt hls.js nicht. hls.js läuft nur in Firefox und älteren Browsern. Änderungen am Player deshalb auch über hls.js testen.
