# Projekte, Versionen und Admin im Transfer-Look: Design

Stand: 2026-10-31, im Brainstorming mit Max abgestimmt.

**Fertig heißt:** Max legt ein Kundenprojekt mit mehreren Videos an, lädt eine zweite Version eines Videos hoch und schickt einen Projekt-Link. Der Kunde sieht alle Videos, kommentiert die neueste Version und kann zu v1 zurückschalten.

**Zieldatum:** kein festes Datum. Max will alles in einer Lieferung, nicht in Phasen.

## Warum

Max will im Admin mehr das Gefühl von frame.io. Heute fehlt die Übersicht: Jedes Review ist ein einzelnes Video in einer langen Tabelle, und das Anlegeformular nimmt den oberen Teil der Seite ein. Kundenjobs mit mehreren Videos sind häufig, einzelne Uploads gibt es aber auch immer wieder. Neue Schnittfassungen landen heute als neues Review mit neuem Link.

Vorbild für Aufbau und Bedienung ist der Admin von Transfer (`~/Code/transfer`): Kopfzeile mit Titel und Button-Reihe, Auswahlleiste mit Icon-Aktionen und Tooltip, Umschalter Liste/Kacheln, Mehrfachauswahl, Upload-Leiste unten rechts, Drop-Fläche, Papierkorb.

## Begriffe

Ein Name pro Sache, in Oberfläche, Code und Datenbank:

| Begriff | Bedeutung |
|---|---|
| **Projekt** | Sammlung von Videos für einen Kunden. Hat einen eigenen Link, Passwort und Download-Einstellung. |
| **Video** | Ein Stapel aus Versionen mit einem Titel und einem festen Link. Liegt in einem Projekt oder einzeln. |
| **Version** | Eine hochgeladene Datei bei Bunny (v1, v2, …). Kommentare, Framerate und EDL gehören zur Version. |
| **Einzelnes Video** | Ein Video ohne Projekt. |

Heute heißt die Tabelle für ein einzelnes Review `projects`. Nach dem Umbau darf `project` im Code nur noch das Projekt im Sinne der Tabelle oben meinen. Die Umbenennung gehört zum Umbau (siehe „Datenmodell").

## Ziele

1. Projekte mit mehreren Videos, plus einzelne Videos ohne Projekt.
2. Versionen pro Video. Eine neue Version legt sich auf den Stapel und ersetzt nichts.
3. Admin im Transfer-Look: Kacheln und Liste, Icon-Aktionen mit Tooltip, Mehrfachauswahl, Modals statt Formular.
4. Kundenseite für Projekte, Versionswahl im Player.
5. Papierkorb.
6. Dateien per Drag & Drop hochladen.

## Nicht-Ziele

- Kacheln per Drag & Drop auf ein Projekt ziehen. Verschieben läuft über die Auswahlleiste.
- Sortieren per Hand. Die Reihenfolge ist fest (siehe unten).
- Benachrichtigungen bei neuen Kommentaren.
- Unterschiedliche Passwörter pro Video innerhalb eines Projekts.
- Ordner in Ordnern. Projekte sind eine Ebene.

## Anti-Ziele

Diese Punkte machen den Umbau zum Fehlschlag, auch wenn alles andere läuft:

- Ein Video, das im Papierkorb liegt, ist für den Kunden noch erreichbar.
- Ein Einzel-Link lässt den Kunden die anderen Videos des Projekts sehen.
- Ein Drop auf eine Videokachel überschreibt oder versioniert ein Video aus Versehen.

## Admin

### Startseite „Reviews"

- Kopfzeile wie Transfer: links der Seitentitel „Reviews", rechts die Buttons „Neues Projekt" (Ghost) und „Video hochladen" (Hauptbutton, rot).
- Darunter die Auswahlleiste wie in Transfer: links „N ausgewählt" und Icon-Aktionen mit Tooltip (`data-tip`), rechts „Auswahl aufheben" und der Umschalter Liste/Kacheln. Die gewählte Ansicht merkt sich der Browser (`localStorage`, wie `transfer-layout`).
- Zwei Abschnitte: „Projekte" oben, „Einzelne Videos" darunter. Ein leerer Abschnitt fällt weg.
- Navigation oben: „Reviews", „Papierkorb", „Abmelden".

**Projektkachel:** die Vorschaubilder der ersten vier Videos, Titel, Zahl der Videos, Zahl der offenen Kommentare.

**Videokachel:** Vorschaubild der aktuellen Version, Titel, Versionsnummer (ab v2 sichtbar), Datum der aktuellen Version, rotes Badge mit offenen Kommentaren der aktuellen Version. Während Upload oder Verarbeitung zeigt die Kachel den Status statt des Vorschaubilds („Upload offen", „wird verarbeitet …", „Fehler").

**Listenansicht:** dieselben Daten als Zeilen, wie die Listenansicht in Transfer.

**Reihenfolge:** Projekte nach letzter Änderung (neueste Version eines enthaltenen Videos), einzelne Videos und Videos im Projekt nach Datum der aktuellen Version, jeweils neueste zuerst.

### Projektseite

- Klick auf eine Projektkachel öffnet das Projekt. Die Adresse ändert sich (Hash-Route wie Transfer), damit Zurück im Browser funktioniert.
- Oben ein Brotkrumen-Pfad „Reviews / <Projekttitel>".
- Rechts die Buttons „Projekt-Link kopieren", „Projekt bearbeiten", „Video hochladen".
- Darunter Auswahlleiste und Videos als Kacheln oder Liste wie auf der Startseite.

### Aktionen

Aktionen in der Auswahlleiste und als Icon-Buttons an der Zeile, jeweils mit Tooltip. Bei mehreren ausgewählten Elementen bleiben nur Aktionen, die für mehrere Elemente Sinn ergeben.

| Aktion | Video | Projekt | Mehrfachauswahl |
|---|---|---|---|
| Link kopieren | ja | ja | nein |
| Ansehen (Kundenseite in neuem Tab) | ja | ja | nein |
| Bearbeiten | ja | ja | nein |
| Neue Version hochladen | ja | nein | nein |
| Upload fortsetzen (nur bei offenem Upload) | ja | nein | nein |
| EDL (aktuelle Version) | ja | nein | nein |
| Verschieben (in ein Projekt oder heraus) | ja | nein | ja, nur Videos |
| In den Papierkorb | ja | ja | ja |

Die Icons kommen aus dem Icon-Satz von Transfer (`ICONS` in `transfer/server/assets/admin.js`). Fehlende Icons (zum Beispiel „Neue Version") zeichnet der Builder im selben Stil: 24er-Viewbox, Strich 1.6, keine Füllung.

### Modal „Video hochladen"

- Felder: Datei (mehrere erlaubt), Titel, Ziel, Download, Passwort.
- Ziel: „Einzelnes Video" oder ein Projekt aus einer Auswahlliste. Vorausgewählt ist der Ort, an dem Max gerade ist.
- Bei mehreren Dateien fällt das Titelfeld weg. Der Titel kommt aus dem Dateinamen ohne Endung.
- Ziel einzeln: Download (4 Stufen wie heute) und Passwort wie heute.
- Ziel Projekt: nur der Schalter „Kein Download für dieses Video". Passwort und Download kommen vom Projekt.
- Nach dem Start schließt sich das Modal. Der Fortschritt läuft in einer Upload-Leiste unten rechts wie in Transfer (`.queue`). Max kann währenddessen weiterarbeiten.
- Bricht ein Upload ab, steht das Video auf „Upload offen". „Upload fortsetzen" mit derselben Datei macht an der alten Stelle weiter (TUS-Fingerprint wie heute).

### Modal „Neue Version hochladen"

- Felder: nur die Datei. Titel und Einstellungen bleiben beim Video.
- Die neue Version wird sofort zur aktuellen Version, auch während Upload und Verarbeitung. Bis sie fertig ist, zeigt der Video-Link die Verarbeitungsseite. *Builder-Entscheidung, siehe offene Punkte: alternativ zeigt der Link bis dahin die vorige Version.*

### Modal „Neues Projekt" und „Projekt bearbeiten"

- Felder: Titel, Download (4 Stufen), Passwort (wie heute: behalten, neu setzen, entfernen).
- Ein geändertes Passwort meldet alle Kunden des Projekts ab, auch auf den Einzel-Links der Videos darin.

### Modal „Video bearbeiten"

- Felder: Titel. Im Projekt: Schalter „Kein Download für dieses Video". Einzeln: Download und Passwort wie heute.
- Darunter die Liste der Versionen mit Datum, Status und Zahl der Kommentare. Pro Version: Framerate nachtragen (wie heute, wenn Bunny keine geliefert hat), EDL, In den Papierkorb.
- Die letzte verbleibende Version lässt sich nicht einzeln löschen. Dafür kommt das ganze Video in den Papierkorb.

### Verschieben

- Ein einzelnes Video in ein Projekt: Ab da gelten Passwort und Download des Projekts. Das eigene Passwort des Videos fällt weg. Hatte das Video ein Passwort, warnt der Dialog vorher.
- Ein Video aus einem Projekt heraus: Es wird ein einzelnes Video ohne Passwort, mit der Download-Einstellung des Projekts (oder „Kein Download", wenn der Schalter aktiv war). Der Dialog sagt das vorher.
- Der Video-Link bleibt beim Verschieben gleich.

### Drag & Drop

- Dateien aus dem Finder auf die Seite ziehen zeigt die Drop-Fläche wie Transfer („Loslassen zum Hochladen").
- Auf der Startseite landen die Dateien als einzelne Videos, auf einer Projektseite im Projekt. Einstellungen: Standardwerte (einzeln: kein Download, kein Passwort, im Projekt: erbt).
- Der Drop öffnet kein Modal, er startet den Upload direkt in der Upload-Leiste.
- Ein Drop erzeugt nie eine neue Version, auch nicht über einer Videokachel.

### Papierkorb

Nach dem Vorbild von Transfer (`trashed_at`, `TRASH_DAYS`, `cron.php`):

- „In den Papierkorb" setzt einen Zeitstempel. Bunny-Videos bleiben vorerst erhalten.
- Ein Projekt im Papierkorb nimmt seine Videos mit, wie ein Ordner in Transfer: Nur das Projekt bekommt `trashed_at`, seine Videos sind über das Projekt versteckt. Der Papierkorb zeigt das Projekt als einen Eintrag. Wiederherstellen holt das Projekt mit diesen Videos zurück. Videos, die Max vorher schon einzeln in den Papierkorb gelegt hat, haben ein eigenes `trashed_at` und bleiben im Papierkorb. *(Entscheidung Claude)*
- Projekte, Videos und einzelne Versionen können im Papierkorb liegen.
- Die Seite „Papierkorb" listet alles mit Datum und dem Tag der endgültigen Löschung. Aktionen: Wiederherstellen, Endgültig löschen, „Papierkorb leeren".
- Wiederherstellen eines Videos, dessen Projekt nicht mehr existiert oder selbst im Papierkorb liegt, macht es zu einem einzelnen Video.
- Endgültig löschen entfernt die Zeilen samt Kommentaren und löscht die Bunny-Videos.
- Ein nächtlicher Cronjob (`server/cron.php`, nur CLI) löscht alles, was länger als `TRASH_DAYS` (Standard 30) im Papierkorb liegt.
- Alles im Papierkorb ist für Kunden sofort nicht mehr erreichbar (404 wie ein gelöschtes Review). Eine Version im Papierkorb fehlt in der Versionswahl.

## Kundenseite

### Projekt-Link `/p/<slug>`

- Projekttitel, Zahl der Videos, Datum der letzten Änderung.
- Alle Videos als Kacheln: Vorschaubild, Titel, aktuelle Versionsnummer, Zahl der Kommentare.
- Videos, die noch hochladen oder verarbeiten, erscheinen nicht oder als „in Arbeit". *Builder-Entscheidung.*
- Klick auf eine Kachel öffnet den Player für dieses Video, mit Rückweg zum Projekt.
- Hat das Projekt ein Passwort, kommt vorher die Passwortseite wie heute. Das Entsperren gilt für alle Videos des Projekts.

### Video-Link `/r/<slug>`

- Der Player wie heute: Markerleiste, Kommentare, Composer, Download.
- Neu: ein Menü für die Version. Es fängt immer mit der aktuellen Version an. Ältere Versionen zeigen ihre eigenen Kommentare, der Kunde kann dort weiter kommentieren.
- Download gibt es nur für die aktuelle Version (Entscheidung Max). Auf einer älteren Version fehlt der Download-Button, und der Download-Endpunkt liefert nur die aktuelle Version aus.
- Neu: Kommt der Kunde über den Projekt-Link, steht oben ein Rückweg zum Projekt. Über den Einzel-Link fehlt der Rückweg, und nichts auf der Seite verrät die anderen Videos des Projekts.
- Der Link zeigt immer auf die aktuelle Version. Eine ältere Version hat eine eigene Adresse (zum Beispiel `?v=1`), damit Neuladen auf derselben Version bleibt.
- Video im Projekt: Passwort vom Projekt. Download vom Projekt, außer der Schalter „Kein Download für dieses Video" ist aktiv.

Ob der Rückweg über eine eigene Route (`/p/<projekt>/<video>`) oder über einen Parameter läuft, entscheidet der Builder. Bedingung: Der Einzel-Link `/r/<slug>` darf den Projekt-Slug nie ausliefern.

## Datenmodell

Vorschlag, Details beim Builder:

- `projects`: id, slug, title, download, password_hash, password_version, created_at, trashed_at.
- `videos`: id, slug, title, project_id (NULL = einzeln), download (nur einzeln genutzt), no_download (nur im Projekt genutzt), password_hash und password_version (nur einzeln genutzt), created_at, trashed_at.
- `versions`: id, video_id, number, bunny_guid, video_status, original_ext, fps, start_tc, view_count, last_viewed_at, created_at, trashed_at.
- `comments`: wie heute, aber `version_id` statt `project_id`.

### Bestehende Daten

Alle heutigen Reviews sind Testdaten (Aussage Max, 2026-10-31). Es gibt keine Datenmigration. Findet der Server beim Start das alte Schema, benennt er die alten Tabellen in `legacy_projects` und `legacy_comments` um und legt das neue Schema leer an. Alte Links liefern danach 404. Die alten Bunny-Videos bleiben in der Library liegen, Max löscht sie bei Bedarf von Hand.

## Zahlen

*(Entscheidung Claude)*

- Alle Kommentarzahlen (Badge an der Videokachel, offene Kommentare an der Projektkachel, Zahl auf der Kunden-Projektseite) zählen nur die aktuelle Version. Alte Versionen sind abgeschlossen.
- Aufrufe zählen weiter pro Version (`view_count`, `last_viewed_at`). Die Listenansicht und das Modal „Video bearbeiten" zeigen die Summe pro Video und den letzten Aufruf, wie heute. Die Liste der Versionen zeigt die Aufrufe pro Version.
- Ein Aufruf der Kunden-Projektseite `/p/<slug>` zählt nicht. Es zählt nur der Player, mit denselben Ausnahmen wie heute (Admin, Link-Vorschau).

## Vorschaubilder

Bunny erzeugt pro Video ein `thumbnail.jpg` im CDN. Die Library nutzt Token-Authentifizierung, deshalb braucht das Bild eine signierte URL (`bunny_signed_file`). Die Admin-Liste und die Projektseite liefern diese URLs mit. Die CSP (`csp_header()`) erlaubt das CDN für `img-src` schon. Sie steht aber noch auf `CSP_REPORT_ONLY = true`. Daran ändert der Umbau nichts.

## Rahmen

- Stack bleibt: PHP 8.3, SQLite, Bunny Stream, kein Build-Step, Vanilla JS.
- Gemeinsame `base.css` aus `~/Code/tools/maxlamm-ui`, verteilt über `sync.sh`. Komponenten, die Transfer und Review beide brauchen (Auswahlleiste, `ibtn` mit Tooltip, Kacheln, Upload-Leiste, Drop-Fläche, Dialog), kommen nach `base.css` in `maxlamm-ui`. *(Entscheidung Claude)* Transfer bleibt in diesem Umbau unberührt: Seine eigenen Regeln in `style.css` laden nach `base.css` und gelten weiter. Die Regeln dort zu entfernen ist ein Folgeschritt in Transfer. Vor dem Sync prüft der Builder, dass die neuen Klassen in Transfer und obsidian-share-my-note nichts verändern (eindeutige Klassennamen oder gleiche Werte). Die Regeln aus dem Skill `maxlamm-brand` gelten.
- Kein neuer Drittserver in der Kundenansicht. Die CSP bleibt so streng wie heute.
- TOTP-Login, Rate-Limits (IPv6 pro /64) und CSRF gelten für alle neuen Endpunkte.
- Tests: `tests/unit.php` und `tests/smoke.sh` gegen den Fake-Bunny decken die neuen Endpunkte ab. Der Fake-Bunny braucht dafür eventuell ein Vorschaubild.
- Deploy wie bisher über `deploy.sh`. Neu ist der Cronjob auf dem Uberspace (eine Zeile `crontab`, wie bei Transfer), die README beschreibt ihn.

## Beim Builder

- Struktur der Endpunkte und Routen im Admin und für die Kundenseite.
- Aufteilung von `admin.js` in mehrere Dateien, falls die Datei zu groß wird.
- Ob ein Kunde ein Video im Projekt als „neu" markiert sieht.
- Verhalten des Video-Links während eine neue Version verarbeitet (siehe oben).
- Wie die Projektseite für Kunden Videos in Arbeit zeigt.
