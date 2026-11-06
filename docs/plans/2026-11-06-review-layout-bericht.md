# Kundenansicht Player zuerst: Bericht

Stand: 2026-11-06. Branch `review-layout`, noch nicht in `main`, nicht deployt.
Spec: `docs/specs/2026-11-06-review-layout-design.md`. Plan: `docs/plans/2026-11-06-review-layout-plan.md`.

## Stand

Alle sieben Tasks sind gebaut. Tests auf dem Branch: `unit.php` 209, `smoke.sh` 370, `e2e.sh` 248, alle grün. `e2e.sh` läuft in echtem Chrome, Safari und iPhone sind nicht geprüft.

Die Nachprüfung des ganzen Branches hat der Bauende selbst gemacht, nicht ein unabhängiger Prüfer. Dabei fiel ein Fehler auf, der behoben ist (Handy quer, siehe unten).

Gebaut:

- Festes Fenster ohne Seitenscroll. Links Video, Leiste und Marker. Rechts Kommentarspalte (320 px), Textfeld unten.
- Ein Layout für 16:9 und 9:16. Das Hochkant-Layout aus Phase 4 ist entfernt.
- Kopfleiste mit Videoname, Version, Download, Spalten-Knopf, Burger-Menü. Footer entfällt, die Links stehen im Menü.
- Spalte ausblenden (bleibt im Browser). Lostippen öffnet sie.
- Regler und Bedienzeile unter dem Video, Marker als Initialen-Kreise direkt unter dem Regler.
- Timecode `01:00:07:12` in der Mitte, auch als Eingabe (`assets/timecode.js`, spiegelt `edl.php`).
- Zeit-Chip läuft mit und friert beim Tippen ein. Die Stelle wird framegenau gespeichert.
- Popup für Name und E-Mail (Pflicht). Die E-Mail sieht nur der Admin.
- Handy: gestapelt im Hochformat, zwei Spalten im Querformat.

Messwerte bei 1190 x 770 px Fenster (aus den Tests): Videofläche 16:9 mindestens 46 %, mit geschlossener Spalte mindestens 79 %, 9:16 mindestens 25 %.

## Abweichungen von Spec und Plan

| Thema | Entscheidung | Warum |
|---|---|---|
| Leistenhöhe | 86 px (Regler 16, Marker 22, Zeile 42, Rand 6) | Sonst fällt die Videofläche unter die Messlatte der Spec. |
| Sprechblase | öffnet schon ab Task 2 nach oben | Die Leiste sitzt am Fensterrand, nach unten wäre sie abgeschnitten. |
| Handy quer | zwei Spalten statt gestapelt | Unter 760 px Breite und 375 px Höhe schrumpfte die Liste auf null. Das Textfeld lag außerhalb des Fensters. Die Spec nennt das Querformat nicht. |
| Regler auf Touch | 28 px hoch, nicht 44 px | Ein Regler ist kein Knopf. 44 px ließen die Leiste zu hoch werden. |
| „Gesendet ✓“ | ersetzt 2 s lang die Zeile „als Name“ | Die Zeile ist nur 296 px breit. Ein Ausblenden mit Übergang entfällt. |
| Lostippen bei zugeklappter Spalte | öffnet sie nur für diese Sitzung | Der Knopf speichert nur, was der Kunde bewusst einstellt. |
| E-Mail-Prüfung im Server | `FILTER_VALIDATE_EMAIL` | Das lehnt Adressen mit Umlauten vor dem @ ab. Der Kunde sieht die Meldung und gibt eine andere Adresse ein. |
| Rate-Limit in e2e | der Test setzt den Zähler vor jedem Test zurück | Die neuen Tests posten mehr als 20 Kommentare pro Lauf. Der Server ist unverändert. |
| Markerspur | entfällt | Der Regler ist die einzige Linie. |

Nicht gebaut, wie in der Spec: Dauer-Marker (nach dem ersten Kunden-Review), Loop, Emoji, Zeichnen, Versionsvergleich.

## Vor dem Deploy

1. Datenschutztext freigeben und auf maxlamm.de veröffentlichen (Entwurf unten). Erst danach deployen.
2. Datenbank sichern: `review-data/review-bunny.sqlite.vor-layout-<Datum>` auf dem Server.
3. Max gibt den Merge frei: `review-layout` nach `main`.
4. `./deploy.sh`.
5. Einmal `/admin` aufrufen. Die Migration legt `comments.email` an.
6. Auf der Live-Seite prüfen: ein Review öffnen, kommentieren, Popup, Timecode-Eingabe, Burger-Menü.
7. Nach `origin` pushen.

Ein Kunde, der die Seite beim Deploy schon offen hat, bekommt beim Senden die Meldung „E-Mail fehlt oder ist ungültig“. Nach dem Neuladen läuft alles.

## Handabnahme durch Max

Die Tests laufen nur in Chrome. Diese Punkte lassen sich nur von Hand prüfen:

- [ ] Safari am Mac: Video startet (Poster), Vollbild, Timecode-Sprung, Popup, Spalte aus und ein.
- [ ] iPhone hochkant: Textfeld mit Tastatur. Bleibt das Textfeld sichtbar? Wenn die Tastatur es verdeckt, folgt die Höhe über `visualViewport` (noch nicht gebaut, siehe Spec).
- [ ] iPhone quer und ein 9:16-Video.
- [ ] iPhone: Namen und E-Mail ergänzt der Browser automatisch. Enter sendet.
- [ ] Resolve: ein per Timecode angesprungener Frame gegen den EDL-Marker. Höchstens 1 Frame Abweichung. Mit einem 23,976-Video prüfen, nicht nur mit 25 fps.
- [ ] Admin: Der Name eines Kommentars ist ein `mailto:`-Link. Die EDL enthält keine E-Mail.
- [ ] Ein Kunde mit gespeichertem Namen, aber ohne E-Mail, sieht das Popup einmal.

## Entwurf Datenschutz

Nur ein Entwurf. Die rechtliche Bewertung und die Stellen in eckigen Klammern prüft Max oder ein Anwalt.

> **Kommentare im Review-Tool (review.maxlamm.de)**
>
> Wenn du ein Video im Review-Tool kommentierst, speichere ich deinen Namen, deine E-Mail-Adresse, deinen Kommentar, die Stelle im Video und den Zeitpunkt des Kommentars.
>
> Zweck: Ich ordne dein Feedback dir zu und kann bei Rückfragen auf deine E-Mail antworten.
>
> Wer sieht was: Deinen Namen und deinen Kommentar sehen alle Personen, die den Review-Link haben. Deine E-Mail-Adresse sehe nur ich.
>
> Speicherung im Browser: Dein Browser merkt sich Name und E-Mail-Adresse (Local Storage), damit du sie nicht bei jedem Kommentar neu eingeben musst. Du kannst sie über das Menü ändern oder die Website-Daten in deinem Browser löschen.
>
> Speicherdauer: Die Angaben bleiben, solange das Review besteht. Wenn ich ein Review lösche, liegt es zunächst im Papierkorb. Spätestens nach 30 Tagen wird es samt Kommentaren und E-Mail-Adressen endgültig gelöscht. Ich kann einzelne Kommentare auch früher löschen.
>
> Rechtsgrundlage: [bitte prüfen: Art. 6 Abs. 1 lit. b DSGVO, Durchführung des Auftrags, oder lit. f, berechtigtes Interesse an der Zuordnung von Feedback]
>
> Empfänger und Hosting: [bitte prüfen: Der Abschnitt zu Uberspace (Server) und Bunny (Videos) steht schon im Text und braucht keine Änderung, oder er muss um das Review-Tool ergänzt werden.]

## Bekannte kleine Mängel

- `.comment.is-flash` nutzt einen 2 px Linksrand in Accent. Die Brand-Regel erlaubt höchstens 1 px. Das war schon vor diesem Umbau so.
- Im README sagt „Grenzen“ noch, jeder mit Link dürfe abhaken. Seit Phase 4 darf es nur der Admin.
- Das Popup hat keine Fokusfalle. Tab verlässt es.
- Der Fokus auf das Timecode-Feld pausiert das Video auch dann, wenn er per Tab dorthin kommt.
- Das × im Popup hat keinen eigenen Test. Esc ist getestet.
