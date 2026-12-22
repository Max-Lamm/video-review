# Video-Review

Video-Feedback mit Timecode-Kommentaren. Die Videos liegen bei Bunny Stream, Seite und Kommentare auf dem Uberspace.

Der Kunde bekommt einen Link zu einem Projekt oder zu einem einzelnen Video. Er spielt das Video und tippt los. Das Video hält an, und der Kommentar bekommt die Stelle framegenau. Der Kunde braucht kein Konto und kein Abo.

Läuft unter <https://review.maxlamm.de>.

## Funktionen

**Für Kunden**

- Player zuerst: festes Fenster ohne Seitenscroll, ein Layout für 16:9 und 9:16.
- Kommentare an der Stelle im Video, als Marker unter dem Regler und als Liste in einer Spalte, die sich ausblenden lässt.
- Timecode als Anzeige und als Eingabe, Tastatursteuerung bis auf den einzelnen Frame.
- Auswahl der Videoqualität (Auto oder eine feste Stufe wie 1080p).
- Versionen (v1, v2, …) mit eigenen Kommentaren, Download nach Einstellung, optional Passwort.
- Erledigte Kommentare ein- oder ausblenden.

**Für den Admin**

- Projekte, Videos und Versionen, Upload direkt zu Bunny, Papierkorb.
- Kommentare als erledigt abhaken oder löschen.
- EDL-Export mit Markern für DaVinci Resolve.
- Resolve-Anbindung: aus Resolve rendern und direkt hochladen, Kommentare als Marker zurückholen.
- Login mit Passwort und optional einem zweiten Faktor (TOTP).

## Stack

PHP 8.3, SQLite, Bunny Stream, kein Build-Step. Die Seite spielt die
HLS-Playlist von Bunny im eigenen `<video>` ab (hls.js), nicht im Bunny-iframe.
Alle Video-URLs sind signiert und laufen ab. Die Kundenansicht kontaktiert nur
Bunny, sonst keinen Drittserver. Eine scharfe Content-Security-Policy kommt aus
`csp_header()` in `server/db.php`. Zum Testen neuer Quellen `CSP_REPORT_ONLY` in
`server/index.php` auf `true` setzen: Dann meldet der Browser Verstöße nur in der
Konsole. Der Browser-Test schlägt bei jedem CSP-Verstoß fehl.

Zwei JavaScript-Bibliotheken liegen als feste Dateien in `server/assets/vendor/`:

- `hls.light.min.js` aus hls.js 1.7.3
- `tus.min.js` aus tus-js-client 4.3.1

Schriften (Raleway, Work Sans) liegen als Variable-WOFF2 lokal.

## Aufbau

```
server/
  index.php            Front-Controller
  db.php               Schema, Verbindung, Helfer
  migrate.php          Schema-Stand erkennen, altes Format beiseitelegen
  model.php            Projekte, Videos, Versionen, Papierkorb
  auth.php             Session, CSRF, Rate-Limit, API-Tokens
  api.php              öffentliche Endpunkte
  admin.php            Admin-Endpunkte
  bunny.php            Bunny-API, TUS-Signatur, CDN-Token
  edl.php              EDL-Export, Timecode-Rechnung
  totp.php             Zweiter Faktor
  cron.php             Papierkorb leeren (nur CLI)
  token.php            API-Tokens anlegen, auflisten, sperren (nur CLI)
  views/               Seiten (admin.php, project.php, review.php, unlock.php, …)
  assets/              app.js, player.js, timecode.js, admin.js, admin-ui.js, admin-dialogs.js,
                       admin-upload.js, login.js, unlock.js, processing.js, style.css, base.css,
                       vendor/, Schriften, Logo
  .htaccess
  config.sample.php
  tests/               smoke.sh, unit.php, e2e.sh, e2e.js, fake_bunny.php, config.test.php, bunny_probe.php, fixtures/
resolve/               Resolve-Anbindung: Skripte, Module, install.sh, tests/
docs/                  Specs, Baupläne, Berichte
deploy.sh              Upload zum Server, Zugang aus deploy.env
deploy.env.sample      Vorlage für deploy.env (gitignoriert)
LICENSE                MIT
totp-secret.php        Schlüssel für den zweiten Faktor erzeugen
```

`server/config.php` existiert nur auf dem Server und lokal.

## Projekte, Videos, Versionen

Ein Name pro Sache, in Oberfläche, Code und Datenbank:

| Begriff | Bedeutung |
|---|---|
| **Projekt** | Sammlung von Videos für einen Kunden. Hat einen eigenen Link, Passwort und Download-Einstellung. |
| **Video** | Ein Stapel aus Versionen mit einem Titel und einem festen Link. Liegt in einem Projekt oder einzeln. |
| **Version** | Eine hochgeladene Datei bei Bunny (v1, v2, …). Kommentare, Framerate und EDL gehören zur Version. |
| **Einzelnes Video** | Ein Video ohne Projekt. |

Links:

- `/p/<slug>` ist die Kundenseite eines Projekts mit allen Videos. Der Kunde schaltet zwischen Kacheln (Standard) und Liste um, der Browser merkt sich die Wahl.
- `/p/<projekt-slug>/<video-slug>` öffnet ein Video aus dem Projekt, mit Rückweg zur Projektseite.
- `/r/<video-slug>` ist der Einzel-Link eines Videos. Er verrät den Projekt-Slug nie.

Eine neue Version legt sich auf den Stapel und ersetzt nichts. Der Kunde sieht
standardmäßig die aktuelle Version und kann in der Kopfleiste zu älteren wechseln.
Bei nur einer Version zeigt der Badge `v1` ohne Pfeil, bei mehreren öffnet er eine Auswahl.
Download gibt es nur für die aktuelle Version. Kommentarzahlen zählen nur die
aktuelle Version. Aufrufe zählen pro Version, die Projektseite zählt nicht.

Gelöschtes wandert in den Papierkorb und liefert Kunden sofort 404. Wiederherstellen
geht im Admin. Nach `TRASH_DAYS` (Standard 14) räumt der Cronjob es endgültig weg,
auch bei Bunny.

## Erster Start nach dem Umbau

Es gibt keine Datenmigration. Die alten Reviews waren Testdaten. Findet der Server
beim Start eine Datenbank im alten Format (ein Review pro Video, Tabelle `projects`
mit `bunny_guid`), benennt er `projects` und `comments` in `legacy_projects` und
`legacy_comments` um und legt das neue Schema leer an. Danach:

- Der Admin startet leer.
- Alte Links `/r/<slug>` liefern 404.
- Die alten Videos bleiben in der Bunny-Library liegen. Bei Bedarf dort von Hand löschen.
- Die `legacy_*`-Tabellen bleiben in der Datei, bis man sie selbst droppt.

Prüfen: `sqlite3 ~/review-data/review-bunny.sqlite '.tables'` zeigt `legacy_projects`,
`legacy_comments`, `projects`, `videos`, `versions` und `comments`.

Neue Spalten (zuletzt `comments.email`) legt der Server beim ersten Datenbankzugriff
selbst an. Die Login-Seite löst das nicht aus. Sichere die Datenbank deshalb vor dem Deploy.

## Cronjob (einmalig)

`crontab -e` auf dem Uberspace, eine Zeile:

```
23 4 * * * php /var/www/virtual/<user>/html/review/cron.php
```

Leert den Papierkorb nach `TRASH_DAYS` Tagen (in `config.php`, Standard 14) und
löscht die Videos dabei auch bei Bunny. Scheitert Bunny bei einer Version, bleibt
sie liegen und die nächste Nacht versucht es erneut. Per Browser ist `cron.php`
nicht aufrufbar.

Der Cronjob schreibt nur dann etwas, wenn Einträge im Papierkorb in 3 Tagen
endgültig gelöscht werden (`TRASH_WARN_DAYS` in `cron.php`). Jeder Eintrag steht
in genau einer Mail. Cron schickt
jede Ausgabe per Mail, wenn im Crontab `MAILTO=…` steht. Ohne Ausgabe kommt keine Mail.

## Server-Setup (einmalig)

```sh
uberspace web domain add review.maxlamm.de

mkdir -p /var/www/virtual/<user>/html/review
ln -s html/review /var/www/virtual/<user>/review.maxlamm.de

mkdir -p ~/review-data && chmod 700 ~/review-data

php -m | grep -i sqlite3      # muss "sqlite3" ausgeben
```

Danach einmal `./deploy.sh`, dann auf dem Server:

```sh
cd /var/www/virtual/<user>/html/review
cp config.sample.php config.php
chmod 600 config.php
```

In `config.php` eintragen:

- `ADMIN_PASSWORD_HASH`: `php -r 'echo password_hash("…", PASSWORD_DEFAULT), "\n";'`
- `SERVER_SECRET`: `openssl rand -hex 32`
- `DATA_DIR` / `DB_PATH`: **die ganze Zeile ersetzen**, nicht nur den Pfad einsetzen:

  ```php
  'DATA_DIR' => '/home/<user>/review-data',
  'DB_PATH'  => '/home/<user>/review-data/review-bunny.sqlite',
  ```

  `config.sample.php` liefert hier standardmäßig `dirname(__DIR__) . '/review-data'`
  aus. Das ist der lokale Entwicklungswert. Auf dem Server ergibt er
  `/var/www/virtual/<user>/html/review-data`, also einen Pfad **innerhalb** von
  `html/`. Wer die Formel stehen lässt und nur den Pfad dahinter ändert, erzeugt
  genau diesen Fehler. Das ist schon passiert, deshalb steht es hier so ausführlich.

Die Datenbank gehört **außerhalb** des DocumentRoots. Apache liefert jede real
existierende Datei darunter aus, bevor Rewrite-Regeln greifen. Eine SQLite-Datei
im DocumentRoot wäre öffentlich herunterladbar. Zum Gegenprüfen nach dem Eintragen:

```sh
php -r "var_dump((require 'config.php')['DB_PATH']);"
# muss /home/<user>/review-data/review-bunny.sqlite ausgeben, nichts mit /html/ darin
```

## Bunny einrichten (einmalig)

1. Stream-Library anlegen.
2. Encoding: „MP4 Fallback" und „Keep Original Files" einschalten. Das muss vor dem ersten Upload passieren.
3. Security: „Token Authentication" einschalten. Keine „Allowed Referrers" setzen. Die Review-Seite sendet keinen Referrer.
4. Edge Rule für den Download-Dateinamen anlegen. Die Pull-Zone der Library fehlt in der CDN-Liste. Sie ist nur über Stream → Library → API → Feld „Pull Zone" → „Manage" erreichbar. Dort unter „Edge Rules":
   - Action: „Set Response Header", Header `Content-Disposition`, Wert `attachment; filename="%{Query.dl}"`
   - Condition: „Query String", „Match Any", `*dl=*`

   Ohne diese Rule spielt der Browser den Download im Tab ab, und das Original kommt als `original` ohne Endung an.
5. Library-ID, API-Key, CDN-Hostname und Token-Key in `config.php` eintragen (siehe `config.sample.php`).
6. Probe laufen lassen: `php server/tests/bunny_probe.php <config-datei> <guid-eines-testvideos>`.

## Videos bereitstellen

Im Admin sitzt die Upload-Warteschlange unten rechts. Dateien lassen sich hineinziehen oder
auswählen, mehrere auf einmal. Jede Datei wird ein neues Video, im aktuellen
Projekt oder als einzelnes Video auf der Startseite. Ein Drop erzeugt nie eine
neue Version. Eine neue Version kommt über „Neue Version hochladen" am Video.

Der Server legt das Video bei Bunny an und gibt dem Browser eine Upload-Signatur
(24 Stunden gültig). Der Browser lädt per TUS direkt zu Bunny hoch. Die Datei
läuft nie über den Uberspace.

Bricht der Upload ab, steht die Version auf „Upload offen". „Upload fortsetzen"
mit derselben Datei macht an der alten Stelle weiter. Danach encodet Bunny,
der Admin zeigt „Wird verarbeitet …" und fragt alle 15 Sekunden nach. Bei
„Bereit" erscheint der Link zum Kopieren.

Download-Optionen pro Projekt, einzelnes Video oder Video: kein Download,
Ansichtskopie (MP4 bis 1080p), Originaldatei oder beides. Ein Video im Projekt
übernimmt den Download des Projekts („Wie Projekt") oder hat eine eigene Wahl
(Spalte `download_override`, seit Phase 4). Bei „beides" öffnet der
Knopf „Download" ein Menü, und der Kunde wählt MP4 oder Original
(`/download?file=mp4|original`). Der Download-Knopf leitet auf eine signierte
Bunny-URL weiter, die 10 Minuten gilt.

Video-URLs im Player gelten 6 Stunden (`VIDEO_URL_TTL`). Läuft eine URL ab,
während die Seite offen ist, holt der Player still eine neue.

## Videoqualität

Rechts in der Bedienzeile sitzt das Menü „Auto“ mit den Stufen aus der
HLS-Playlist von Bunny. Hat ein Video nur eine Stufe, fehlt das Menü. Die
Stufen heißen nach der kurzen Bildseite wie bei Bunny, Hochkant 1080 × 1920
ist also 1080p. Bei „Auto“ zeigt der Eintrag die Stufe, die gerade läuft.

Die Wahl gilt für den Browser (`mgr_quality`), nicht für ein Video. Hat ein
Video die gewählte Stufe nicht, läuft es auf Auto. Die Wahl bleibt trotzdem
gespeichert.

Chrome und Firefox schalten über hls.js im laufenden Video um. Safari spielt
HLS selbst und kennt keine Stufen. Dort liest die Seite die Master-Playlist
und lädt bei einer festen Stufe deren Playlist (`1080p/video.m3u8`) direkt, an
derselben Stelle. Die Stufe liegt unter demselben Verzeichnis-Token. Hat die
Playlist eine eigene Tonspur (`#EXT-X-MEDIA`), bietet Safari keine Auswahl
an, sonst liefe die Stufe ohne Ton. Im Vollbild am iPhone übernimmt Apples
Player, dort gibt es kein Menü.

## Kommentieren

Die Seite ist ein festes Fenster ohne Seitenscroll. Links liegt das Video,
darunter die Leiste mit Regler, Markern und Bedienzeile. Rechts liegt die
Kommentarspalte (320 px) mit dem Textfeld unten. Der Knopf oben rechts blendet
die Spalte aus, der Zustand bleibt im Browser (`mgr_side_closed`). Wer bei
geschlossener Spalte lostippt, öffnet sie für diese Sitzung. Am Handy steht
alles untereinander und die Spalte lässt sich dort nicht ausblenden. Ein
Layout deckt 16:9 und 9:16 ab, das Video füllt die Bühne mit `object-fit: contain`.

Der Chip unter dem Textfeld zeigt die laufende Position. Der erste Tastendruck
hält das Video an und friert ihn ein. Das × macht daraus einen allgemeinen
Kommentar ohne Zeitstempel. Enter sendet, Shift+Enter macht eine neue Zeile
(am Handy sendet Enter immer). Nach dem Senden läuft das Video nur weiter, wenn
es vor dem Tippen lief. Die Stelle wird auf einen vollen Frame gerundet. Stellt der
Browser einen Entwurf nach Neuladen wieder her, ist die alte Stelle unbekannt und der
Chip zeigt „Allgemein“.

Beim ersten Senden fragt ein Popup nach Name und E-Mail. Beides ist Pflicht,
der Server prüft bei der E-Mail nur das Format. Beides liegt im Browser
(`mgr_name`, `mgr_email`). „Name und E-Mail ändern“ im Burger-Menü ändert sie,
die Änderung gilt nur für neue Kommentare. Die E-Mail sieht nur der Admin:
Auf der Review-Seite ist der Name dann ein `mailto:`-Link. Sie steht weder in
der API-Antwort für Kunden noch in der EDL. Kommentare vor der Umstellung haben
keine E-Mail.

Der Timecode in der Mitte der Bedienzeile ist auch ein Eingabefeld. Er läuft
Non-Drop-Frame und beginnt beim Start-Timecode der Version, wie die EDL.
Lädt das Resolve-Skript die Version hoch, ist das der Start der Timeline (oder
des In-Punkts). Sonst beginnt er bei `01:00:00:00`. Ohne
Framerate zeigt die Seite `M:SS`. Erlaubt sind `01:00:24:12` (nur mit
Framerate), `0:31` und `12` (Sekunden ab Videostart). Enter springt ohne
Autoplay. Ein ungültiger Wert oder eine Position hinter dem Ende färbt den
Rahmen rot und springt nicht. Die Rechnung steht in `assets/timecode.js` und
spiegelt `edl.php`.

Ein Klick auf eine Kommentarkarte springt zur Stelle, ohne Autoplay. Der Knopf
„Erledigte ausblenden“ über der Liste blendet abgehakte Kommentare aus, der Zustand
bleibt im Browser (`mgr_hide_done`). Der eingeloggte Admin hakt Kommentare ab und
löscht sie mit Rückfrage. Die Marker
sitzen direkt unter dem Regler: ein Kreis mit der Initiale in der Farbe der
Person. Beim Hover zeigt eine Sprechblase Timecode, Name und Textanfang. Auf
Touch-Geräten zeigt der erste Tipp die Sprechblase, der zweite springt. Das
Vollbild nimmt Video, Leiste und Marker mit. Nur dort liegt die Leiste über dem
Bild und blendet sich bei Wiedergabe nach 2,5 s aus.

Tastatur:

| Taste | Wirkung |
|---|---|
| Leertaste | Abspielen oder anhalten |
| Pfeil links, rechts | 1 s zurück oder vor |
| Shift + Pfeil links, rechts | 1 Frame zurück oder vor, das Video hält an. Ohne Framerate ist der Schritt 1/25 s. |
| Buchstabe oder Ziffer | Kommentar anfangen, das Video hält an |
| Enter im Textfeld | Kommentar senden |
| Enter im Timecode-Feld | Zur Stelle springen |

In Textfeldern und am Lautstärkeregler bleiben die Pfeiltasten beim Feld. Im
Vollbild startet Tippen keinen Kommentar, weil das Textfeld dort nicht sichtbar ist.

## Bearbeiten und EDL-Export

Im Admin öffnet „Bearbeiten“ die Einstellungen eines Projekts oder Videos:
Titel, Download und Passwort. Ein neues oder entferntes Passwort meldet alle
Kunden ab, die das alte Passwort eingegeben haben. Videos lassen sich über die
Auswahlleiste in ein anderes Projekt oder aus einem Projekt heraus verschieben.

Die Framerate kommt von Bunny und gehört zur Version. Wenn Bunny keine liefert,
zeigt der Dialog ein Feld dafür. Der Wert ist danach fest.

EDL in Resolve importieren:

1. Im Admin die EDL der Version herunterladen (Pfeil an der Version in „Bearbeiten“ am Video).
2. In Resolve die Timeline öffnen. Die EDL beginnt beim Start-Timecode der Version. Bei Uploads aus dem Browser ist das `01:00:00:00`. Startet die Timeline woanders, den Start-Timecode der Timeline anpassen.
3. *Timeline → Import → Timeline Markers from EDL* wählen und die Datei öffnen.

Offene Kommentare werden rote Marker, erledigte grüne. Kommentare ohne Timecode fehlen. Mehrere Kommentare auf demselben Frame werden ein Marker, weil Resolve pro Frame nur einen behält. Der Timecode zählt immer Non-Drop-Frame.

Einfacher geht es mit dem Skript „Review Marker holen“ (siehe „Resolve-Anbindung“). Das Skript kennt den Start-Timecode der Version und braucht keine EDL.

## Resolve-Anbindung

Zwei Skripte im Menü *Workspace → Scripts* von Resolve Studio. Spec: `docs/specs/2026-12-10-resolve-anbindung-design.md`.

- **Review hochladen** rendert die aktuelle Timeline mit einem Render-Preset in einen Temp-Ordner und lädt die Datei zu Review. Ziel ist eine neue Version, ein neues Video in einem Projekt, ein neues Video in einem neuen Projekt oder ein Einzelnes Video. Framerate und Start-Timecode der Timeline gehen mit. Das Skript merkt sich, welche Timeline zu welchem Video gehört und welches Resolve-Projekt zu welchem Review-Projekt.
- **Review Marker holen** gleicht die Marker der aktuellen Timeline mit Review ab. Der Knopf „Abgleichen“ sendet zuerst den Erledigt-Status und setzt dann die Kommentare einer Version als Marker. Offen rot, erledigt grün. Das Skript löscht nur Marker, die es selbst gesetzt hat (customData fängt mit `review:` an). Liegt auf einem Frame schon ein eigener Marker, rückt der Review-Marker einen Frame weiter.

**Erledigt-Status aus Resolve**

Einen Review-Marker auf Grün (*Green*) stellen, dann „Review Marker holen“ öffnen und „Abgleichen“ klicken. Das Fenster zeigt vorher, wie viele Kommentare sich ändern.

- Rot auf Grün setzt alle Kommentare des Markers auf erledigt, Grün auf Rot öffnet sie wieder.
- Das Skript sendet nur Marker, deren Farbe sich seit dem letzten Holen geändert hat. Haken aus dem Browser bleiben erhalten.
- Andere Farben und gelöschte Marker ändern nichts in Review. Der Abgleich setzt diese Marker neu.
- Mehrere Kommentare auf einem Frame teilen sich einen Marker. Einzeln abhaken geht dort nur im Browser, ebenso bei Kommentaren ohne Timecode.
- Scheitert das Senden, bleiben alle Marker unverändert.

**Einrichten**

1. Ein Token anlegen und direkt ins Schlüsselbund leiten (siehe „API-Token“):
   `security add-generic-password -U -s review.maxlamm.de -a resolve -w "$(ssh <server> php <pfad>/token.php create 'Resolve Mac')"`
2. `./resolve/install.sh` ausführen. Module landen in `~/Library/Application Support/review-resolve/lib/`, Skripte in `…/DaVinci Resolve/Fusion/Scripts/Utility/`.
3. Resolve neu starten.

Für einen lokalen Server die Adresse in `~/Library/Application Support/review-resolve/config.json` setzen: `{"base_url": "http://localhost:8080"}`.

**Fehlerfälle**

- Rendern scheitert oder wird abgebrochen: In Review entsteht nichts, der Temp-Ordner ist weg.
- Upload scheitert: Die Datei bleibt unter `~/Library/Caches/review-resolve/`. Der nächste Start von „Review hochladen“ auf derselben Timeline bietet „Fortsetzen“ an. „Verwerfen“ lässt die Version in Review auf „wird hochgeladen“ stehen, sie gehört dann in den Papierkorb.
- Drop-Frame-Timelines laden hoch, aber ohne Framerate und Start-Timecode. Marker gehen dafür nicht.
- „Review Marker holen“ bricht ab, wenn die Framerate der Timeline nicht zur Version passt.

**Tests:** `python3 -m unittest discover -s resolve/tests`. Die API-Tests starten eigene Server auf 8380 und 8391 mit dem Fake-Bunny. Die Skripte selbst laufen nur in Resolve, Handabnahme siehe Bauplan Task 11.

Die Aufrufzahl zählt jeden Aufruf des fertigen Players, pro Version. Aufrufe des Admins, Link-Vorschauen (WhatsApp, iMessage, Slack) und die Passwortseite zählen nicht, ebenso Abrufe ohne Browser (curl, HEAD).

## API-Token

Skripte ohne Browser (die Resolve-Anbindung) nutzen die Admin-API mit einem Token statt mit Login. Ein Token darf alles, was der Admin darf. Die Datenbank speichert nur den SHA-256-Hash.

Auf dem Server im Ordner der Anwendung:

```bash
php token.php create "Resolve Mac"   # gibt nur das Token aus, einmalig
php token.php list                   # Id, Name, Anlage, letzte Nutzung, Status
php token.php revoke <id>            # sperren
```

Das Skript schickt das Token als `Authorization: Bearer rvw_…`. Mit Token gilt die CSRF-Prüfung als erfüllt, eine Session entsteht nicht. Nach 20 falschen Tokens pro Stunde und IP antwortet der Server mit 429, auch auf ein richtiges Token. Die `.htaccess` reicht den Header `Authorization` an PHP weiter, sonst kommt er unter PHP-FPM nicht an.

## Zweiter Faktor (optional)

Mit `TOTP_SECRET` in `config.php` verlangt der Admin-Login zusätzlich einen
6-stelligen Code aus einer Authenticator-App (RFC 6238, 30 Sekunden). Jeder
Code gilt nur einmal. Gleicher Code wie bei Transfer.

1. Lokal `php totp-secret.php` ausführen, im eigenen Terminal.
2. Den Schlüssel in die App eintragen. In Apple Passwörter: Eintrag für
   review.maxlamm.de → Bestätigungscode einrichten → Schlüssel eingeben.
3. Auf dem Server `TOTP_SECRET` in `config.php` setzen, vor der letzten Zeile `];`.
4. Ab- und wieder anmelden.

Ohne App kein Login. Dann per SSH `TOTP_SECRET` in `config.php` leeren.

## Deploy

Der Zugang zum Server steht in `deploy.env` (gitignoriert). Einmalig anlegen:

```sh
cp deploy.env.sample deploy.env   # REVIEW_HOST und REVIEW_TARGET eintragen
```

```sh
./deploy.sh --dry-run    # zeigen, was passieren würde
./deploy.sh
```

`--exclude config.php` ist nicht optional. Das Skript kopiert den ganzen Ordner
`server/` (ohne `tests/`), neue PHP-Dateien, Assets und Views gehen also mit.
Bei neuen Spalten vorher die Datenbank auf dem Server sichern:

```sh
cd ~/review-data && sqlite3 review-bunny.sqlite ".backup review-bunny.sqlite.vor-<thema>-<datum>"
```

## Lokal entwickeln

```sh
cp server/config.sample.php server/config.php   # Bunny-Werte eintragen oder auf den Fake zeigen
php -S localhost:8091 server/tests/fake_bunny.php &
php -S localhost:8080 -t server server/index.php
```

Für den Fake in `config.php` zusätzlich `BUNNY_API_BASE` auf
`http://localhost:8091` und `BUNNY_TUS_ENDPOINT` auf
`http://localhost:8091/tusupload` setzen. Der Fake spielt keine Videos ab.
Wiedergabe lässt sich nur gegen die echte Library prüfen.

## Tests

```sh
php server/tests/unit.php                              # Signaturen, Status, Auflösung (offline)
./server/tests/smoke.sh                                # Routing, Auth, Sperren
./server/tests/smoke.sh https://review.maxlamm.de

# Angemeldet gegen den Fake-Bunny:
rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
php -S localhost:8091 server/tests/fake_bunny.php &
REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh

# Resolve-Anbindung (Python, startet eigene Server auf 8380/8391):
python3 -m unittest discover -s resolve/tests

# Browser-Test (startet eigene Server auf 8180/8191, braucht ffmpeg,
# Google Chrome und Playwright global). E2E_ONLY=<Teil des Namens> filtert.
bash server/tests/e2e.sh
```

## Nach dem Deploy prüfen

```sh
# Nur ein Host. Beides muss umleiten oder 404 liefern.
curl -sI https://maxlamm.de/review/ | head -1
curl -sI https://<host>.uberspace.de/review/ | head -1

# Interna nicht erreichbar.
curl -so /dev/null -w '%{http_code}\n' https://review.maxlamm.de/config.php
```

Dazu im Netzwerk-Tab einer Kundenansicht nachsehen: Anfragen gehen nur an
`review.maxlamm.de` und an den CDN-Host der Library.

## Tracking mit Matomo (optional)

`server/matomo.php` meldet Aufrufe serverseitig an eine Matomo-Instanz, ohne JavaScript und ohne Cookies. Die CSP bleibt dadurch unverändert. Ohne `MATOMO_TOKEN` und `MATOMO_SITE_ID` in `config.php` passiert nichts.

- Seitenaufruf `Video: <Projekt> / <Video>` im Player. Es zählt dasselbe wie der Aufrufzähler im Admin.
- Seitenaufruf `Projekt: <Projekt>` auf der Projektseite.
- Ereignis `Review / Kommentar / <Projekt> / <Video>` bei jedem Kommentar. Name und E-Mail der Kommentierenden gehen nicht an Matomo.
- Ereignis `Review / Download mp4|original / <Projekt> / <Video>` bei jedem Download.
- Ohne Projekt steht nur der Videotitel.

Der Request an Matomo läuft erst, wenn der Browser die Antwort hat. Fehler bleiben still. Der Admin, Link-Vorschauen und Bots zählen nicht. Matomo kürzt die IP-Adresse. Der Token gehört einem eigenen Matomo-Nutzer mit Schreibrecht nur auf diese Site, nicht dem Superuser.

## Grenzen

- Ein Admin, ein Passwort. Keine Benutzerverwaltung.
- Wer den Review-Link hat, darf kommentieren. Abhaken darf nur der eingeloggte Admin.
- Die E-Mail muss `FILTER_VALIDATE_EMAIL` bestehen. Adressen mit Umlauten, auch in der
  Domain (`max@müller.de`), lehnt der Server ab.
- Das Popup verlinkt die Datenschutzerklärung von maxlamm.de. Sie muss die E-Mail-Abfrage nennen.
- Endgültiges Löschen (Papierkorb leeren oder Cronjob) entfernt Kommentare und
  Videos bei Bunny. Scheitert das bei Bunny, bleibt der Eintrag im Papierkorb.
- Ein Passwort schützt gegen weitergeleitete Links, nicht gegen einen Kunden,
  der Link und Passwort zusammen weitergibt.
- Bremsen: 20 Kommentare pro Stunde und IP, 10 Login-**Fehlversuche** pro Stunde
  und IP, 10 Passwort-Fehlversuche pro Stunde und IP. Gespeichert wird nur ein gepfefferter Hash der IP, der nach einer
  Stunde verschwindet.

## Lizenz

MIT, siehe `LICENSE`.
