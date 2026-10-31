# Projekte, Versionen und Admin im Transfer-Look: Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Das Review-Tool bekommt Projekte mit mehreren Videos, Versionsstapel pro Video, einen Papierkorb und einen Admin im Aufbau von Transfer.

**Architecture:** Die heutigen Reviews sind Testdaten. Das alte Schema wird beim Start beiseitegelegt (umbenannt), das neue Schema mit `projects`, `videos` und `versions` entsteht leer. Eine neue Tabelle `projects` hält die Kundenprojekte. Die Fachlogik (aktuelle Version, Zugriff, Vererbung, Papierkorb) liegt in einer neuen Datei `model.php`, die Handler in `admin.php` und `api.php` rufen nur sie auf. Der Admin bleibt eine Seite ohne Build-Step mit Hash-Routen wie Transfer, aufgeteilt in ES-Module.

**Tech Stack:** PHP 8.3, SQLite3, Bunny Stream (TUS, HLS, Token-Auth), Vanilla JS als ES-Module, tus-js-client 4.3.1, hls.js 1.7.3.

**Spec:** `docs/specs/2026-10-31-projekte-versionen-design.md`

## Global Constraints

- Begriffe in Oberfläche, Code und Datenbank: **Projekt** (`project`), **Video** (`video`), **Version** (`version`), **Einzelnes Video** (`video` mit `project_id IS NULL`). `project` meint nach dem Umbau nie mehr ein einzelnes Review.
- Keine Datenmigration. Alte Reviews sind Testdaten, alte Links dürfen nach dem Umbau 404 liefern.
- Download gibt es nur für die aktuelle Version.
- Alle Kommentarzahlen zählen nur die aktuelle Version.
- Aufrufe zählen pro Version. Die Kunden-Projektseite `/p/<slug>` zählt nicht.
- `TRASH_DAYS` Standard 30.
- Ein Drop erzeugt nie eine neue Version.
- Ein Einzel-Link `/r/<slug>` liefert den Projekt-Slug nie aus, weder im HTML noch in einer API-Antwort.
- Alles mit `trashed_at` (selbst oder über das Projekt) liefert auf allen Kunden-Routen 404.
- Kein Build-Step, kein neues Drittskript, kein neuer Drittserver. CSP bleibt wie in `csp_header()`.
- Neue Admin-Endpunkte: `require_admin()`, schreibende zusätzlich `require_csrf()`. Neue öffentliche Unlock-Endpunkte nutzen `rate_limit_exceeded('unlock', 10)` wie heute.
- Texte in der Oberfläche auf Deutsch, Stilregeln aus dem Skill `maxlamm-brand`.
- Commits auf einem Feature-Branch, Commit-Nachrichten auf Deutsch, Ende mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Erster Start auf der alten Produktionsdatenbank:** Der Server findet das alte Schema mit Daten. Erwartet: alte Tabellen umbenannt, neues Schema leer, kein 500, zweiter Start ändert nichts. Test in Task 1 (`Beiseitelegen: alte Daten bleiben in legacy_projects`).
2. **Video im Projekt über den Einzel-Link, Projekt hat Passwort:** Der Kunde muss das Projekt-Passwort eingeben, danach ist das ganze Projekt entsperrt. Smoke-Test in Task 5 (`Einzel-Link fragt Projekt-Passwort`).
3. **Video verschieben, während ein Kunde entsperrt ist:** Ein Video mit eigenem Passwort wandert in ein Projekt ohne Passwort. Danach ist es offen, und der Dialog hat davor gewarnt. Umgekehrt (Projekt mit Passwort, Video heraus) ist das Video ohne Passwort. Smoke-Test in Task 3 (`Verschieben übernimmt Projekt-Einstellungen`).
4. **Aktuelle Version in Verarbeitung oder im Papierkorb:** Eine neue Version mit Status `uploading` macht den Link zur Verarbeitungsseite. Liegt die neueste Version im Papierkorb, ist die nächstältere aktuell. Unit-Test in Task 2 (`current_version überspringt Papierkorb`), Smoke-Test in Task 5 (`Link zeigt Verarbeitung bei neuer Version`).
5. **Download-Umgehung über `?v=1`:** `/api/review/<slug>/download?v=1` liefert trotzdem nur die aktuelle Version oder 404. Smoke-Test in Task 5 (`Download ignoriert alte Version`).

---

## Dateistruktur

| Datei | Aufgabe |
|---|---|
| `server/db.php` | Verbindung, `db_create_schema()`, `db_schema_problem()`, Helfer. Ruft beim Öffnen `db_migrate()`. |
| `server/migrate.php` (neu) | `db_migrate()`: legt das alte Schema beim ersten Start beiseite. |
| `server/model.php` (neu) | Fachlogik: Laden, aktuelle Version, Vererbung, Zugriff, Zähler, Papierkorb. Keine HTTP-Ausgabe. |
| `server/admin.php` | Admin-Handler, nur noch dünne Schicht über `model.php`. |
| `server/api.php` | Öffentliche Handler für Video und Projekt. |
| `server/index.php` | Routen. |
| `server/cron.php` (neu) | Nächtliches Leeren des Papierkorbs, nur CLI. |
| `server/views/admin.php` | Admin-Gerüst im Transfer-Aufbau. |
| `server/views/project.php` (neu) | Kunden-Projektseite, serverseitig gerendert, ohne JS. |
| `server/views/review.php` | Versionsmenü, Rückweg zum Projekt. |
| `server/assets/admin.js` | Einstieg: Zustand, Hash-Routen, Rendern von Startseite, Projektseite, Papierkorb. |
| `server/assets/admin-ui.js` (neu) | `h()`, `icon()`, `ICONS`, `iconButton()`, Toast, Dialog-Helfer. |
| `server/assets/admin-dialogs.js` (neu) | Modals: Video hochladen, Neue Version, Projekt, Video bearbeiten, Verschieben. |
| `server/assets/admin-upload.js` (neu) | Upload-Leiste, TUS, Fortsetzen, Drop-Fläche. |
| `server/assets/app.js` | Versionswahl, `?v=` in allen API-Aufrufen. |
| `server/assets/style.css` | Review-spezifische Regeln (Kacheln mit Vorschaubild, Projektseite Kunde, Versionsmenü). |
| `~/Code/tools/maxlamm-ui/base.css` | Gemeinsame Komponenten aus Transfer. |
| `server/tests/unit.php`, `smoke.sh`, `fake_bunny.php` | Tests. |

---

### Task 1: Neues Schema, altes Schema beiseitelegen

**Files:**
- Create: `server/migrate.php`
- Modify: `server/db.php:59-126` (Schema), `server/db.php:48-57` (`db_schema_problem`)
- Test: `server/tests/unit.php`

**Interfaces:**
- Produces:
  - `db_create_schema(SQLite3 $conn): void` legt `projects`, `videos`, `versions`, `comments`, `rate_limit`, `totp_state` an (`IF NOT EXISTS`).
  - `db_schema_state(SQLite3 $conn): string` liefert `'empty'`, `'legacy'` (alte `projects` mit `bunny_guid`), `'current'` (Tabelle `versions` existiert) oder `'pre-bunny'` (alte `projects` mit `video_url`).
  - `db_migrate(SQLite3 $conn, ?string $dbPath): void` legt bei `'legacy'` die alten Tabellen beiseite und legt das neue Schema an. `$dbPath` bleibt für Log-Ausgaben, eine Kopie entsteht nicht.
  - `db_schema_problem(SQLite3 $conn): ?string` meldet `'pre-bunny'` wie heute und meldet einen halben Stand (Tabelle `versions` fehlt nach `db_migrate`).
  - `db_schema_state` erkennt `'legacy'` an einer Tabelle `projects` mit Spalte `bunny_guid`, `'current'` an einer Tabelle `versions`.

Schema (Spalten exakt so):

```sql
projects (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  download TEXT NOT NULL DEFAULT 'off', password_hash TEXT, password_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, trashed_at TEXT)
videos (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  download TEXT NOT NULL DEFAULT 'off', no_download INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT, password_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, trashed_at TEXT)
versions (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, bunny_guid TEXT UNIQUE NOT NULL, video_status TEXT NOT NULL DEFAULT 'uploading',
  original_ext TEXT NOT NULL DEFAULT '', fps REAL, start_tc TEXT NOT NULL DEFAULT '01:00:00:00',
  view_count INTEGER NOT NULL DEFAULT 0, last_viewed_at TEXT, created_at TEXT NOT NULL, trashed_at TEXT,
  UNIQUE (video_id, number))
comments (id INTEGER PRIMARY KEY AUTOINCREMENT, version_id INTEGER NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  author TEXT NOT NULL, t REAL, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)
```

Indizes: `comments(version_id)`, `versions(video_id)`, `videos(project_id)`.

Beiseitelegen (`db_migrate`): `ALTER TABLE projects RENAME TO legacy_projects`, `ALTER TABLE comments RENAME TO legacy_comments`, beides in einer Transaktion mit `BEGIN IMMEDIATE`, danach `db_create_schema()`. Nach `BEGIN` prüft die Funktion den Zustand erneut, damit zwei gleichzeitige Anfragen nicht doppelt umbenennen. Keine Sicherungskopie, keine Datenübernahme (Spec, „Bestehende Daten"). `PRAGMA foreign_keys` ist während des Umbenennens aus (`legacy_comments` verweist sonst auf die umbenannte Tabelle, das ist erlaubt, aber `PRAGMA legacy_alter_table` bleibt aus).

- [ ] **Step 1: Failing Tests in `unit.php`, Abschnitt „Schema"**

Baue in einer `:memory:`-Datenbank das alte Schema exakt wie heute in `db.php` mit einer Zeile in `projects` und einem Kommentar.

```php
check('Zustand alt', 'legacy', db_schema_state($legacy));
db_migrate($legacy, null);
check('Zustand nach Beiseitelegen', 'current', db_schema_state($legacy));
check('Beiseitelegen: alte Daten bleiben in legacy_projects', 1, (int)$legacy->querySingle('SELECT COUNT(*) FROM legacy_projects'));
check('Beiseitelegen: neue Tabellen leer', 0, (int)$legacy->querySingle('SELECT COUNT(*) FROM videos') + (int)$legacy->querySingle('SELECT COUNT(*) FROM comments'));
check('Zweiter Lauf ändert nichts', 'current', (function ($c) { db_migrate($c, null); return db_schema_state($c); })($legacy));
check('Leere Datenbank ist current nach Schema', 'current', (function () { $c = new SQLite3(':memory:'); db_create_schema($c); return db_schema_state($c); })());
check('Fremdschlüssel comments → versions', 'versions', (function () { $c = new SQLite3(':memory:'); db_create_schema($c); return $c->querySingle("SELECT \"table\" FROM pragma_foreign_key_list('comments')"); })());
```

Die bestehenden Tests „alte Datenbank erkannt" und „neue Datenbank in Ordnung" passen auf die neuen Funktionen an (`pre-bunny` → Meldung, `current` → `null`).

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `php server/tests/unit.php`
Expected: FAIL bei „Zustand alt" (Funktion fehlt).

- [ ] **Step 3: `migrate.php` und Schema in `db.php` umsetzen**

`db()` macht: Verbindung, PRAGMAs, `db_schema_state()`. Bei `'legacy'`: `db_migrate($conn, $cfg['DB_PATH'])`. Danach `db_create_schema()`, dann `db_schema_problem()`.

- [ ] **Step 4: Tests laufen lassen**

Run: `php server/tests/unit.php`
Expected: alle `ok`, `FAIL` kommt nicht vor.

- [ ] **Step 5: Commit**

```bash
git add server/migrate.php server/db.php server/tests/unit.php
git commit -m "Schema mit Projekten, Videos und Versionen, alte Tabellen beiseitelegen"
```

---

### Task 2: Fachlogik in `model.php`

**Files:**
- Create: `server/model.php`
- Modify: `server/index.php:4-10` (require), `server/tests/unit.php` (require)
- Test: `server/tests/unit.php`

**Interfaces:**
- Consumes: Schema aus Task 1.
- Produces (alle in `model.php`):
  - `find_video_by_slug(string $slug): ?array` und `find_project_by_slug(string $slug): ?array`, beide `null` bei ungültigem Slug.
  - `find_video(int $id): ?array`, `find_project(int $id): ?array`, `find_version(int $id): ?array`.
  - `video_is_trashed(array $video): bool` ist `true`, wenn das Video oder sein Projekt `trashed_at` hat.
  - `current_version(int $videoId): ?array` ist die Version mit der höchsten `number` und `trashed_at IS NULL`.
  - `video_versions(int $videoId): array` alle Versionen ohne Papierkorb, absteigend nach `number`.
  - `version_by_number(int $videoId, int $number): ?array` ohne Papierkorb.
  - `effective_download(array $video, ?array $project): string` (rein): im Projekt `'off'`, wenn `no_download = 1`, sonst `$project['download']`. Einzeln: `$video['download']`.
  - `access_owner(array $video, ?array $project): array` (rein) liefert `['key' => string, 'hash' => ?string, 'version' => int]`. Im Projekt `key = 'p:' . $project['slug']` mit Hash und Version vom Projekt. Einzeln `key = $video['slug']` mit Hash und Version vom Video.
  - `has_access(array $owner): bool` wie heute `has_review_access`: kein Hash, Admin, oder `$_SESSION['unlocked'][$owner['key']] === $owner['version']`.
  - `open_comment_count(int $versionId): int`, `comment_count(int $versionId): int`.
  - `refresh_version_status(array $version): array` und `backfill_fps(array $version): array`: die heutigen Funktionen aus `api.php`, umgestellt auf `versions`.
  - `count_view(int $versionId): void` auf `versions`.
  - `version_comments(int $versionId): array`: heutiges `project_comments`, umgestellt.
  - `thumbnail_url(array $version): ?string`: signierte URL auf `thumbnail.jpg` über `bunny_signed_file()`, nur bei `video_status = 'ready'`, TTL `VIDEO_URL_TTL`.

`find_project`, `refresh_video_status`, `has_review_access`, `load_review`, `project_comments` aus `api.php` fallen weg. Ihre Aufrufer stellt Task 3 und Task 5 um.

- [ ] **Step 1: Failing Tests, Abschnitt „Modell"**

`unit.php` setzt vor dem `require` `putenv('REVIEW_CONFIG=' . __DIR__ . '/config.test.php')` und löscht vorher die Test-Datenbank aus `config.test.php`, damit `db()` eine frische Datei bekommt. Die Tests legen Zeilen direkt per `db_run` an.

```php
check('effective_download einzeln', 'mp4', effective_download(['project_id' => null, 'download' => 'mp4', 'no_download' => 0], null));
check('effective_download erbt', 'both', effective_download(['project_id' => 1, 'download' => 'off', 'no_download' => 0], ['download' => 'both']));
check('effective_download Schalter', 'off', effective_download(['project_id' => 1, 'download' => 'mp4', 'no_download' => 1], ['download' => 'both']));
check('access_owner Projekt', 'p:projslug', access_owner(['slug' => 'vidslug', 'password_hash' => null, 'password_version' => 1, 'project_id' => 1], ['slug' => 'projslug', 'password_hash' => 'h', 'password_version' => 4])['key']);
check('access_owner einzeln', 'vidslug', access_owner(['slug' => 'vidslug', 'password_hash' => 'h', 'password_version' => 2, 'project_id' => null], null)['key']);
check('current_version nimmt höchste Nummer', 3, current_version($vid)['number']);
check('current_version überspringt Papierkorb', 2, (function () use ($vid) { db_run("UPDATE versions SET trashed_at = '2026-10-31T00:00:00Z' WHERE video_id = :v AND number = 3", [':v' => $vid]); return current_version($vid)['number']; })());
check('video_is_trashed über Projekt', true, video_is_trashed(find_video($vidInTrashedProject)));
check('offene Kommentare nur aktuelle Version', 1, open_comment_count(current_version($vid)['id']));
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `php server/tests/unit.php`
Expected: FAIL mit „Call to undefined function effective_download".

- [ ] **Step 3: `model.php` umsetzen, aus `index.php` und `unit.php` einbinden**

- [ ] **Step 4: Tests laufen lassen**

Run: `php server/tests/unit.php`
Expected: alle `ok`.

- [ ] **Step 5: Commit**

```bash
git add server/model.php server/index.php server/tests/unit.php
git commit -m "Fachlogik für Projekte, Videos und Versionen in model.php"
```

---

### Task 3: Admin-API für Projekte, Videos und Versionen

**Files:**
- Modify: `server/admin.php` (fast komplett), `server/index.php:66-118` (Admin-Routen)
- Modify: `server/tests/smoke.sh` (Abschnitte „Admin-Endpunkte ohne Session" und „Admin mit Fake-Bunny")
- Modify: `server/tests/fake_bunny.php` (Route `GET /<guid>/thumbnail.jpg` → 200 mit 1×1-JPEG, falls der Smoke-Test die Vorschau abruft)

**Interfaces:**
- Consumes: alles aus Task 2.
- Produces (Routen und Antworten, die Task 7 bis 10 nutzen):

| Methode, Pfad | Body | Antwort |
|---|---|---|
| `GET /admin/library` | | `{projects: ProjectCard[], videos: VideoCard[], share_base}` (nur einzelne Videos, ohne Papierkorb) |
| `GET /admin/projects/<id>` | | `{project: ProjectCard, videos: VideoCard[], share_base}` |
| `POST /admin/projects` | `{title, download, password}` | `201 {id, slug, url}` |
| `POST /admin/projects/<id>` | `{title, download, password_action, password}` | `{ok}` |
| `POST /admin/videos` | `{title, filename, project_id: int\|null, download, no_download: bool, password}` | `201 {id, slug, url, version_id, upload}` |
| `POST /admin/videos/<id>` | `{title, download, no_download, password_action, password}` | `{ok}` |
| `GET /admin/videos/<id>` | | `{video: VideoCard, versions: VersionRow[]}` |
| `POST /admin/videos/<id>/versions` | `{filename}` | `201 {version_id, number, upload}` |
| `POST /admin/videos/move` | `{ids: int[], project_id: int\|null}` | `{ok, moved}` |
| `GET /admin/versions/<id>/upload-signature` | | wie heute |
| `POST /admin/versions/<id>/uploaded` | | wie heute |
| `POST /admin/versions/<id>` | `{fps}` | `{ok}` (nur fps nachtragen, Regeln wie heute) |
| `GET /admin/versions/<id>/edl` | | EDL wie heute |
| `POST /admin/comments/<id>/delete` | | unverändert |

`ProjectCard`: `{id, slug, title, download, has_password, video_count, open_count, updated_at, thumbs: string[]}` (`thumbs` = bis zu 4 Vorschau-URLs der aktuellen Versionen, `updated_at` = jüngstes `created_at` einer aktuellen Version, sonst `created_at` des Projekts).
`VideoCard`: `{id, slug, title, project_id, download, no_download, effective_download, has_password, version: {id, number, video_status, fps, created_at}|null, open_count, comment_count, view_count, last_viewed_at, thumb}` (`view_count` = Summe aller Versionen, `last_viewed_at` = jüngster Wert).
`VersionRow`: `{id, number, video_status, fps, created_at, comment_count, view_count}`.

Regeln:
- Sortierung Projekte nach `updated_at` absteigend, Videos nach `version.created_at` absteigend.
- Ein Projekt im Papierkorb erscheint nirgends in der Bibliothek, `GET /admin/projects/<id>` liefert dann 404.
- `POST /admin/videos` mit `project_id`: Projekt muss existieren und darf nicht im Papierkorb liegen, sonst 422. `download` und `password` werden dann ignoriert.
- `POST /admin/videos/<id>/versions`: `number = MAX(number) + 1` über alle Versionen inklusive Papierkorb, damit eine Nummer nie doppelt vergeben wird.
- `POST /admin/videos/move` mit `project_id`: Video übernimmt das Projekt, `password_hash = NULL`, `password_version + 1`. Mit `project_id = null`: `download = effective_download(...)` vor dem Verschieben, `no_download = 0`, `password_hash = NULL`, `password_version + 1`.
- Passwortänderung am Projekt: `password_version + 1` am Projekt.
- Die heutigen Routen `/admin/projects/<id>/upload-signature`, `/uploaded`, `/edl`, `/delete` fallen weg.

- [ ] **Step 1: Smoke-Tests umschreiben (failing)**

Der Abschnitt „Admin-Endpunkte ohne Session" prüft für jede Route aus der Tabelle `401`. Der Abschnitt „Admin mit Fake-Bunny" ersetzt `create_project` durch `create_video` und `create_proj` und prüft mindestens:

```bash
check "Video anlegen liefert TUS-Signatur" 64 "<Länge von upload.signature>"
check "Status nach Anlegen" uploading "<library: videos[slug].version.video_status>"
check "Projekt anlegen" 201 "<code>"
check "Video im Projekt erbt Download" both "<GET /admin/projects/$PID: videos[0].effective_download>"
check "Kein Download pro Video" off "<nach POST /admin/videos/$VID {no_download:true}>"
check "Neue Version ist v2" 2 "<POST /admin/videos/$VID/versions: number>"
check "Karte zeigt v2" 2 "<GET /admin/projects/$PID: version.number>"
check "Verschieben übernimmt Projekt-Einstellungen" false "<has_password nach move eines Videos mit Passwort>"
check "Herausverschieben behält Download" both "<download nach move mit project_id null>"
check "Video in fremdes Projekt im Papierkorb" 422 "<code>"
check "Bunny-Ausfall beim Anlegen" 502 "<code, wie heute>"
check "EDL ohne fps" 409 "<code für /admin/versions/<id>/edl>"
```

- [ ] **Step 2: Smoke-Tests laufen lassen, sie schlagen fehl**

Run (drei Terminals oder Hintergrund):

```bash
rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
php -S localhost:8091 server/tests/fake_bunny.php &
REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
```

Expected: FAIL bei den neuen Routen (404 statt 401/201).

- [ ] **Step 3: Handler in `admin.php` und Routen in `index.php` umsetzen**

Das Video bei Bunny entsteht vor dem Eintrag wie heute (`bunny_create_video`). Titel bei Bunny: `<Videotitel> v<number>`.

- [ ] **Step 4: Smoke-Tests und Unit-Tests laufen lassen**

Run: wie Step 2, danach `php server/tests/unit.php`
Expected: beide ohne `FAIL`.

- [ ] **Step 5: Commit**

```bash
git add server/admin.php server/index.php server/tests/smoke.sh server/tests/fake_bunny.php
git commit -m "Admin-API für Projekte, Videos, Versionen und Verschieben"
```

---

### Task 4: Papierkorb im Backend und Cronjob

**Files:**
- Modify: `server/model.php` (Papierkorb-Funktionen), `server/admin.php`, `server/index.php`, `server/config.sample.php`, `server/db.php` (`config()` Default)
- Create: `server/cron.php`
- Test: `server/tests/unit.php`, `server/tests/smoke.sh`

**Interfaces:**
- Consumes: Task 2 und 3.
- Produces:
  - `trash_items(array $items): int` mit `$items = [['type' => 'project'|'video'|'version', 'id' => int], ...]`. Setzt `trashed_at = now_iso()` nur dort, wo es `NULL` ist. Eine Version, die die letzte nicht gelöschte ihres Videos ist, gibt 422 (`TrashError`).
  - `trash_list(): array` liefert `[{type, id, title, parent_title, trashed_at, purge_at}]`. Videos, die nur über ihr Projekt versteckt sind, fehlen in der Liste.
  - `trash_restore(array $items): int`. Ein Video, dessen Projekt fehlt oder selbst `trashed_at` hat, wird einzeln: `project_id = NULL`, `download = 'off'`, `no_download = 0`, `password_hash = NULL`, `password_version + 1`.
  - `trash_purge(?array $items, int $olderThanDays = 0): int` löscht Bunny-Videos aller betroffenen Versionen (`bunny_delete_video`), dann die Zeilen. Scheitert Bunny bei einer Version, bleibt diese Zeile mit ihrem Video und Projekt stehen, und die Funktion macht mit den anderen weiter. `null` = alles älter als `$olderThanDays`.
  - Routen: `GET /admin/trash` → `{items, trash_days}`, `POST /admin/trash` `{items}`, `POST /admin/trash/restore` `{items}`, `POST /admin/trash/purge` `{items}` oder `{all: true}`.
  - Config-Key `TRASH_DAYS` mit Default 30 in `config()`.
  - `cron.php`: nur `PHP_SAPI === 'cli'`, ruft `trash_purge(null, TRASH_DAYS)` und gibt `<now_iso> Papierkorb: <n>` aus. Liegt neben `index.php` und wird von `.htaccess` nicht ausgeliefert (prüfen, sonst Regel ergänzen).

- [ ] **Step 1: Failing Tests**

Unit (`Papierkorb`):

```php
check('Projekt im Papierkorb versteckt Videos', true, video_is_trashed(find_video($vInP)));
check('Liste zeigt nur das Projekt', ['project'], array_column(array_filter(trash_list(), fn($i) => $i['id'] === $pid || $i['id'] === $vInP), 'type'));
check('Vorher einzeln gelöschtes Video bleibt liegen', true, (function () use ($pid, $vEarly) { trash_restore([['type' => 'project', 'id' => $pid]]); return find_video($vEarly)['trashed_at'] !== null; })());
check('Wiederherstellen ohne Projekt wird einzeln', null, (function () use ($vOrphan) { trash_restore([['type' => 'video', 'id' => $vOrphan]]); return find_video($vOrphan)['project_id']; })());
check('Letzte Version nicht einzeln löschbar', 'TrashError', (function () use ($onlyVersion) { try { trash_items([['type' => 'version', 'id' => $onlyVersion]]); return 'kein Fehler'; } catch (TrashError $e) { return 'TrashError'; } })());
```

Smoke: `Video im Papierkorb → /r/<slug> 404`, `Projekt im Papierkorb → /p/<slug> 404` (nach Task 5 grün), `purge` ruft Fake-Bunny `DELETE` (Fake-Bunny zählt Löschungen unter `GET /_fake/deleted`, ergänzen).

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `php server/tests/unit.php`
Expected: FAIL bei „Projekt im Papierkorb versteckt Videos" (Funktion fehlt).

- [ ] **Step 3: Funktionen, Routen und `cron.php` umsetzen**

- [ ] **Step 4: Tests laufen lassen**

Run: `php server/tests/unit.php` und Smoke wie in Task 3
Expected: ohne `FAIL` (die zwei Routen-Checks aus Task 5 dürfen bis dahin als bekannt offen gelten, sie stehen hinter einem `# nach Task 5`-Kommentar nicht im Lauf).

- [ ] **Step 5: Commit**

```bash
git add server/model.php server/admin.php server/index.php server/cron.php server/config.sample.php server/db.php server/tests/
git commit -m "Papierkorb für Projekte, Videos und Versionen, nächtlicher Cronjob"
```

---

### Task 5: Kundenseite: Versionen, Projekt-Link, Zugriff

**Files:**
- Modify: `server/api.php`, `server/index.php:38-64` und `:130-160`, `server/views/review.php`, `server/views/unlock.php`, `server/views/processing.php`
- Create: `server/views/project.php`
- Modify: `server/assets/app.js`, `server/assets/unlock.js`, `server/assets/style.css`
- Test: `server/tests/smoke.sh`

**Interfaces:**
- Consumes: Task 2 (`access_owner`, `has_access`, `current_version`, `version_by_number`, `effective_download`, `thumbnail_url`, `video_is_trashed`).
- Produces:
  - Seiten: `GET /r/<vslug>[?v=N]`, `GET /p/<pslug>`, `GET /p/<pslug>/<vslug>[?v=N]`. Die dritte Route prüft, dass das Video zum Projekt gehört, sonst 404. Nur sie setzt den Rückweg.
  - `GET /api/review/<vslug>[?v=N]` → `{video: {title, version: {number, is_current}, versions: [{number, created_at}], download}, comments}`. Kein Projekt-Slug, kein Projekttitel.
  - `POST /api/review/<vslug>/comments?v=N`, `POST /api/review/<vslug>/comments/<id>/done?v=N`, `GET /api/review/<vslug>/video-url?v=N`: wirken auf die gewählte Version. Ohne `v` die aktuelle.
  - `GET /api/review/<vslug>/download`: immer die aktuelle Version. Der Parameter `v` wird ignoriert.
  - `POST /api/review/<vslug>/unlock`: prüft gegen `access_owner()` und setzt `$_SESSION['unlocked'][$owner['key']]`. Ein Video im Projekt entsperrt damit das Projekt.
  - `POST /api/project/<pslug>/unlock`: dasselbe für die Projektseite.
  - BOOT in `review.php` bekommt `version` (Nummer) und `backUrl` (`/p/<pslug>` oder `null`).
- Ein ungültiges `v` (keine Zahl, nicht vorhanden, im Papierkorb) → 404.
- Verarbeitungsseite, wenn die gewählte Version nicht `ready` ist. Bei einer neuen aktuellen Version zeigt `/r/<slug>` also die Verarbeitungsseite (Entscheidung Spec, Builder-Option „vorige Version" wird nicht umgesetzt).
- `count_view()` nur auf den Player-Seiten, auf die gewählte Version, mit den heutigen Ausnahmen.

Kunden-Projektseite (`project.php`, ohne JS): Titel, „N Videos · zuletzt aktualisiert <Datum>", Kacheln mit Vorschaubild, Titel, `v<number>` ab v2, „N Kommentare" der aktuellen Version. Videos ohne fertige aktuelle Version erscheinen als Kachel „in Arbeit" ohne Link. Kacheln verlinken auf `/p/<pslug>/<vslug>`.

Player (`review.php`, `app.js`): über dem Player eine Zeile mit Rückweg (`← <Projekttitel>`, nur mit `backUrl`) und einem `<select>` „Version vN (aktuell)" / „Version vN". Ein Wechsel lädt die Seite mit `?v=N` (bei der aktuellen Version ohne `v`). Auf einer alten Version fehlt der Download-Button. Der Projekttitel für den Rückweg kommt nur über die Route `/p/…/…` in das HTML.

- [ ] **Step 1: Smoke-Tests (failing)**

```bash
check "Video-Link nach Verarbeitung" 200 "<code /r/$VSLUG nach fake_status ready>"
check "Projektseite" 200 "<code /p/$PSLUG>"
check "Projekt-Video-Route" 200 "<code /p/$PSLUG/$VSLUG>"
check "Video fremdes Projekt" 404 "<code /p/$PSLUG/$SINGLESLUG>"
check "Einzel-Link verrät kein Projekt" "" "<grep -c $PSLUG im Body von /r/$VSLUG und /api/review/$VSLUG>"
check "Einzel-Link fragt Projekt-Passwort" 200 "<Body von /r/$VSLUG enthält unlock-Formular, ohne Cookie>"
check "Projekt-Passwort entsperrt Einzel-Link" 200 "<nach /api/project/$PSLUG/unlock: /api/review/$VSLUG>"
check "Alte Version erreichbar" 200 "<code /api/review/$VSLUG?v=1>"
check "Unbekannte Version" 404 "<code /api/review/$VSLUG?v=9>"
check "Download ignoriert alte Version" "<guid v2>" "<Location-Header von /download?v=1 enthält guid von v2>"
check "Link zeigt Verarbeitung bei neuer Version" "<Marker der processing-Seite>" "<Body /r/$VSLUG nach Anlegen v3>"
check "Projektseite zählt nicht" "<view_count vorher>" "<view_count nach GET /p/$PSLUG>"
```

- [ ] **Step 2: Smoke-Tests laufen lassen, sie schlagen fehl**

Run: wie Task 3
Expected: FAIL bei „Projektseite" (404).

- [ ] **Step 3: Routen, Handler, Views und `app.js` umsetzen**

- [ ] **Step 4: Tests laufen lassen und im Browser prüfen**

Run: Smoke wie Task 3, `php server/tests/unit.php`
Expected: ohne `FAIL`.
Dann im Browser-Fenster (Dev-Server, Fake-Bunny liefert kein echtes Video): Projektseite und Player-Kopf mit Versionsmenü und Rückweg sichtbar, bei 375 px Breite ohne waagerechtes Scrollen.

- [ ] **Step 5: Commit**

```bash
git add server/api.php server/index.php server/views/ server/assets/app.js server/assets/unlock.js server/assets/style.css server/tests/smoke.sh
git commit -m "Kundenseite mit Projekt-Link, Versionswahl und vererbtem Passwort"
```

---

### Task 6: Gemeinsame Komponenten in `base.css`

**Files:**
- Modify: `~/Code/tools/maxlamm-ui/base.css`
- Run: `~/Code/tools/maxlamm-ui/sync.sh` (verteilt nach Transfer, Review, Share My Note)

**Interfaces:**
- Produces: Klassen, die Task 7 bis 10 nutzen, mit denselben Werten wie heute in `~/Code/transfer/server/assets/style.css`: `.fm`, `.fm__head`, `.fm__actions`, `.crumbs`, `.crumb`, `.crumb__sep`, `.selbar` (+ `__count`, `__actions`, `.is-empty`), `.layout` (Umschalter), `.list`, `.list.is-grid` mit `.row`, `.c-thumb`, `.c-check`, `.c-actions`, `.ibtn` (+ `--bar`, `--danger`, `--more`, `[data-tip]::after`), `.icon`, `.queue` (+ alle `__`-Teile), `.drop`, `.dlg` (+ `__target`), `.toast`.

- [ ] **Step 1: Klassennamen auf Kollision prüfen**

Run: `grep -nE '\.(fm|crumbs?|selbar|layout|list|row|c-thumb|c-check|c-actions|ibtn|icon|queue|drop|dlg|toast)\b' ~/Code/video-review-kit/server/assets/style.css ~/Code/obsidian-share-my-note/server/assets/*.css`
Expected: Jeder Treffer ist entweder dieselbe Komponente oder wird umbenannt. Review nutzt heute `.layout` für das Player-Raster (`views/review.php`). Diesen Namen in Review auf `.review-grid` umbenennen, bevor `.layout` nach `base.css` geht. Weitere Treffer genauso behandeln und im Commit nennen.

- [ ] **Step 2: Regelblöcke aus Transfers `style.css` wörtlich nach `base.css` kopieren**

Eigener Abschnitt `/* ---------- Dateiliste, Auswahl, Upload (aus Transfer) ---------- */`. Transfers `style.css` bleibt unverändert.

- [ ] **Step 3: Sync und Sichtprüfung**

Run: `~/Code/tools/maxlamm-ui/sync.sh`
Expected: drei Zeilen `ok`. Dann Transfer-Admin und Share My Note lokal im Browser-Fenster öffnen und mit dem Stand vor dem Sync vergleichen. Erwartet: keine sichtbare Änderung. `git -C ~/Code/transfer diff --stat` zeigt nur `server/assets/base.css`.

- [ ] **Step 4: Commits in beiden Repos**

```bash
git -C ~/Code/tools add maxlamm-ui/base.css && git -C ~/Code/tools commit -m "base.css: Dateiliste, Auswahlleiste, Upload-Leiste und Dialog aus Transfer"
git -C ~/Code/video-review-kit add server/assets/base.css server/assets/style.css server/views/review.php && git -C ~/Code/video-review-kit commit -m "base.css synchronisiert, Player-Raster heißt review-grid"
```

Transfer und Share My Note bekommen die neue `base.css` als eigenen Commit in ihrem Repo. Deployt wird dort nichts in diesem Umbau.

---

### Task 7: Admin-Gerüst, Startseite und Projektseite

**Files:**
- Modify: `server/views/admin.php` (neu aufgebaut), `server/views/layout_head.php` (Navigation, falls dort)
- Create: `server/assets/admin-ui.js`
- Modify: `server/assets/admin.js` (neu aufgebaut), `server/assets/style.css`

**Interfaces:**
- Consumes: Task 3 (`GET /admin/library`, `GET /admin/projects/<id>`), Task 6 (Klassen).
- Produces:
  - `admin-ui.js` exportiert `h(tag, attrs, ...children)`, `icon(name)`, `ICONS`, `iconButton({key, label, danger?}, extraClass?)`, `toast(text)`, `api(path, opts)` (heutige Funktion aus `admin.js`, mit CSRF aus BOOT). `ICONS` übernimmt die Pfade aus Transfer für `link`, `edit`, `move`, `trash`, `grid`, `list`, `more`, `upload`, `restore`, `eye`, `download` und ergänzt `version` (Stapel) und `folder` im selben Stil (24er-Viewbox, Strich 1.6).
  - `admin.js` exportiert `state` (`{route, layout, selection: Set<string>, data}`), `render()`, `navigate(hash)`. Auswahlschlüssel: `'p:<id>'` und `'v:<id>'`.
  - Hash-Routen: `#/` Startseite, `#/projekt/<id>` Projektseite, `#/papierkorb` (Inhalt in Task 10).
  - DOM-Ids, die Task 8 bis 10 nutzen: `#btn-new-project`, `#btn-upload`, `#btn-project-link`, `#btn-project-edit`, `#pick-files` (verstecktes `<input type=file multiple accept="video/*,.mov,.mxf">`), `#list`, `#selbar`, `#sel-actions`, `#queue`, `#drop`, `#dlg`, `#toast`.

Aufbau wie Transfer (`transfer/server/views/admin.php`): Kopf mit Brand und Navigation „Reviews", „Papierkorb", „Abmelden". `.fm__head` mit Brotkrumen links (Startseite: Seitentitel „Reviews") und `.fm__actions` rechts. Startseite: `#btn-new-project` (Ghost), `#btn-upload` (Hauptbutton). Projektseite: `#btn-project-link` (Ghost), `#btn-project-edit` (Ghost), `#btn-upload`. Darunter `.selbar` mit Umschalter Liste/Kacheln (`localStorage` Schlüssel `review-layout`, Lesen und Schreiben in `try/catch`). Startseite zeigt zwei Abschnitte mit `.section-label` „Projekte" und „Einzelne Videos", ein leerer Abschnitt fällt weg. Sind beide leer, zeigt die Seite `.empty` mit „Noch keine Reviews" und dem Button „Video hochladen".

Kacheln und Zeilen nach Spec, Abschnitt „Admin": Projektkachel mit bis zu vier Vorschaubildern (2×2), Titel, „N Videos · M offen". Videokachel mit Vorschaubild oder Status („Upload offen", „wird verarbeitet …", „Fehler"), Titel, `v<number>` ab v2, Datum, Badge `.badge--solid` mit offenen Kommentaren (nur > 0). Listenansicht zusätzlich mit Aufrufen und letztem Aufruf.

Auswahl wie Transfer: Klick auf die Checkbox oder Cmd/Ctrl-Klick wählt, Klick auf die Kachel öffnet (Projekt → Projektseite, Video → Kundenseite in neuem Tab). Aktionen nach der Tabelle in der Spec, Abschnitt „Aktionen". Die Aktionsfunktionen selbst kommen aus Task 8 und 10. In diesem Task rufen die Buttons Platzhalter auf, die `toast('kommt in Task 9')` zeigen. Link kopieren und Ansehen sind hier schon fertig. Solange ein Video `encoding` ist, lädt die Ansicht die Daten alle 5 Sekunden neu (wie heute).

- [ ] **Step 1: `admin-ui.js` und Gerüst umsetzen**
- [ ] **Step 2: Startseite, Projektseite, Auswahl und Umschalter umsetzen**
- [ ] **Step 3: Im Browser prüfen**

Run: Dev-Server und Fake-Bunny wie Task 3, Login unter `http://localhost:8080/admin`, per Smoke-Test-Aufrufen zwei Projekte und drei einzelne Videos anlegen.
Expected: Startseite mit zwei Abschnitten. Umschalter wechselt Liste/Kacheln und überlebt Neuladen. Tooltips erscheinen nach 0,35 s. Auswahl von zwei Videos zeigt nur Verschieben und Papierkorb. Projektseite mit Brotkrumen, Zurück im Browser führt zur Startseite. Bei 375 px kein waagerechtes Scrollen. Konsole ohne Fehler und ohne CSP-Meldung.

- [ ] **Step 4: Commit**

```bash
git add server/views/ server/assets/admin.js server/assets/admin-ui.js server/assets/style.css
git commit -m "Admin im Transfer-Aufbau: Startseite, Projektseite, Kacheln und Liste"
```

---

### Task 8: Upload-Leiste und Drag & Drop

**Files:**
- Create: `server/assets/admin-upload.js`
- Modify: `server/assets/admin.js`, `server/views/admin.php` (Markup `#queue`, `#drop` wie Transfer)

**Interfaces:**
- Consumes: Task 3 (`POST /admin/videos`, `POST /admin/videos/<id>/versions`, `/admin/versions/<id>/upload-signature`, `/uploaded`), `tus.min.js`.
- Produces:
  - `enqueueUploads(files: File[], target: {projectId?: number|null, videoId?: number, title?: string, download?: string, noDownload?: boolean, password?: string}): void`. Mit `videoId` entsteht pro Datei eine neue Version (nur eine Datei erlaubt), sonst pro Datei ein neues Video. Titel bei mehreren Dateien: Dateiname ohne Endung, gekürzt auf 200 Zeichen.
  - `resumeUpload(versionId: number, file: File): void` für „Upload fortsetzen".
  - `initDrop(getTarget: () => {projectId: number|null}): void`.
- Die Queue lädt nacheinander, nicht parallel. Sie zeigt pro Datei Name, Prozent und Bytes, gesamt einen Balken, „Pause", „Fertige ausblenden", „Einklappen" wie Transfer. Abbrechen einer laufenden Datei bricht nur den TUS-Upload ab, das Video bleibt mit „Upload offen" stehen (wie heute).
- TUS-Optionen und `fingerprint` wie heute in `admin.js:92-125`, damit Fortsetzen mit derselben Datei an der alten Stelle weitermacht.
- `beforeunload` warnt, solange die Queue läuft.
- Drop: `dragenter` mit Dateien zeigt `#drop` mit „Loslassen zum Hochladen". Ein Drop ruft `enqueueUploads(files, {projectId})` mit Standardwerten (einzeln: `download 'off'`, kein Passwort, im Projekt: erbt). Nur Dateien mit `type` beginnend mit `video/` oder Endung `.mov`/`.mxf` werden angenommen, andere nennt ein Toast. Drop auf eine Videokachel verhält sich wie Drop auf die Seite. Auf der Seite „Papierkorb" ist Drop aus.
- Nach jedem fertigen Upload lädt die Ansicht neu.

- [ ] **Step 1: `admin-upload.js` umsetzen, Aktion „Upload fortsetzen" und `#btn-upload` (vorerst ein Dateiauswahl-Fenster mit Standardwerten) verdrahten**
- [ ] **Step 2: Im Browser prüfen**

Expected (Fake-Bunny nimmt TUS an): drei Dateien per Dialog in ein Projekt hochladen, Titel aus Dateinamen. Zwei Dateien auf die Startseite ziehen, sie erscheinen unter „Einzelne Videos". Eine Datei auf eine Videokachel ziehen, es entsteht ein neues einzelnes Video und keine Version. Eine `.txt` ziehen zeigt den Toast. Neue Version über die Icon-Aktion ergibt `v2`. Upload abbrechen und mit derselben Datei fortsetzen.

- [ ] **Step 3: Commit**

```bash
git add server/assets/admin-upload.js server/assets/admin.js server/views/admin.php
git commit -m "Admin: Upload-Leiste wie Transfer, mehrere Dateien, Drag & Drop"
```

---

### Task 9: Modals und Verschieben

**Files:**
- Create: `server/assets/admin-dialogs.js`
- Modify: `server/assets/admin.js` (Platzhalter ersetzen)

**Interfaces:**
- Consumes: Task 3 Routen, Task 7 (`h`, `api`, `state`, `render`, `#dlg`), Task 8 (`enqueueUploads`). `#btn-upload` öffnet ab hier `openUploadDialog`.
- Produces (Exporte):
  - `openUploadDialog({projectId: number|null})`: Felder nach Spec („Modal Video hochladen"). Zielauswahl: „Einzelnes Video" plus alle Projekte aus `state.data`. Bei mehr als einer Datei fällt das Titelfeld weg. Absenden ruft `enqueueUploads(files, {projectId, title, download, noDownload, password})` und schließt den Dialog.
  - `openNewVersionDialog(video)`: nur Datei, ruft `enqueueUploads([file], {videoId})`.
  - `openProjectDialog(project|null)`: Titel, Download, Passwort (neu: Feld, bearbeiten: behalten / neu setzen / entfernen mit Hinweis „meldet alle Kunden des Projekts ab, auch auf den Einzel-Links").
  - `openVideoDialog(videoId)`: lädt `GET /admin/videos/<id>`. Im Projekt: Titel und Schalter „Kein Download für dieses Video". Einzeln: Titel, Download, Passwort wie heute. Darunter Versionsliste: `v<n>`, Datum, Status, Kommentare, Aufrufe, Icon-Aktionen EDL (nur mit fps), Framerate nachtragen (nur ohne fps, Feld wie heute), Papierkorb (deaktiviert bei der letzten Version).
  - `openMoveDialog(videoIds)`: Ziel „Einzelnes Video" oder Projekt. Warntext vor dem Bestätigen: in ein Projekt mit mindestens einem Video mit eigenem Passwort → „<n> Video(s) verlieren ihr eigenes Passwort und nutzen das Passwort des Projekts." Heraus → „Die Videos haben danach kein Passwort. Der Download bleibt wie bisher."
  - Bestätigung für Papierkorb: `confirmDialog(text): Promise<boolean>` (statt `window.confirm`).

Alle Modals nutzen `<dialog class="dlg">`, schließen mit Esc, zeigen Fehler aus der API in `.msg` im Dialog.

- [ ] **Step 1: Dialoge umsetzen und Platzhalter ersetzen**
- [ ] **Step 2: Im Browser prüfen**

Expected: Projekt anlegen, bearbeiten, Passwort setzen. Video im Projekt bearbeiten zeigt nur Titel und Schalter. Verschieben eines Videos mit Passwort in ein Projekt zeigt die Warnung, danach `has_password = false` in der Liste. Versionsliste zeigt v1 und v2, der Papierkorb-Button bei der einzigen Version ist deaktiviert. Esc schließt jeden Dialog.

- [ ] **Step 3: Commit**

```bash
git add server/assets/admin-dialogs.js server/assets/admin.js
git commit -m "Admin: Modals für Upload, Version, Projekt, Video und Verschieben"
```

---

### Task 10: Papierkorb im Admin

**Files:**
- Modify: `server/assets/admin.js`, `server/assets/admin-dialogs.js`, `server/assets/style.css`

**Interfaces:**
- Consumes: Task 4 Routen, Task 7 und 9 (`confirmDialog`).
- Produces: Route `#/papierkorb`. Aktion „In den Papierkorb" in Auswahlleiste und Zeile (mit `confirmDialog`), und für Versionen im Video-Dialog.

Papierkorb-Seite: Titel „Papierkorb", rechts `.btn--ghost.btn--danger` „Papierkorb leeren". Liste mit Typ-Icon, Titel, bei Videos und Versionen der übergeordnete Titel, Datum, „wird am <Datum> gelöscht". Mehrfachauswahl mit Aktionen „Wiederherstellen" und „Endgültig löschen" (Bestätigung: „Löscht <n> Elemente samt Kommentaren und die Videos bei Bunny. Das lässt sich nicht rückgängig machen."). Leerer Papierkorb zeigt `.empty` „Der Papierkorb ist leer." und den Satz „Alles hier wird nach <TRASH_DAYS> Tagen endgültig gelöscht."

- [ ] **Step 1: Seite und Aktionen umsetzen**
- [ ] **Step 2: Im Browser prüfen**

Expected: Projekt in den Papierkorb, es verschwindet von der Startseite, steht als ein Eintrag im Papierkorb, `/p/<slug>` und die Video-Links darin geben 404. Wiederherstellen holt es mit Videos zurück. Endgültig löschen ruft beim Fake-Bunny `DELETE` (`/_fake/deleted` zählt hoch).

- [ ] **Step 3: Commit**

```bash
git add server/assets/
git commit -m "Admin: Papierkorb mit Wiederherstellen und endgültigem Löschen"
```

---

### Task 11: README, Deploy und Abschlussprüfung

**Files:**
- Modify: `README.md` (Aufbau, neue Dateien, Begriffe, Cronjob, erster Start), `server/config.sample.php` (`TRASH_DAYS`), `deploy.sh` (prüfen, dass `cron.php`, `migrate.php`, `model.php` und neue Assets mitgehen)

- [ ] **Step 1: README ergänzen**

Abschnitte: „Projekte, Videos, Versionen" (die Begriffstabelle aus der Spec), „Erster Start nach dem Umbau" (alte Tabellen heißen danach `legacy_projects` und `legacy_comments`, alte Links liefern 404, alte Bunny-Videos bleiben in der Library), „Cronjob (einmalig)" mit der Zeile `23 4 * * * php /var/www/virtual/<user>/html/review/cron.php`.

- [ ] **Step 2: Volle Testläufe**

Run: `php server/tests/unit.php` und Smoke wie Task 3
Expected: beide ohne `FAIL`.

- [ ] **Step 3: Erster Start auf einer Datenbank im alten Format**

Run: Mit `git stash`-freiem Checkout von `main` eine Smoke-Datenbank im alten Format erzeugen (Dev-Server auf `main` starten, ein Review anlegen), dann den Branch auschecken und den Dev-Server mit derselben `config.test.php` neu starten, `/admin` öffnen.
Expected: Admin lädt ohne Fehler, Startseite leer, `sqlite3 <DB> '.tables'` zeigt `legacy_projects`, `legacy_comments`, `projects`, `videos`, `versions`, `comments`.

- [ ] **Step 4: Commit**

```bash
git add README.md server/config.sample.php deploy.sh
git commit -m "README: Projekte, Versionen, erster Start und Cronjob"
```

Deploy, Cronjob auf dem Uberspace und das Mergen nach `main` bleiben bei Max. Danach einen Eintrag in `BRAIN/log.md` schreiben.
