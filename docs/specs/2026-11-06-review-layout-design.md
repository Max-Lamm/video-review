# Kundenansicht: Player zuerst

Stand: 2026-11-06. Mockup: `.superpowers/brainstorm/15434-1793964566/content/layout-v2.html` (nicht im Repo, Screenshots auf Wunsch).

## Warum

Der Kunde schaut das Video an und kommentiert es. Die Seite gibt dem Video heute aber zu wenig Platz: 35 % der Fensterfläche bei 16:9 und 18 % bei 9:16. Titel, Zurück-Link, Versionszeile und eine eigene Marker-Leiste nehmen Höhe weg. Das Textfeld liegt bei 16:9 teilweise unter dem Fensterrand. Vorbild ist das geteilte Layout von Frame.io.

Herkunft der Entscheidungen: **Max** hat entschieden. **Claude** ist ein Vorschlag, den Max prüft.

## Ziele

1. Das Video bekommt den größten Raum, bei 16:9 und bei 9:16 mit demselben Layout (Max).
2. Der Player steht links. Kommentarliste und Textfeld stehen rechts (Max).
3. Eine Kopfleiste zeigt Videoname, Version und Download (Max).
4. Die Kommentarspalte lässt sich ausblenden (Max).
5. Bedienleiste und Timeline liegen unter dem Video und überlagern es nicht (Max).
6. Die Marker sitzen an der Timeline des Players. Die eigene Marker-Leiste entfällt (Max).
7. Eine Timecode-Anzeige steht mittig in der Bedienleiste. Sie nimmt auch Eingaben an und springt zur Position (Max).
8. Das Textfeld fragt beim ersten Senden in einem Popup nach Name und E-Mail (Max).
9. Der Footer entfällt auf der Review-Seite. Die Links wandern in ein Burger-Menü (Max).

Messlatte bei 1190 x 770 px: mindestens 46 % Videofläche bei 16:9, 79 % bei 16:9 mit geschlossener Spalte, 25 % bei 9:16.

## Nicht in diesem Umbau

- **Dauer-Marker:** Er kommt nach dem ersten echten Kunden-Review, falls ein Kunde ihn braucht (Max, 2026-11-06). Das neue Layout darf ihn nicht verbauen, baut aber nichts dafür vor.
- Loop, Emoji, Zeichnen, Versionsvergleich, Benachrichtigungen per E-Mail.
- Änderungen am Admin, an der Projektseite, am Passwort- und am Verarbeitungs-Bildschirm.
- Änderungen an `base.css`. Eigenes kommt nach `style.css`.

## Das darf nicht passieren

- Am Desktop scrollt die Seite. Nur die Kommentarliste scrollt.
- Die E-Mail eines Kunden erreicht einen anderen Kunden.
- Der Ablauf „Tippen hält das Video an und friert die Stelle ein“ geht verloren.
- Impressum und Datenschutz sind auf der Review-Seite nicht erreichbar.
- Die E-Mail-Abfrage geht live, bevor die Datenschutzseite sie nennt.

## Aufbau

### Fensterlayout

Die Seite füllt genau `100dvh` und scrollt nicht. Ab 760 px Breite ist sie zweispaltig:

```
+--------------------------------------------------+
| Logo  < Projekt / Videoname  v2  Datum   DL [] = |  44 px
+-------------------------------------+------------+
|                                     | 9 offen    |
|                                     |------------|
|         Video (object-fit: contain) | Kommentare |
|                                     | (scrollt)  |
|                                     |            |
|-------------------------------------|            |
| Timeline                            |            |
| Marker                              |------------|
| Play 1x Ton    01:00:07:12    Vollb | Textfeld   |
+-------------------------------------+------------+
```

- Die Kommentarspalte ist 320 px breit (Claude).
- Die Videofläche ist reines Schwarz (Max). Der Rest nutzt die Tokens aus `base.css`.
- Das `<video>` füllt die Fläche mit `object-fit: contain`. Deshalb braucht der Desktop keine Erkennung des Seitenverhältnisses mehr.
- `.is-portrait` und `placeComposer()` entfallen samt Hochkant-CSS. `applyRatio()` setzt nur noch `--ratio` für das Handy.

### Seitengerüst

`layout_head.php` rendert heute immer `.topbar` und berechnet `$withFooter` aus `$brandLink`. Die Review-Seite braucht eine neue Variable (zum Beispiel `$bareLayout`), die Kopf und Footer weglässt. Die Route in `index.php` setzt sie. Alle anderen Seiten bleiben gleich und behalten ihren Footer.

### Kopfleiste (44 px)

Von links nach rechts:

1. Logo 22 px, ohne Wortmarke und ohne Link (Claude). **Weicht von der Tool-UI-Regel ab** (28 px, Wortmarke, App-Name), um Platz zu sparen.
2. Zurück-Link zum Projekt, nur mit `$backUrl`.
3. Videoname als `h1` in Raleway 600, gekürzt mit Auslassungspunkten (Claude). **Weicht von `page-title` ab** (Work Sans, Versalien).
4. Version: `#version-select` als kompaktes Auswahlfeld. Bei nur einer Version steht dort ein Label `v1` ohne Pfeil.
5. `hochgeladen am …`. Es verschwindet, wenn der Platz nicht reicht.
6. Download rechts als `.btn--quiet`, gleiche Logik wie heute (aus, ein Link, oder Menü bei „beides“). Der einzige Primärknopf bleibt „Senden“.
7. Spalten-Knopf, ausgefüllt in Accent, wenn die Spalte offen ist.
8. Burger-Menü.

**Burger-Menü** (Claude, auf Max' Idee): Zeile „Du kommentierst als …“, Knopf „Name und E-Mail ändern“, Trennlinie, Links zu maxlamm.de, Impressum, Datenschutz und AGB. Die Links zeigen auf dieselben Ziele wie `footer.php`.

### Spalte ausblenden

- Der Zustand liegt in `localStorage` (`mgr_side_closed`).
- Wer bei geschlossener Spalte lostippt, öffnet sie. Das erste Zeichen landet im Textfeld (Claude).
- Ein Klick auf einen Marker öffnet die Spalte nicht. Der Marker springt, die Sprechblase zeigt den Text (Claude).
- Es gibt kein Buchstaben-Kürzel, denn jeder Buchstabe startet einen Kommentar. Das „C“ im Mockup entfällt.

### Timeline und Marker

- `.pc__seek` bleibt ein `input[type=range]` und bekommt eine eigene Zeile über voller Breite. Fortschritt in Accent, Griff schmal und weiß (2 px), damit die Marker bündig zur Position stehen.
- `.markers` sitzt direkt darunter in derselben Breite, 24 px hoch, ohne eigene Spur.
- Ein Marker ist ein Kreis von 18 px mit Initiale und der Personenfarbe aus `avatarColors()` (Max). Erledigte Marker sind transparent statt grau (Claude).
- Hover, Fokus und die Touch-Logik (erster Tipp zeigt, zweiter springt) bleiben.
- Die Sprechblase öffnet nach oben und überlagert kurz das Bild. Unter den Markern liegt nur noch die Bedienleiste (Claude).

### Bedienleiste (44 px)

Dreiteilig: links Play, Tempo, Ton mit Lautstärke. Mitte Timecode. Rechts Vollbild.

- `ReviewControls.build()` bekommt getrennte Ziele für Leiste und Vollbild-Element.
- **Vollbild** (Claude): Videofläche, Timeline, Marker und Bedienleiste gehen gemeinsam in den Vollbildmodus. Nur dort liegt die Leiste über dem Bild und blendet sich nach 2,5 s aus (vorhandene `pc-idle`-Logik). Außerhalb des Vollbilds bleibt sie immer sichtbar. Auf dem iPhone übernimmt weiter Apples Player.
- **Großer Play-Knopf** (Claude): Er steht nur vor dem ersten Start mittig im Bild. Beim Pausieren erscheint er nicht, damit der Kunde das Standbild sauber sieht.

### Timecode

- Format `01:00:07:12`, Start immer `01:00:00:00` wie in der EDL. Non-Drop-Frame, Basis wie `tc_base()`.
- `BOOT` bekommt `fps` aus `$version['fps']`.
- **Ohne Framerate** zeigt alles `M:SS` wie heute. Die Eingabe nimmt dann keine Frames an.
- Die Kommentar-Chips und die Sprechblase nutzen dasselbe Format (Claude).
- Eine Funktion für Sekunden zu Timecode und eine für Timecode zu Sekunden. Sie müssen die Rechnung aus `edl.php` spiegeln, damit Anzeige und Resolve-Marker übereinstimmen.

**Eingabe** (Max):

- Fokus pausiert das Video, markiert den Inhalt und hält die Anzeige an.
- Enter springt ohne Autoplay. Esc stellt den alten Wert wieder her.
- Erlaubt sind `01:00:24:12`, `0:31` und `12` (Sekunden). Die Kurzformen zählen ab Videostart (Claude).
- Ungültiger Wert oder Position hinter dem Ende: roter Rahmen, kein Sprung.

**Stelle einfrieren:** `setComposerTime()` rundet heute auf ganze Sekunden ab. Das entfällt, die Stelle wird framegenau gespeichert. Alte Kommentare zeigen weiter `:00`.

### Textfeld

Steht unten in der Spalte, darunter eine Zeile mit Zeit-Chip, „als Max“, Statusmeldung und Senden-Knopf.

- Der Chip läuft mit der Position mit und friert beim ersten Tastendruck ein (Claude, heute ist er bis dahin unsichtbar). Das × macht daraus einen allgemeinen Kommentar.
- „Enter sendet“ und die Wiederaufnahme der Wiedergabe nach dem Senden bleiben.
- `#author` und `as-edit` entfallen aus dem Textfeld.

### Popup Name und E-Mail

- Erscheint beim Senden, wenn Name oder E-Mail fehlen. Bestandsnutzer mit gespeichertem Namen sehen es einmal, der Name ist vorausgefüllt.
- Felder: Name, E-Mail. Beide sind Pflicht (E-Mail als Pflicht: Claude).
- Hinweistext: „Der Name steht an deinen Kommentaren. Die E-Mail sieht nur Max.“ mit Link zum Datenschutz.
- Aus dem Textfeld heißt der Knopf „Senden“ und schickt den Kommentar direkt ab. Aus dem Burger-Menü heißt er „Speichern“.
- Esc und × schließen das Popup. Der Kommentartext bleibt erhalten.
- Speicherort: `localStorage`, neben `mgr_name` ein `mgr_email`.
- Eine Änderung gilt nur für neue Kommentare.

### E-Mail im Server

- Neue Spalte `comments.email TEXT` (NULL erlaubt, alte Kommentare haben keine). Migration nach dem Muster von `db_add_download_override()`.
- `handle_add_comment()` verlangt die E-Mail: `filter_var(FILTER_VALIDATE_EMAIL)`, höchstens 254 Zeichen, sonst 422 mit klarer Meldung. Der Browser prüft vorher dasselbe grob.
- Die Prüfung gilt nur dem Format. Tippfehler in der Domain erkennt sie nicht (Max).
- `version_comments()` gibt `email` nur aus, wenn `is_admin()` gilt. Die Antwort auf das Anlegen enthält keine E-Mail.
- Admin-Ansicht: Auf der Review-Seite ist der Autorenname als `mailto:`-Link klickbar (Claude). Die EDL enthält keine E-Mail.

### Handy (unter 760 px)

Zweitrangig, Max hat das Mockup bestätigt.

- Reihenfolge: Kopfleiste, Video, Timeline, Marker, Bedienleiste, Filter, Kommentarliste, Textfeld fest unten.
- Videohöhe: `min(100vw / var(--ratio), 42dvh)`.
- Kopfleiste nur mit Videoname, Version, Download-Symbol, Burger. Logo, Zurück-Link und Datum entfallen, der Zurück-Link wandert ins Burger-Menü (Claude).
- Kein Spalten-Knopf und kein Lautstärke-Regler.
- Touch-Ziele mindestens 44 px, wie die Tool-UI-Regel verlangt.

**Risiko:** Die iOS-Tastatur verkleinert `100dvh` nicht. Wenn das Textfeld dabei verdeckt oder falsch verschoben wird, die Höhe über `visualViewport` nachführen. Das lässt sich nur am echten iPhone prüfen.

## Tests

`server/tests/e2e.js`:

- Ersetzen: Die Prüfungen zur Versionsauswahl über dem Video (ab Zeile 222) und der Hochkant-Block (ab Zeile 591).
- Anpassen: Zugriffe auf `#author`, `#chip` und das Format `bei 0:00`.
- Neu: Seite scrollt nicht bei 1190 x 770. Videofläche erfüllt die Messlatte bei 16:9, 9:16 und geschlossener Spalte. Marker stehen bündig zur Position (Abweichung höchstens 2 px). Spalte ausblenden und Lostippen. Timecode-Eingabe mit gültigen und ungültigen Werten. Popup blockt falsche E-Mail. Kunde sieht in der API-Antwort keine E-Mail, Admin schon.

`server/tests/smoke.sh`, `addComment` in `e2e.js`: Aufrufe bekommen `email`. Neu: 422 ohne E-Mail und mit falschem Format.

`server/tests/unit.php`: Zeitumrechnung mit denselben Werten wie die EDL-Fixtures (25 und 23,976). Hin und zurück ergibt denselben Timecode. Wenn die Umrechnung nur in JavaScript liegt, prüft `e2e.js` das.

Von Hand durch Max: Safari und iPhone, weil die Tests nur Chrome abdecken. Das ersetzt den Hochkant-Teil der offenen Phase-4-Abnahme.

## Vor dem Deploy

1. Max gibt den Text für die Datenschutzseite auf maxlamm.de frei. Dort fehlt bisher die Erhebung der E-Mail. Claude liefert einen Entwurf, die rechtliche Bewertung bleibt bei Max.
2. Datenbank-Backup auf dem Server, wie bei Phase 4.
3. Einmal `/admin` aufrufen, damit die Migration läuft.

## Fertig heißt

Ein Kommentar lässt sich in Chrome, Safari und am iPhone bei 16:9 und 9:16 schreiben, ohne dass die Desktop-Seite scrollt. Ein per Timecode angesprungener Frame stimmt in Resolve mit dem EDL-Marker überein, höchstens 1 Frame Abweichung. Die Abweichung kommt aus der Seek-Genauigkeit des Browsers bei HLS.

Zieldatum: offen, setzt Max.

## Der Bauplan entscheidet

- Struktur von Markup und CSS, soweit das Mockup sie nicht festlegt.
- Ob der Timecode beim Abspielen über `requestVideoFrameCallback` oder `timeupdate` läuft.
- Reihenfolge der Bauschritte. Der Umbau läuft auf einem eigenen Branch, weil `main` deployt wird.
