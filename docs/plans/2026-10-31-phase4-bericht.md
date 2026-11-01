# Phase 4: Bericht Nachtlauf

**Stand: alle Punkte durch. Nichts gepusht, nichts deployt, nichts nach `main` gemergt.**

Plan: `2026-10-31-phase4-feedback-plan.md`. Branch `phase4-feedback`, nichts gepusht, nichts deployt.

| Punkt | Status | Commit | Geprüft |
|---|---|---|---|
| 0 Browser-Tests | fertig | `29640a2` | e2e grün im echten Chrome (H.264-HLS aus ffmpeg) |
| 1 Tippen fokussiert | fertig (Nachbesserung `f66d05f`) | `0cfec23` | e2e: erstes Zeichen landet, Video pausiert, Kürzel/Leertaste/Namensfeld unberührt |
| 2 Kommentatoren-Farben | fertig | `11a1eca` | e2e: verschiedene Namen verschieden, gleicher Name gleich; Kontrast Initiale ≥ 5:1 |
| 3+4 Versionsauswahl mittig, Datum | fertig (ein Commit, gleiche Stelle im Markup) | `aaaa878` | e2e: über dem Video, mittig, Datum bei aktueller und alter Version, Handy einzeilig. Verschiedene Upload-Daten nicht testbar (beide Versionen entstehen am selben Tag) |
| 5+6 Erledigt und EDL nur Admin | fertig (ein Commit, Nachbesserung `f66d05f`) | `e41bf12` | smoke: ohne Login 401, ohne CSRF 401, mit Login 200, Kunde liest done. e2e: Kunde ohne Knopf, mit Markierung, ohne EDL. Admin hakt per Klick ab, EDL-Download mit Markern |
| 7 Player-Look mit Tempo | fertig | `45816ee` | e2e: Play/Pause, Tempo-Menü per Maus und Tastatur, Tempo überlebt neue Quelle, Leertaste, Marker, Kartensprung ohne Autoplay, Tippen aus der Leiste, Ausblenden, Handy-Breite. Sichtprüfung per Screenshot. Safari und iPhone (Vollbild, Touch) offen |
| 8 Download pro Video | fertig | `81659b1` | unit: alle 20 Kombinationen Projekt × Video, Parser, Migration auf altem Schema. smoke: Override setzen, ungültig 422, Kundenseite zeigt nur Original. e2e: Dialog zeigt „Wie Projekt (…)“, speichert. Migration gegen echte Alt-DB vom main-Code |
| 9 Aktionen-Menü | fertig | `03b46e5` | e2e: Rechtsklick, Kopf mit Titel, Pfeiltasten, Escape, Knopf in Kacheln öffnet Dropdown am Knopf, Bearbeiten öffnet Dialog, Klick daneben schließt. Screenshot geprüft |
| 10 Links-Ansicht | fertig | `888ae8e` | smoke: ohne Login 401, Projekt, Video mit Projekttitel, Einzelvideo. e2e: Nav aktiv, Schloss, URL, Download, Aufrufe, Kopieren in die Zwischenablage, Sprung ins Projekt. Screenshot geprüft |
| 11 Besucher-Count auf der Kachel | fertig | `6f27abf` | e2e: zwei Aufrufe ergeben „2“, ohne Aufrufe kein Badge, Kunden-Projektseite ohne Zähler. Screenshot geprüft |
| 12 Hochkant-Entwurf | Entwurf auf Branch `phase4-hochkant` (`cdebcce`, auf den Endstand von `phase4-feedback` gesetzt, mergt ohne Konflikt), nicht in `phase4-feedback` | `cdebcce` | e2e: 16:9 unverändert (Breite und Verhältnis), 9:16 erkannt, passt ins Fenster, Kommentare rechts und breiter, Handy höchstens 65 % hoch und mittig. Screenshots geprüft |
| 13 Drag & Drop verschieben | fertig (mit Nachbesserung, siehe unten) | `db73c13`, `e3699ce` | e2e: Datei-Drop lädt weiter hoch, internes Ziehen ohne Upload-Fläche, Ziel markiert, ohne Passwort sofort, mit Passwort Dialog mit Ziel und Warnung, zurück über „Reviews“, Mehrfachauswahl |

## Entscheidungen ohne Max

- Punkt 0: Der Browser-Test läuft mit `channel: 'chrome'` (installiertes Google Chrome), weil das Chromium von Playwright kein H.264 abspielt. Eigene Ports 8180/8191, eigene Fake-Bunny-Datei (`FAKE_BUNNY_DB`), damit er nicht mit den Smoke-Tests kollidiert.
- Punkt 2: Die Farben sind gedämpfte Töne (Schiefer, Oliv, Braun, Pflaume, Petrol, Altrosa, Indigo, Senf), kein Rot. Der Akzent `#E8554E` bleibt der einzige Akzent, wie es die Marke verlangt.
- Punkt 3: Bei nur einer Version steht dort „Version v1“ ohne Auswahlfeld, daneben das Datum. Der Plan sah nur das Datum vor. Die Versionsnummer hilft dem Kunden, wenn später v2 kommt.
- Punkt 3: Der Rückweg zum Projekt bleibt oben links in der alten Leiste. Die Leiste erscheint nur noch, wenn es einen Rückweg gibt.
- Punkt 5: Ohne Login antwortet der Erledigt-Endpunkt mit 401 statt 403, wie alle anderen Admin-Routen (`require_admin()`). Der Filter „Erledigte ausblenden“ bleibt für Kunden.
- Punkt 6: Der EDL-Knopf steht über der Kommentarliste neben „Erledigte ausblenden“, nicht im Composer.
- Punkt 7: Die Leiste steckt in einer eigenen Datei `assets/player.js`, die Review-Logik bleibt in `app.js`. Keine Buchstaben-Kürzel wie auf der Homepage (k, m, f), denn ein Buchstabe startet jetzt einen Kommentar. Leertaste und Pfeile links/rechts (±5 s) gehen, wenn kein Feld und kein Knopf den Fokus hat.
- Punkt 7: Ohne native Controls gibt es kein Download-Menü mehr. Ein Rechtsklick auf das Video ist gesperrt, als Ersatz für `controlslist="nodownload"`.
- Punkt 7: Die Kommentar-Marker bleiben als eigene Leiste unter dem Video. Im Vollbild sind sie nicht sichtbar, wie bisher.
- Punkt 8: Volle Wahl heißt auch, ein Video kann mehr erlauben als das Projekt (Projekt „kein Download“, Video „Original“). So war die Antwort „Volle Wahl“ gemeint, die Alternative „nur einschränken“ hast du abgelehnt.
- Punkt 8: `no_download` wird weiter mitgeschrieben (1 genau bei `off`). Wenn du den Code zurückrollen musst, liest der alte Code die Daten richtig. Nur eigene Modi wie „Original“ gehen dann verloren und werden zu „Wie Projekt“.
- Punkt 8: Die API nimmt weiter `no_download` an (für alte Browser-Tabs nach dem Deploy).
- Punkt 8: Die Migration läuft beim ersten Aufruf nach dem Deploy (jede Anfrage prüft die Spalte). Geprüft gegen eine Datenbank, die der Code von `main` angelegt hat: `no_download = 1` wird `off`, sonst `inherit`, Einzelvideos behalten `download`, ein zweiter Start ändert nichts.
- Punkt 9: Genau wie in Transfer. In der Liste am Desktop bleiben die Symbole beim Hover, dazu öffnet ein Rechtsklick das Menü. In der Kachelansicht und am Handy öffnet der Knopf „Aktionen“ (⋯) das Menü als Dropdown. Vorher hat er nur die Zeile ausgewählt.
- Punkt 10: Die Links-Ansicht ist eine Liste wie in Transfer, keine Tabelle mit Spalten. Pro Zeile: Titel, Schloss bei Passwort, Ziel (Videos/Projekt), URL, Download, Aufrufe. Aktionen: kopieren, ansehen, bearbeiten. Projektseiten zählen keine Aufrufe, deshalb steht dort keine Zahl.
- Punkt 11: Das Badge steht nur in der Kachelansicht, denn die Liste zeigt die Aufrufe schon als Spalte. Es nutzt die vorhandene Klasse `.c-thumb__badge` aus `base.css`, ohne `base.css` zu ändern. Projektkacheln bekommen keine Zahl, weil Projektseiten keine Aufrufe zählen.
- Punkt 12: Das Layout entsteht im Browser aus `videoWidth`/`videoHeight`. Bunny-Metadaten speichert die Datenbank nicht. Deshalb steht die Seite beim Laden kurz im 16:9-Kasten und springt dann um. Wenn du das Layout behalten willst, wäre der nächste Schritt: Breite und Höhe von Bunny in `versions` speichern und die Klasse schon im HTML setzen.
- Punkt 12: Hochkant heißt Breite/Höhe unter 0,95. Quadratische Videos bleiben im 16:9-Kasten.
- Punkt 13: Ohne Warnung verschiebt ein Drop sofort, mit Toast. Wenn sich am Passwort etwas ändert (Video wird ohne Passwort erreichbar oder verliert sein eigenes), öffnet sich der Verschieben-Dialog mit vorgewähltem Ziel. Die Warnungen sind dieselben wie im Dialog (eine gemeinsame Funktion `moveWarning`).
- Punkt 13: Ziele sind Projektzeilen und -kacheln auf der Startseite. Im Projekt ist der Rückweg „Reviews“ oben ein Ziel und macht ein Einzelnes Video, wie in Transfer der Pfad. Der Weg zurück fragt immer per Dialog, weil das Video danach kein Passwort hat.
- Punkt 13: Das README beschreibt Verschieben bisher nicht, deshalb dort keine Änderung.
- Punkt 13, Nachbesserung: Der erste Commit lief im vollen Testlauf rot. Mein Hilfsskript hat das nicht als Fehler gemeldet und trotzdem committet. Ursache war der Test: Die Startseite war durch die anderen Tests so lang, dass Quelle und Ziel nicht zusammen ins Fenster passten. Dazu wartete der Test mit `waitForFunction` auf eine async-Funktion, das kehrt sofort zurück. Beides ist behoben, das Skript bricht jetzt bei jedem FAIL ab. Bei den Punkten 0 bis 12 habe ich jede Ausgabe gelesen, dort war alles grün.
- Punkt 13, Nachbesserung: Während Bunny ein Video verarbeitet, lädt der Admin alle 5 Sekunden neu. Ein Neuaufbau mitten im Ziehen bricht das Ziehen ab. Das Nachladen wartet jetzt, solange gezogen wird (wie in Transfer).
- Punkt 13, bitte von Hand prüfen: Ziehen auf ein Projekt, das weit oben steht, während die Quelle weit unten steht. Der Browser scrollt beim Ziehen am Fensterrand selbst. Das konnte der Test nicht nachstellen.

## Nachbesserungen nach der Schlussprüfung (`f66d05f`)

- Punkt 1 und 7 zusammen: Chrome fokussiert die Zeitleiste beim Spulen. Danach startete Tippen keinen Kommentar, weil die Zeitleiste ein `input` ist. Regler zählen jetzt nicht als Feld. Die Leertaste spielt auch, wenn der Regler den Fokus hat. Neuer Browser-Test: spulen auf 60 %, Leertaste, tippen, Zeitchip bei 0:06.
- Punkt 6: Der EDL-Knopf erscheint nur, wenn die Version eine Framerate hat. Ohne fps hätte er eine 409-Fehlerseite geöffnet. Wie in der Admin-Liste. Zwei neue Smoke-Tests.
- Punkt 12: `phase4-hochkant` neu auf den Endstand gesetzt. Vorher hätte der Merge in `e2e.js` einen Konflikt erzeugt.

## Testlauf am Ende

Branch `phase4-feedback`: 199 Unit-Tests, 359 Smoke-Tests, 105 Browser-Tests, alle grün. Branch `phase4-hochkant`: 199, 359, 116, alle grün. Baseline vorher: 164 Unit, 342 Smoke, kein Browser-Test.

## Bitte von Hand prüfen

1. **Safari am Mac:** Kundensicht öffnen. Player-Leiste, Tempo-Menü, Vollbild, Tippen ohne Klick (Fokus springt ins Feld, erstes Zeichen landet).
2. **iPhone:** Player-Leiste, Vollbild (Apples Player übernimmt), Tempo-Menü per Tipp, Lautstärke-Regler fehlt dort absichtlich. Tippen ohne Klick ist am Handy egal, dort gibt es keine Tastatur ohne Feld.
3. **Echte Bunny-Wiedergabe:** ein echtes Review mit Tempo 0,25× und 2×, danach eine Weile laufen lassen (Token-Erneuerung behält das Tempo).
4. **Erledigt:** als Kunde im privaten Fenster kein Haken-Knopf, als Admin abhaken. Achtung: Kunden können seit diesem Stand nicht mehr selbst abhaken.
5. **Drag & Drop** bei langer Liste: Video von unten auf ein Projekt weit oben ziehen.
6. **Hochkant-Entwurf** (Branch `phase4-hochkant`): mit einem echten 9:16- und 4:5-Video ansehen und entscheiden, ob er bleibt.

## Deploy-Checkliste

1. `git switch main`, dann `git push` (die zwei alten Commits `994222c`, `32cf113`).
2. `git merge phase4-feedback`. Den Hochkant-Entwurf nur mergen, wenn er bleiben soll: `git merge phase4-hochkant`.
3. Tests laufen lassen (README, Abschnitt Tests, plus `bash server/tests/e2e.sh`).
4. `./deploy.sh --dry-run`, dann `./deploy.sh`. Neu hochgeladen wird auch `assets/player.js`.
5. Die Migration (Spalte `download_override`) läuft beim ersten Aufruf von selbst. Danach einmal `/admin` öffnen und ein Video im Projekt bearbeiten: Das Feld „Download“ zeigt „Wie Projekt (…)“.
6. Ein Test-Review im privaten Fenster als Kunde öffnen.
7. `git push`.
