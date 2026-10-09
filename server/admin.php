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
    if (!login((string)($body['password'] ?? ''))) {
        rate_limit_count('login');
        json_fail(401, 'Passwort falsch');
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
    return in_array($value, ['off', 'mp4', 'original'], true) ? $value : null;
}

function find_project_by_id(int $id): array {
    $p = db_one('SELECT * FROM projects WHERE id = :id', [':id' => $id]);
    if (!$p) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    return $p;
}

/** GET /admin/projects */
function handle_list_projects(): never {
    $projects = db_all('SELECT * FROM projects ORDER BY created_at DESC');
    $out = [];
    foreach ($projects as $p) {
        $p = backfill_fps(refresh_video_status($p));
        $counts = db_one(
            'SELECT COUNT(*) AS total, SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS open
               FROM comments WHERE project_id = :pid',
            [':pid' => (int)$p['id']]
        );
        $out[] = [
            'id'            => (int)$p['id'],
            'slug'          => $p['slug'],
            'title'         => $p['title'],
            'video_status'  => $p['video_status'],
            'download'      => $p['download'],
            'has_password'  => $p['password_hash'] !== null,
            'created_at'    => $p['created_at'],
            'fps'            => $p['fps'] === null ? null : (float)$p['fps'],
            'start_tc'       => $p['start_tc'],
            'view_count'     => (int)$p['view_count'],
            'last_viewed_at' => $p['last_viewed_at'],
            'comment_count' => (int)($counts['total'] ?? 0),
            'open_count'    => (int)($counts['open'] ?? 0),
        ];
    }
    json_out(['projects' => $out, 'share_base' => rtrim((string)config()['PUBLIC_BASE_URL'], '/')]);
}

/**
 * POST /admin/projects
 *
 * Legt zuerst das Video bei Bunny an, dann den Eintrag. Scheitert Bunny,
 * entsteht kein Eintrag. Der Browser lädt danach mit der Signatur direkt
 * zu Bunny hoch, die Datei läuft nie über diesen Server.
 */
function handle_create_project(array $body): never {
    $title = trim((string)($body['title'] ?? ''));
    if ($title === '' || mb_strlen($title) > 200) {
        json_fail(422, 'Bitte einen Titel angeben (max. 200 Zeichen).');
    }
    $download = parse_download_mode($body['download'] ?? 'off');
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    $password = (string)($body['password'] ?? '');
    if (mb_strlen($password) > 200) {
        json_fail(422, 'Passwort zu lang (max. 200 Zeichen).');
    }
    // Nur die Endung, sie gibt dem Original beim Download den richtigen Typ.
    $ext = original_extension((string)($body['filename'] ?? ''));

    try {
        $guid = bunny_create_video($title);
    } catch (BunnyError $e) {
        json_fail(502, $e->getMessage());
    }

    // Kollision ist bei 16 Zeichen aus 31 Zeichen (~79 Bit) praktisch
    // ausgeschlossen, aber UNIQUE würde sonst eine 500 werfen statt einer
    // brauchbaren Meldung.
    do {
        $slug = random_slug();
    } while (db_one('SELECT 1 FROM projects WHERE slug = :s', [':s' => $slug]) !== null);

    db_run(
        'INSERT INTO projects (slug, title, bunny_guid, video_status, download, password_hash, original_ext, created_at)
         VALUES (:slug, :title, :guid, \'uploading\', :dl, :pw, :ext, :created)',
        [
            ':slug'    => $slug,
            ':title'   => $title,
            ':guid'    => $guid,
            ':dl'      => $download,
            ':pw'      => $password === '' ? null : password_hash($password, PASSWORD_DEFAULT),
            ':ext'     => $ext,
            ':created' => now_iso(),
        ]
    );

    json_out([
        'ok'     => true,
        'id'     => db()->lastInsertRowID(),
        'slug'   => $slug,
        'url'    => rtrim((string)config()['PUBLIC_BASE_URL'], '/') . '/r/' . $slug,
        'upload' => bunny_upload_signature($guid),
    ], 201);
}

/** GET /admin/projects/<id>/upload-signature, für „Upload fortsetzen". */
function handle_upload_signature(int $id): never {
    $p = find_project_by_id($id);
    if ($p['video_status'] !== 'uploading') {
        json_fail(409, 'Das Video ist schon hochgeladen.');
    }
    json_out(['upload' => bunny_upload_signature($p['bunny_guid'])]);
}

/** POST /admin/projects/<id>/uploaded. Mehrfach aufrufbar. */
function handle_mark_uploaded(int $id): never {
    find_project_by_id($id);
    db_run(
        'UPDATE projects SET video_status = \'encoding\' WHERE id = :id AND video_status = \'uploading\'',
        [':id' => $id]
    );
    json_out(['ok' => true]);
}

/** POST /admin/projects/<id>/download */
function handle_set_download(int $id, array $body): never {
    $download = parse_download_mode($body['download'] ?? null);
    if ($download === null) {
        json_fail(422, 'Ungültige Download-Option.');
    }
    find_project_by_id($id);
    db_run('UPDATE projects SET download = :dl WHERE id = :id', [':dl' => $download, ':id' => $id]);
    json_out(['ok' => true]);
}

/**
 * POST /admin/projects/<id>/delete
 *
 * Erst bei Bunny löschen, dann hier. Andersherum bliebe bei einem Fehler ein
 * Video bei Bunny liegen, das niemand mehr sieht und das trotzdem Speicher kostet.
 */
function handle_delete_project(int $id): never {
    $p = find_project_by_id($id);
    try {
        bunny_delete_video($p['bunny_guid']);
    } catch (BunnyError $e) {
        json_fail(502, 'Video bei Bunny nicht gelöscht, das Review bleibt bestehen. ' . $e->getMessage());
    }
    db_run('DELETE FROM projects WHERE id = :id', [':id' => $id]);
    json_out(['ok' => true]);
}

/** POST /admin/comments/<id>/delete */
function handle_delete_comment(int $id): never {
    db_run('DELETE FROM comments WHERE id = :id', [':id' => $id]);
    if (db()->changes() === 0) {
        json_fail(404, 'Kommentar nicht gefunden');
    }
    json_out(['ok' => true]);
}
