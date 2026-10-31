# Phase 4: Bericht Nachtlauf

**Stand: weiter bei Punkt 5**

Plan: `2026-10-31-phase4-feedback-plan.md`. Branch `phase4-feedback`, nichts gepusht, nichts deployt.

| Punkt | Status | Commit | Geprüft |
|---|---|---|---|
| 0 Browser-Tests | fertig | siehe git log | e2e grün im echten Chrome (H.264-HLS aus ffmpeg) |
| 1 Tippen fokussiert | fertig | siehe git log | e2e: erstes Zeichen landet, Video pausiert, Kürzel/Leertaste/Namensfeld unberührt |
| 2 Kommentatoren-Farben | fertig | siehe git log | e2e: verschiedene Namen verschieden, gleicher Name gleich; Kontrast Initiale ≥ 5:1 |
| 3+4 Versionsauswahl mittig, Datum | fertig (ein Commit, gleiche Stelle im Markup) | siehe git log | e2e: über dem Video, mittig, Datum bei aktueller und alter Version, Handy einzeilig. Verschiedene Upload-Daten nicht testbar (beide Versionen entstehen am selben Tag) |

## Entscheidungen ohne Max

- Punkt 0: Der Browser-Test läuft mit `channel: 'chrome'` (installiertes Google Chrome), weil das Chromium von Playwright kein H.264 abspielt. Eigene Ports 8180/8191, eigene Fake-Bunny-Datei (`FAKE_BUNNY_DB`), damit er nicht mit den Smoke-Tests kollidiert.
