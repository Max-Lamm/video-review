# Phase 4: Bericht Nachtlauf

**Stand: weiter bei Punkt 2**

Plan: `2026-10-31-phase4-feedback-plan.md`. Branch `phase4-feedback`, nichts gepusht, nichts deployt.

| Punkt | Status | Commit | Geprüft |
|---|---|---|---|
| 0 Browser-Tests | fertig | siehe git log | e2e grün im echten Chrome (H.264-HLS aus ffmpeg) |
| 1 Tippen fokussiert | fertig | siehe git log | e2e: erstes Zeichen landet, Video pausiert, Kürzel/Leertaste/Namensfeld unberührt |

## Entscheidungen ohne Max

- Punkt 0: Der Browser-Test läuft mit `channel: 'chrome'` (installiertes Google Chrome), weil das Chromium von Playwright kein H.264 abspielt. Eigene Ports 8180/8191, eigene Fake-Bunny-Datei (`FAKE_BUNNY_DB`), damit er nicht mit den Smoke-Tests kollidiert.
