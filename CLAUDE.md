# Video-Review

Betrieb, Deploy und Tests stehen in der `README.md`. Hier stehen nur Stolperfallen.

## Stolperfallen

- Die CSS-Klasse `.review` gehört nur dem Player. Sie setzt ein Raster mit einer festen Kopfzeile von 44 px. Andere Seiten brauchen eine eigene Klasse, sonst rutschen Elemente aus dem Raster (Fehler auf der Projektseite, behoben am 2026-11-30 mit der Klasse `project`).
