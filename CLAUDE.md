# Video-Review

Betrieb, Deploy und Tests stehen in der `README.md`. Hier stehen nur Stolperfallen.

## Stolperfallen

- Die CSS-Klasse `.review` gehört nur dem Player. Sie setzt ein Raster mit einer festen Kopfzeile von 44 px. Andere Seiten brauchen eine eigene Klasse, sonst rutschen Elemente aus dem Raster (Fehler auf der Projektseite, behoben am 2026-11-30 mit der Klasse `project`).
- Die CSP ist scharf (`CSP_REPORT_ONLY = false` in `server/index.php`). Der Browser-Test (`server/tests/e2e.sh`) schlägt bei jedem CSP-Verstoß fehl. Neue Quellen in `csp_header()` in `server/db.php` eintragen.
- Aktuelles Chrome spielt HLS nativ (`canPlayType` meldet „maybe“) und lädt hls.js nicht. hls.js läuft nur in Firefox und älteren Browsern. Änderungen am Player deshalb auch über hls.js testen.
- Resolve-Skripte: Timer-Ereignisse des UIManagers kommen nur über `disp.On.Timeout` an, die Timer-Id steht in `ev["who"]`. `disp.On.<Id>.Timeout` löst nie aus, `RunLoop()` hängt dann (geprüft in Resolve 21.2).
- Resolve-Skripte laufen ab Resolve 21.1 mit dem eingebauten Python 3.14 (`…/DaVinci Resolve.app/Contents/Applications/ResolvePython`), ohne `pip`. Die Python-Tests deshalb auch damit laufen lassen. HTTPS nutzt dort die Zertifikate des Systems.
- `Timeline.GetMarkers()` zählt Frames ab dem Start der Timeline, nicht absolut (geprüft an einer Timeline ab 01:00:00:00). `AddMarker()` nutzt dieselbe Zählung.
- `customData` eines Markers übersteht in Resolve Umfärben, Verschieben und das Duplizieren der Timeline, auch mit 360 Zeichen (geprüft in Resolve 21.2.2). Darin stehen Version, Kommentar-Ids und die Farbe beim Holen.
- `apply_markers()` nie allein aufrufen, immer über `sync_timeline()`. Sonst löscht das Holen ein Grün, das Review noch nicht kennt.
- Zuerst `deploy.sh`, dann `resolve/install.sh`. Das Skript braucht den Endpunkt `/admin/versions/<id>/comments/done`.
- Resolve-Module gehören nicht in den Scripts-Ordner von Resolve. Resolve zeigt dort jede `.py`-Datei als Menüeintrag. `install.sh` legt sie nach `~/Library/Application Support/review-resolve/lib/`.
- `unit.php` und `smoke.sh` nutzen dieselbe Test-Datenbank (`unit.php` löscht sie beim Start). Nacheinander starten oder jedem ein eigenes `TMPDIR` geben, sonst entstehen falsche Fehler.
