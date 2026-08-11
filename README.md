# Video-Review

Video-Feedback mit Timecode-Kommentaren, selbst gehostet auf dem Uberspace.
Der Kunde bekommt einen Link, sieht das Video und klickt „Kommentar an aktueller
Stelle" — der Timecode wird übernommen. Kein Login für den Kunden, kein Abo.

Läuft unter <https://review.maxlamm.de>.

## Herkunft

Basiert auf dem kostenlosen *Video-Review-Kit* der Magnetic Medienproduktion
GmbH & Co. KG (siehe `LIZENZ.txt`, Originaldateien in `ARCHIV-original/`).
Anpassen für den eigenen Bedarf ist dort ausdrücklich erlaubt; Weiterverkauf,
SaaS-Angebot für Dritte und Weitergabe der Dateien sind es nicht. **Das Repo
bleibt privat.**

Portiert wurde: Supabase (Datenbank, PostgREST, GoTrue-Login) → PHP 8.3 +
SQLite auf eigenem Server. Die Frontend-Logik — Markerleiste, Sprung ohne
Autoplay, Composer, Polling — stammt aus dem Original.

Entfallen sind der Bunny-Stream-Zweig samt `playerjs` von
`assets.mediadelivery.net`, die Base64-Verpackung des Scripts (die existierte
nur, um Website-Baukästen zu überleben) und der Konfigurationsblock im Markup.
Die Kundenansicht kontaktiert dadurch keinen einzigen Drittserver mehr.

## Stack

PHP 8.3, SQLite, kein Build-Step, keine Abhängigkeiten. Schriften (Raleway,
Work Sans) liegen als Variable-WOFF2 lokal.

## Aufbau

```
server/
  index.php            Front-Controller
  db.php               Schema, Verbindung, Helfer
  auth.php             Session, CSRF, Rate-Limit
  api.php              öffentliche Endpunkte
  admin.php            Admin-Endpunkte
  views/               Seiten
  assets/              app.js, admin.js, upload.js, login.js, style.css, Schriften, Logo
  .htaccess
  config.sample.php
  tests/smoke.sh
deploy.sh
```

`server/config.php` und `server/video/` existieren nur auf dem Server.

## Server-Setup (einmalig)

```sh
uberspace web domain add review.maxlamm.de

mkdir -p /var/www/virtual/<user>/html/review/video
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

- `ADMIN_PASSWORD_HASH` — `php -r 'echo password_hash("…", PASSWORD_DEFAULT), "\n";'`
- `SERVER_SECRET` — `openssl rand -hex 32`
- `DATA_DIR` / `DB_PATH` — **die ganze Zeile ersetzen**, nicht nur den Pfad einsetzen:

  ```php
  'DATA_DIR' => '/home/<user>/review-data',
  'DB_PATH'  => '/home/<user>/review-data/review.sqlite',
  ```

  `config.sample.php` liefert hier standardmäßig `dirname(__DIR__) . '/review-data'`
  aus — das ist der lokale Entwicklungswert und rechnet sich auf dem Server zu
  `/var/www/virtual/<user>/html/review-data` aus: **innerhalb** von `html/`,
  also im selben Fallback-Baum wie `html/review/` selbst. Diese Formel stehen
  lassen und nur den Pfad dahinter ändern erzeugt genau diesen Fehler — schon
  passiert, deshalb hier so ausführlich.

Die Datenbank gehört **außerhalb** des DocumentRoots. Apache liefert jede real
existierende Datei darunter aus, bevor Rewrite-Regeln greifen; eine SQLite-Datei
im DocumentRoot wäre öffentlich herunterladbar — samt Passwort-Hash. Zum
Gegenprüfen nach dem Eintragen:

```sh
php -r "var_dump((require 'config.php')['DB_PATH']);"
# muss /home/<user>/review-data/review.sqlite ausgeben, nichts mit /html/ darin
```

## Ein Video bereitstellen

Drei Wege, je nachdem was passt — im Admin unter „Neues Review anlegen":

**Browser-Upload (Standard).** Datei im Formular auswählen, „Review anlegen"
klicken. Der Client zerlegt die Datei in 8-MB-Stücke und lädt sie einzeln hoch
(`server/assets/upload.js`); die Stücke landen in `server/video/<token>/`, werden
serverseitig zur fertigen Datei zusammengefügt und danach wieder aufgeräumt.
Bricht die Verbindung mittendrin ab, genügt ein erneuter Klick — bereits
angekommene Stücke werden nicht neu geschickt (`GET /admin/uploads/<token>`
meldet dem Client, was schon da ist). Obergrenze: 5 GB pro Datei
(`MAX_UPLOAD_BYTES` in `config.php`), erlaubt sind `.mp4`, `.webm`, `.mov`,
`.m4v`. Upload-Reste, die nie abgeschlossen wurden (abgebrochener Tab, tote
Verbindung), räumt `cleanup_stale_uploads()` nach 24 h beim nächsten Öffnen
des Admin-Dashboards weg.

Bewusst **kein** einzelner Riesen-Request mit angehobenen PHP-Limits: das hätte
`upload_max_filesize`/`post_max_size`/`max_execution_time` account-weit auf dem
Uberspace anheben müssen (`~/etc/php.d/`), was auch Share My Note und
maxlamm.de auf demselben Account träfe. 8-MB-Stücke bleiben unter jedem
realistischen PHP-Default — an dieser Konfiguration muss nichts geändert
werden.

**Videolink einfügen.** Für Videos, die schon woanders liegen — etwa eine
Bunny-Pull-Zone-URL für sehr große oder internationale Projekte. Akzeptiert
wird jede vollständige `https://`-Adresse auf `.mp4/.webm/.mov/.m4v`.

**rsync von Hand**, wenn kein Browser zur Hand ist oder eine Datei größer als
5 GB werden soll:

```sh
TOKEN=$(openssl rand -hex 12)
ssh <user>@<host>.uberspace.de "mkdir -p /var/www/virtual/<user>/html/review/video/$TOKEN"
rsync -avP schnitt-v2.mp4 \
  <user>@<host>.uberspace.de:/var/www/virtual/<user>/html/review/video/$TOKEN/
echo "/video/$TOKEN/schnitt-v2.mp4"
```

Den ausgegebenen Pfad im Admin unter „Videolink einfügen" eintragen — derselbe
serverrelative Pfad, den ein Browser-Upload auch erzeugt.

Videos liegen in jedem der drei Fälle bewusst **innerhalb** des DocumentRoots,
damit Apache sie direkt ausliefert: nur so gibt es Range-Requests, ohne die im
Player kein Scrubbing möglich ist. Der Schutz ist der unerratbare Pfad,
dasselbe Vertrauensmodell wie beim Review-Link selbst. Während ein
Browser-Upload noch läuft, sind die einzelnen Stücke zusätzlich per `.htaccess`
gesperrt (`.chunks/`, `.upload.json` — alles mit führendem Punkt ist über HTTP
nicht abrufbar).

Uberspace-Rahmen: 10 GB Speicher inklusive, +10 GB für 3 €/Monat bis 100 GB,
1000 GB Traffic pro Monat. Ein 1080p-Schnitt kostet grob 60 MB pro Minute —
abgenommene Reviews also aufräumen. `quota` zeigt den Stand.

## Deploy

```sh
./deploy.sh --dry-run    # zeigen, was passieren würde
./deploy.sh
```

`--exclude video/` und `--exclude config.php` im rsync sind nicht optional.
Ohne den ersten räumt `--delete` beim nächsten Deploy alle Kundenvideos ab.

## Lokal entwickeln

```sh
cp server/config.sample.php server/config.php   # DATA_DIR/DB_PATH bleiben relativ
php -S localhost:8080 -t server server/index.php
```

Admin unter <http://localhost:8080/admin>.

**Der eingebaute Server beherrscht keine Range-Requests** — er antwortet auf
einen `Range`-Header mit 200 und der ganzen Datei. Scrubbing lässt sich lokal
deshalb nicht abnehmen, das geht nur gegen Apache.

## Tests

```sh
./server/tests/smoke.sh                              # Routing, Auth, Sperren
SLUG=<slug> ./server/tests/smoke.sh                  # zusätzlich die Kommentar-Validierung
ADMIN_PASSWORD=<passwort> ./server/tests/smoke.sh    # zusätzlich das Upload-Verhalten
./server/tests/smoke.sh https://review.maxlamm.de
```

## Nach dem Deploy prüfen

```sh
# Range-Requests — muss 206 sein, nicht 200. Sonst kein Scrubbing.
curl -sI -r 0-99 https://review.maxlamm.de/video/<token>/film.mp4 | head -1

# Nur ein Host. Beides muss umleiten oder 404 liefern.
curl -sI https://maxlamm.de/review/ | head -1
curl -sI https://<host>.uberspace.de/review/ | head -1

# Interna nicht erreichbar.
curl -so /dev/null -w '%{http_code}\n' https://review.maxlamm.de/config.php

# Upload-Interna (während eines laufenden Uploads) ebenfalls gesperrt.
curl -so /dev/null -w '%{http_code}\n' https://review.maxlamm.de/video/irgendein-token/.upload.json
```

Dazu im Netzwerk-Tab einer Kundenansicht nachsehen: es darf keine einzige
Anfrage an eine fremde Domain stehen.

## Grenzen

- Ein Admin, ein Passwort. Keine Benutzerverwaltung.
- Wer den Review-Link hat, darf kommentieren und abhaken. Das ist so gewollt —
  Kunde und Betreiber haken gemeinsam ab.
- Browser-Upload bis 5 GB pro Datei (`MAX_UPLOAD_BYTES`). Größer nur per rsync.
- Ein gelöschtes Review löscht seine Kommentare mit, die Videodatei aber nicht:
  sie kann von mehreren Fassungen (v2, v3) benutzt werden. Ein Upload-Abbruch
  räumt dagegen vollständig auf — Chunks und Metadaten sind danach weg.
- Bremsen: 20 Kommentare pro Stunde und IP, 10 Login-**Fehlversuche** pro Stunde
  und IP. Gespeichert wird nur ein gepfefferter Hash der IP, der nach einer
  Stunde verschwindet.
