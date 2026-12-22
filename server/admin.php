<?php
declare(strict_types=1);

/**
 * Admin-Endpunkte. Alle hinter require_admin() + require_csrf().
 * Schreibende Zugriffe laufen durchgängig über POST mit eindeutigen Pfaden —
 * PHP liest Bodies von PUT/PATCH/DELETE nur umständlich.
 */

/** POST /admin/login */
function handle_login(array $body): never {
    // Zehn Fehlversuche pro Stunde und IP. Ohne die Bremse ist ein einzelnes
    // Passwort das einzige, was zwischen dem Internet und allen Kundenvideos
    // steht. Gezählt werden nur Fehlschläge — sonst sperrt sich der Betreiber
    // durch normales Arbeiten selbst aus.
    if (rate_limit_exceeded('login', 10)) {
        json_fail(429, 'Zu viele fehlgeschlagene Login-Versuche. Bitte in einer Stunde erneut versuchen.');
    }
    if (!login((string)($body['password'] ?? ''), (string)($body['code'] ?? ''))) {
        rate_limit_count('login');
        json_fail(401, totp_enabled() ? 'Passwort oder Code falsch' : 'Passwort falsch');
    }
    json_out(['ok' => true, 'csrf' => csrf_token()]);
}

/** POST /admin/logout */
function handle_logout(): never {
    logout();
    json_out(['ok' => true]);
}

function parse_download_mode(mixed $value): ?string {
    $value = (string)$value;
    return in_array($value, ['off', 'mp4', 'original', 'both'], true) ? $value : null;
}

/**
 * Download eines Videos im Projekt: 'inherit' (wie das Projekt) oder ein
 * eigener Modus. Ältere Aufrufer schicken noch den Schalter no_download.
 */
function parse_download_override(array $body): ?string {
    if (array_key_exists('download_override', $body)) {
        $value = (string)$body['download_override'];
        return $value === 'inherit' ? 'inherit' : parse_download_mode($value);
    }
    return !empty($body['no_download']) ? 'off' : 'inherit';
}

/** Eingabe von Titel prüfen, getrimmt zurückgeben. */
function parse_title(mixed $value): string {
    $title = trim((string)$value);
    if ($title === '' || mb_strlen($title) > 200) {
        json_fail(422, 'Bitte einen Titel angeben (max. 200 Zeichen).');
    }
    return $title;
}

/** Projekt für den Admin. Ein Projekt im Papierkorb gibt es hier nicht. */
function admin_project(int $id): array {
    $p = find_project($id);
    if (!$p || $p['trashed_at'] !== null) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    return $p;
}

/** Video für den Admin. Im Papierkorb, selbst oder über das Projekt, gibt es das Video hier nicht. */
function admin_video(int $id): array {
    $v = find_video($id);
    if (!$v || video_is_trashed($v)) {
        json_fail(404, 'Video nicht gefunden');
    }
    return $v;
}

function admin_version(int $id): array {
    $ver = find_version($id);
    if (!$ver || $ver['trashed_at'] !== null) {
        json_fail(404, 'Version nicht gefunden');
    }
    admin_video((int)$ver['video_id']);
    return $ver;
}

function share_base(): string {
    return rtrim((string)config()['PUBLIC_BASE_URL'], '/');
}

/** Passwortwunsch des Admins: [neuer Hash, Erhöhung von password_version]. */
function parse_password_action(array $body, ?string $currentHash): array {
    switch ((string)($body['password_action'] ?? '')) {
        case 'keep':
            return [$currentHash, 0];
        case 'set':
            $password = (string)($body['password'] ?? '');
            if ($password === '' || mb_strlen($password) > 200) {
                json_fail(422, 'Bitte ein neues Passwort angeben (max. 200 Zeichen).');
            }
            return [password_hash($password, PASSWORD_DEFAULT), 1];
        case 'remove':
            return [null, 1];
        default:
            json_fail(422, 'Ungültige Passwort-Aktion.');
    }
}

/** Neue Slugs für Projekte und Videos. UNIQUE würde eine Kollision sonst als 500 melden. */
function new_slug(string $table): string {
    do {
        $slug = random_slug();
    } while (db_one("SELECT 1 FROM {$table} WHERE slug = :s", [':s' => $slug]) !== null);
    return $slug;
}

/* ---------- Karten ---------- */

/** Aktuelle Version mit frischem Bunny-Stand und nachgeholter Framerate. */
function admin_current_version(int $videoId): ?array {
    $ver = current_version($videoId);
    return $ver === null ? null : backfill_fps(refresh_version_status($ver));
}

/** Video mit aktueller Version und Zählern für Bibliothek und Projektansicht. */
function video_card(array $video, ?array $project): array {
    $ver = admin_current_version((int)$video['id']);
    $sums = db_one(
        'SELECT COALESCE(SUM(view_count), 0) AS views, MAX(last_viewed_at) AS last
           FROM versions WHERE video_id = :v AND trashed_at IS NULL',
        [':v' => (int)$video['id']]
    );
    return [
        'id'                 => (int)$video['id'],
        'slug'               => $video['slug'],
        'title'              => $video['title'],
        'project_id'         => $video['project_id'] === null ? null : (int)$video['project_id'],
        'download'           => $video['download'],
        'no_download'        => (string)$video['download_override'] === 'off',
        'download_override'  => (string)$video['download_override'],
        'project_download'   => $project === null ? null : (string)$project['download'],
        'effective_download' => effective_download($video, $project),
        'has_password'       => $project !== null
            ? $project['password_hash'] !== null
            : $video['password_hash'] !== null,
        'version'            => $ver === null ? null : [
            'id'           => (int)$ver['id'],
            'number'       => (int)$ver['number'],
            'video_status' => $ver['video_status'],
            'fps'          => $ver['fps'] === null ? null : (float)$ver['fps'],
            'created_at'   => $ver['created_at'],
        ],
        'open_count'         => $ver === null ? 0 : open_comment_count((int)$ver['id']),
        'comment_count'      => $ver === null ? 0 : comment_count((int)$ver['id']),
        'view_count'         => (int)$sums['views'],
        'last_viewed_at'     => $sums['last'],
        'thumb'              => $ver === null ? null : thumbnail_url($ver),
    ];
}

/** Videos eines Projekts ohne Papierkorb, neueste Version zuerst. */
function project_video_cards(array $project): array {
    $videos = db_all(
        'SELECT * FROM videos WHERE project_id = :p AND trashed_at IS NULL',
        [':p' => (int)$project['id']]
    );
    return sort_video_cards(array_map(fn(array $v) => video_card($v, $project), $videos));
}

/** Nach Datum der aktuellen Version absteigend, Videos ohne Version zuletzt. */
function sort_video_cards(array $cards): array {
    usort($cards, fn(array $a, array $b) =>
        strcmp((string)($b['version']['created_at'] ?? ''), (string)($a['version']['created_at'] ?? ''))
        ?: $b['id'] <=> $a['id']);
    return $cards;
}

function project_card(array $project, ?array $cards = null): array {
    $cards ??= project_video_cards($project);
    $open = 0;
    $thumbs = [];
    $dates = [];
    foreach ($cards as $c) {
        $open += $c['open_count'];
        if ($c['version'] !== null) {
            $dates[] = $c['version']['created_at'];
        }
        if ($c['thumb'] !== null && count($thumbs) < 4) {
            $thumbs[] = $c['thumb'];
        }
    }
    // Ohne aktuelle Version zählt das Anlagedatum des Projekts.
    $updated = $dates ? max($dates) : $project['created_at'];
    return [
        'id'           => (int)$project['id'],
        'slug'         => $project['slug'],
        'title'        => $project['title'],
        'download'     => $project['download'],
        'has_password' => $project['password_hash'] !== null,
        'video_count'  => count($cards),
        'open_count'   => $open,
        'updated_at'   => $updated,
        'thumbs'       => $thumbs,
    ];
}

/* ---------- Bibliothek und Projekte ---------- */

/** GET /admin/library, Projekte und Einzelne Videos ohne Papierkorb. */
function handle_library(): never {
    $projects = [];
    foreach (db_all('SELECT * FROM projects WHERE trashed_at IS NULL') as $p) {
        $projects[] = project_card($p);
    }
    usort($projects, fn(array $a, array $b) => strcmp($b['updated_at'], $a['updated_at']) ?: $b['id'] <=> $a['id']);

    $singles = db_all('SELECT * FROM videos WHERE project_id IS NULL AND trashed_at IS NULL');
    $videos = sort_video_cards(array_map(fn(array $v) => video_card($v, null), $singles));

    json_out(['projects' => $projects, 'videos' => $videos, 'share_base' => share_base()]);
}

/**
 * GET /admin/links: alle Kunden-Links auf einen Blick, wie in Transfer.
 * Projekte und alle Videos (einzeln und in Projekten), ohne Papierkorb.
 */
function handle_links(): never {
    $projects = [];
    $videos = [];
    foreach (db_all('SELECT * FROM projects WHERE trashed_at IS NULL ORDER BY title COLLATE NOCASE') as $p) {
        $cards = project_video_cards($p);
        $projects[] = project_card($p, $cards);
        foreach ($cards as $c) {
            $videos[] = $c + ['project_title' => $p['title']];
        }
    }
    foreach (db_all('SELECT * FROM videos WHERE project_id IS NULL AND trashed_at IS NULL') as $v) {
        $videos[] = video_card($v, null) + ['project_title' => null];
    }
    json_out(['projects' => $projects, 'videos' => sort_video_cards($videos), 'share_base' => share_base()]);
}

/** GET /admin/projects/<id> */
function handle_get_project(int $id): never {
    $p = admin_project($id);
    $cards = project_video_cards($p);
    json_out(['project' => project_card($p, $cards), 'videos' => $cards, 'share_base' => share_base()]);
}

/** POST /admin/projects */
function handle_create_project(array $body): never {
    $title = parse_title($body['title'] ?? '');
    $download = parse_download_mode($body['download'] ?? 'off');
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    $password = (string)($body['password'] ?? '');
    if (mb_strlen($password) > 200) {
        json_fail(422, 'Passwort zu lang (max. 200 Zeichen).');
    }
    $slug = new_slug('projects');
    db_run(
        'INSERT INTO projects (slug, title, download, password_hash, created_at)
         VALUES (:slug, :title, :dl, :pw, :created)',
        [
            ':slug'    => $slug,
            ':title'   => $title,
            ':dl'      => $download,
            ':pw'      => $password === '' ? null : password_hash($password, PASSWORD_DEFAULT),
            ':created' => now_iso(),
        ]
    );
    json_out([
        'ok'   => true,
        'id'   => db()->lastInsertRowID(),
        'slug' => $slug,
        'url'  => share_base() . '/p/' . $slug,
    ], 201);
}

/**
 * POST /admin/projects/<id>
 *
 * Jede Änderung am Passwort erhöht password_version. Damit enden alle
 * Freigaben, auch die von Kunden, die das alte Passwort kennen.
 */
function handle_update_project(int $id, array $body): never {
    $p = admin_project($id);
    $title = parse_title($body['title'] ?? '');
    $download = parse_download_mode($body['download'] ?? null);
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    [$hash, $bump] = parse_password_action($body, $p['password_hash']);

    db_run(
        'UPDATE projects
            SET title = :title, download = :dl, password_hash = :pw,
                password_version = password_version + :bump
          WHERE id = :id',
        [':title' => $title, ':dl' => $download, ':pw' => $hash, ':bump' => $bump, ':id' => $id]
    );
    json_out(['ok' => true]);
}

/* ---------- Videos und Versionen ---------- */

/**
 * Framerate und Start-Timecode beim Anlegen einer Version, z. B. aus Resolve.
 * Beides optional. Ohne Werte bleibt es wie beim Upload im Browser: fps kommt
 * später von Bunny, der Start ist 01:00:00:00. Rückgabe: [fps|null, start_tc].
 */
function parse_fps_start(array $body): array {
    $fps = $body['fps'] ?? null;
    $tc  = $body['start_tc'] ?? null;
    if ($fps === null) {
        if ($tc !== null) {
            json_fail(422, 'Ein Start-Timecode braucht eine Framerate.');
        }
        return [null, '01:00:00:00'];
    }
    if (!is_numeric($fps) || (float)$fps < 1 || (float)$fps > 120) {
        json_fail(422, 'Framerate zwischen 1 und 120 angeben, z. B. 25 oder 23.976.');
    }
    $tc = $tc === null ? '01:00:00:00' : (string)$tc;
    if (!valid_timecode_format($tc)) {
        json_fail(422, 'Start-Timecode im Format HH:MM:SS:FF angeben.');
    }
    if (tc_to_frames($tc, tc_base((float)$fps)) === null) {
        json_fail(422, 'Die Frames im Start-Timecode passen nicht zur Framerate.');
    }
    return [(float)$fps, $tc];
}

/**
 * Legt bei Bunny ein Video für eine neue Version an und trägt die Version ein.
 * Scheitert Bunny, entsteht kein Eintrag. Die Nummer zählt über alle Versionen
 * inklusive Papierkorb, damit sie nie doppelt vergeben wird.
 * Rückgabe: [version_id, number, upload].
 */
function create_version(array $video, string $filename, ?float $fps = null, string $startTc = '01:00:00:00'): array {
    $number = (int)(db_one(
        'SELECT COALESCE(MAX(number), 0) AS n FROM versions WHERE video_id = :v',
        [':v' => (int)$video['id']]
    )['n']) + 1;
    try {
        $guid = bunny_create_video($video['title'] . ' v' . $number);
    } catch (BunnyError $e) {
        json_fail(502, $e->getMessage());
    }
    db_run(
        'INSERT INTO versions (video_id, number, bunny_guid, video_status, original_ext, fps, start_tc, created_at)
         VALUES (:v, :n, :guid, \'uploading\', :ext, :fps, :tc, :created)',
        [
            ':v'       => (int)$video['id'],
            ':n'       => $number,
            ':guid'    => $guid,
            ':ext'     => original_extension($filename),
            ':fps'     => $fps,
            ':tc'      => $startTc,
            ':created' => now_iso(),
        ]
    );
    return [db()->lastInsertRowID(), $number, bunny_upload_signature($guid)];
}

/**
 * POST /admin/videos
 *
 * Mit project_id gehört das Video ins Projekt, Download und Passwort kommen
 * dann vom Projekt und werden hier ignoriert. Ohne project_id ist es ein
 * Einzelnes Video mit eigenem Link. Der Browser lädt danach mit der Signatur
 * direkt zu Bunny hoch, die Datei läuft nie über diesen Server.
 */
function handle_create_video(array $body): never {
    $title = parse_title($body['title'] ?? '');
    [$fps, $startTc] = parse_fps_start($body);
    $projectId = $body['project_id'] ?? null;
    $download = 'off';
    $hash = null;
    $override = 'inherit';

    if ($projectId !== null) {
        if (!is_int($projectId) && !(is_string($projectId) && ctype_digit($projectId))) {
            json_fail(422, 'Ungültiges Projekt.');
        }
        $project = find_project((int)$projectId);
        if (!$project || $project['trashed_at'] !== null) {
            json_fail(422, 'Das Projekt gibt es nicht oder es liegt im Papierkorb.');
        }
        $projectId = (int)$project['id'];
        $override = parse_download_override($body);
        if ($override === null) {
            json_fail(422, 'Ungültige Download-Option.');
        }
    } else {
        $download = parse_download_mode($body['download'] ?? 'off');
        if ($download === null) {
            json_fail(422, 'Ungültige Download-Option.');
        }
        $password = (string)($body['password'] ?? '');
        if (mb_strlen($password) > 200) {
            json_fail(422, 'Passwort zu lang (max. 200 Zeichen).');
        }
        $hash = $password === '' ? null : password_hash($password, PASSWORD_DEFAULT);
    }

    // Erst das Video bei Bunny. Scheitert Bunny, soll kein Eintrag entstehen.
    $slug = new_slug('videos');
    $number = 1;
    try {
        $guid = bunny_create_video($title . ' v' . $number);
    } catch (BunnyError $e) {
        json_fail(502, $e->getMessage());
    }

    $now = now_iso();
    db()->exec('BEGIN IMMEDIATE');
    try {
        db_run(
            'INSERT INTO videos (slug, title, project_id, download, no_download, download_override, password_hash, created_at)
             VALUES (:slug, :title, :pid, :dl, :nd, :ov, :pw, :created)',
            [':slug' => $slug, ':title' => $title, ':pid' => $projectId, ':dl' => $download,
             ':nd' => $override === 'off' ? 1 : 0, ':ov' => $override, ':pw' => $hash, ':created' => $now]
        );
        $videoId = db()->lastInsertRowID();
        db_run(
            'INSERT INTO versions (video_id, number, bunny_guid, video_status, original_ext, fps, start_tc, created_at)
             VALUES (:v, :n, :guid, \'uploading\', :ext, :fps, :tc, :created)',
            [':v' => $videoId, ':n' => $number, ':guid' => $guid,
             ':ext' => original_extension((string)($body['filename'] ?? '')),
             ':fps' => $fps, ':tc' => $startTc, ':created' => $now]
        );
        $versionId = db()->lastInsertRowID();
        db()->exec('COMMIT');
    } catch (Throwable $err) {
        db()->exec('ROLLBACK');
        throw $err;
    }

    $url = $projectId === null
        ? share_base() . '/r/' . $slug
        : share_base() . '/p/' . $project['slug'] . '/' . $slug;
    json_out([
        'ok'         => true,
        'id'         => $videoId,
        'slug'       => $slug,
        'url'        => $url,
        'version_id' => $versionId,
        'upload'     => bunny_upload_signature($guid),
    ], 201);
}

/** GET /admin/videos/<id> */
function handle_get_video(int $id): never {
    $video = admin_video($id);
    $project = $video['project_id'] === null ? null : find_project((int)$video['project_id']);
    $versions = [];
    foreach (video_versions($id) as $ver) {
        $ver = backfill_fps(refresh_version_status($ver));
        $versions[] = [
            'id'            => (int)$ver['id'],
            'number'        => (int)$ver['number'],
            'video_status'  => $ver['video_status'],
            'fps'           => $ver['fps'] === null ? null : (float)$ver['fps'],
            'start_tc'      => $ver['start_tc'],
            'created_at'    => $ver['created_at'],
            'comment_count' => comment_count((int)$ver['id']),
            'view_count'    => (int)$ver['view_count'],
        ];
    }
    json_out(['video' => video_card($video, $project), 'versions' => $versions]);
}

/**
 * POST /admin/videos/<id>
 *
 * Im Projekt gilt das Passwort des Projekts. Hier ändern sich nur Titel und
 * der eigene Download (oder 'inherit'). Ein Einzelnes Video hat beides selbst.
 */
function handle_update_video(int $id, array $body): never {
    $v = admin_video($id);
    $title = parse_title($body['title'] ?? '');

    if ($v['project_id'] !== null) {
        $override = parse_download_override($body);
        if ($override === null) {
            json_fail(422, 'Ungültige Download-Option.');
        }
        db_run(
            'UPDATE videos SET title = :title, download_override = :ov, no_download = :nd WHERE id = :id',
            [':title' => $title, ':ov' => $override, ':nd' => $override === 'off' ? 1 : 0, ':id' => $id]
        );
        json_out(['ok' => true]);
    }

    $download = parse_download_mode($body['download'] ?? null);
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    [$hash, $bump] = parse_password_action($body, $v['password_hash']);
    db_run(
        'UPDATE videos
            SET title = :title, download = :dl, no_download = 0, download_override = \'inherit\', password_hash = :pw,
                password_version = password_version + :bump
          WHERE id = :id',
        [':title' => $title, ':dl' => $download, ':pw' => $hash, ':bump' => $bump, ':id' => $id]
    );
    json_out(['ok' => true]);
}

/** POST /admin/videos/<id>/versions */
function handle_create_version(int $videoId, array $body): never {
    $video = admin_video($videoId);
    [$fps, $startTc] = parse_fps_start($body);
    [$versionId, $number, $upload] = create_version($video, (string)($body['filename'] ?? ''), $fps, $startTc);
    json_out(['ok' => true, 'version_id' => $versionId, 'number' => $number, 'upload' => $upload], 201);
}

/**
 * POST /admin/videos/move
 *
 * Ins Projekt: das Video übernimmt dessen Einstellungen, sein eigenes
 * Passwort entfällt. Aus dem Projekt heraus behält es den bisher wirksamen
 * Download, der Schalter „kein Download" wird dabei fest eingerechnet. Jede
 * Bewegung erhöht password_version, damit alte Freigaben enden.
 */
function handle_move_videos(array $body): never {
    $ids = $body['ids'] ?? null;
    if (!is_array($ids) || $ids === []) {
        json_fail(422, 'Bitte mindestens ein Video auswählen.');
    }
    $target = $body['project_id'] ?? null;
    if ($target !== null) {
        $project = is_int($target) ? find_project($target) : null;
        if (!$project || $project['trashed_at'] !== null) {
            json_fail(422, 'Das Projekt gibt es nicht oder es liegt im Papierkorb.');
        }
    }

    $moved = 0;
    db()->exec('BEGIN IMMEDIATE');
    try {
        foreach ($ids as $id) {
            $v = is_int($id) ? find_video($id) : null;
            if (!$v || video_is_trashed($v)) {
                continue;
            }
            // Liegt das Video schon am Ziel, bleiben seine Einstellungen unangetastet.
            $current = $v['project_id'] === null ? null : (int)$v['project_id'];
            if ($current === $target) {
                continue;
            }
            if ($target !== null) {
                // Zwischen Projekten bleibt der eigene Download. Ein Einzelnes
                // Video startet im Projekt mit dem Download des Projekts.
                db_run(
                    'UPDATE videos SET project_id = :p, password_hash = NULL, password_version = password_version + 1,
                            download_override = CASE WHEN project_id IS NULL THEN \'inherit\' ELSE download_override END,
                            no_download = CASE WHEN project_id IS NULL THEN 0 ELSE no_download END
                      WHERE id = :id',
                    [':p' => $target, ':id' => (int)$v['id']]
                );
            } else {
                $old = $v['project_id'] === null ? null : find_project((int)$v['project_id']);
                db_run(
                    'UPDATE videos
                        SET project_id = NULL, download = :dl, no_download = 0, download_override = \'inherit\', password_hash = NULL,
                            password_version = password_version + 1
                      WHERE id = :id',
                    [':dl' => effective_download($v, $old), ':id' => (int)$v['id']]
                );
            }
            $moved++;
        }
        db()->exec('COMMIT');
    } catch (Throwable $err) {
        db()->exec('ROLLBACK');
        throw $err;
    }
    json_out(['ok' => true, 'moved' => $moved]);
}

/** GET /admin/versions/<id>/upload-signature, für „Upload fortsetzen". */
function handle_upload_signature(int $id): never {
    $ver = admin_version($id);
    if ($ver['video_status'] !== 'uploading') {
        json_fail(409, 'Das Video ist schon hochgeladen.');
    }
    json_out(['upload' => bunny_upload_signature($ver['bunny_guid'])]);
}

/** POST /admin/versions/<id>/uploaded. Mehrfach aufrufbar. */
function handle_mark_uploaded(int $id): never {
    admin_version($id);
    db_run(
        'UPDATE versions SET video_status = \'encoding\' WHERE id = :id AND video_status = \'uploading\'',
        [':id' => $id]
    );
    json_out(['ok' => true]);
}

/**
 * POST /admin/versions/<id>
 *
 * Trägt nur die Framerate nach, solange Bunny keine geliefert hat: ein
 * falscher Wert von Hand würde jede EDL verschieben.
 */
function handle_update_version(int $id, array $body): never {
    $ver = admin_version($id);
    if ($ver['fps'] !== null) {
        json_fail(422, 'Die Framerate kommt von Bunny und ist nicht änderbar.');
    }
    $fps = $body['fps'] ?? null;
    if (!is_numeric($fps) || (float)$fps < 1 || (float)$fps > 120) {
        json_fail(422, 'Framerate zwischen 1 und 120 angeben, z. B. 25 oder 23.976.');
    }
    if (tc_to_frames($ver['start_tc'], tc_base((float)$fps)) === null) {
        json_fail(422, 'Die Frames im Start-Timecode passen nicht zur Framerate.');
    }
    db_run('UPDATE versions SET fps = :f WHERE id = :id', [':f' => (float)$fps, ':id' => $id]);
    json_out(['ok' => true]);
}

/**
 * GET /admin/versions/<id>/edl
 *
 * Kommentare der Version als Resolve-Marker. Der Admin zeigt den Knopf erst,
 * wenn die Framerate bekannt ist. Die 409 fängt nur direkte Aufrufe ab.
 */
function handle_export_edl(int $id): never {
    $ver = admin_version($id);
    $video = find_video((int)$ver['video_id']);
    if ($ver['fps'] === null) {
        json_fail(409, 'Die Framerate fehlt. Bitte in der Versionsliste eintragen.');
    }
    $name = $video['title'] . ' v' . $ver['number'];
    $edl = build_edl($name, (float)$ver['fps'], $ver['start_tc'], version_comments($id));
    if ($edl === null) {
        json_fail(409, 'Der Start-Timecode passt nicht zur Framerate.');
    }
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . download_filename($name, '.edl') . '"');
    echo $edl;
    exit;
}

/**
 * GET /admin/versions/<id>/comments
 *
 * Für die Resolve-Anbindung: Kommentare samt Framerate und Start-Timecode,
 * damit das Skript die Marker selbst setzen kann.
 */
function handle_version_comments(int $id): never {
    $ver = backfill_fps(refresh_version_status(admin_version($id)));
    json_out([
        'version' => [
            'id'       => (int)$ver['id'],
            'video_id' => (int)$ver['video_id'],
            'number'   => (int)$ver['number'],
            'fps'      => $ver['fps'] === null ? null : (float)$ver['fps'],
            'start_tc' => $ver['start_tc'],
        ],
        'comments' => version_comments($id),
    ]);
}

/** Prüft die Änderungen aus dem Body: [{id, done}, ...], 1 bis 500 Einträge. */
function parse_done_changes(mixed $changes): ?array {
    if (!is_array($changes) || !array_is_list($changes) || !$changes || count($changes) > 500) {
        return null;
    }
    $out = [];
    foreach ($changes as $c) {
        if (!is_array($c) || !is_int($c['id'] ?? null) || $c['id'] < 1 || !is_bool($c['done'] ?? null)) {
            return null;
        }
        $out[] = ['id' => $c['id'], 'done' => $c['done']];
    }
    return $out;
}

/**
 * POST /admin/versions/<id>/comments/done
 *
 * Für die Resolve-Anbindung: Erledigt-Status aus den Markern der Timeline.
 */
function handle_set_comments_done(int $id, array $body): never {
    admin_version($id);
    $changes = parse_done_changes($body['changes'] ?? null);
    if ($changes === null) {
        json_fail(422, 'Ungültige Änderungen');
    }
    json_out(['ok' => true] + set_comments_done($id, $changes));
}

/** POST /admin/comments/<id>/delete */
function handle_delete_comment(int $id): never {
    db_run('DELETE FROM comments WHERE id = :id', [':id' => $id]);
    if (db()->changes() === 0) {
        json_fail(404, 'Kommentar nicht gefunden');
    }
    json_out(['ok' => true]);
}

/* ---------- Papierkorb ---------- */

/** Prüft die Auswahl aus dem Body: [{type, id}, ...], mindestens ein Eintrag. */
function parse_trash_items(mixed $items): array {
    if (!is_array($items) || !$items || count($items) > 500) {
        json_fail(422, 'Bitte mindestens einen Eintrag auswählen.');
    }
    $out = [];
    foreach ($items as $item) {
        if (!is_array($item) || !in_array($item['type'] ?? null, ['project', 'video', 'version'], true) || !is_int($item['id'] ?? null)) {
            json_fail(422, 'Ungültige Auswahl.');
        }
        $out[] = ['type' => $item['type'], 'id' => $item['id']];
    }
    return $out;
}

/** GET /admin/trash */
function handle_trash_list(): never {
    json_out(['items' => trash_list(), 'trash_days' => (int)config()['TRASH_DAYS']]);
}

/** POST /admin/trash */
function handle_trash(array $body): never {
    $items = parse_trash_items($body['items'] ?? null);
    try {
        $n = trash_items($items);
    } catch (TrashError $e) {
        json_fail(422, $e->getMessage());
    }
    json_out(['ok' => true, 'trashed' => $n]);
}

/** POST /admin/trash/restore */
function handle_trash_restore(array $body): never {
    json_out(['ok' => true, 'restored' => trash_restore(parse_trash_items($body['items'] ?? null))]);
}

/** POST /admin/trash/purge, mit {items} oder {all: true} für „Papierkorb leeren". */
function handle_trash_purge(array $body): never {
    $purged = ($body['all'] ?? false) === true
        ? trash_purge(null, 0)
        : trash_purge(parse_trash_items($body['items'] ?? null));
    json_out(['ok' => true, 'purged' => $purged]);
}
