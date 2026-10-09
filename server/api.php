<?php
declare(strict_types=1);

/**
 * Öffentliche Endpunkte. Zugang ist der unerratbare Slug. Hat ein Review ein
 * Passwort, braucht jeder Endpunkt zusätzlich eine Freigabe in der Session.
 * Das gilt für alle Endpunkte, nicht nur für die Seite: sonst ließen sich
 * Kommentare oder Video-URLs ohne Passwort direkt über die API holen.
 */

function find_project(string $slug): ?array {
    if (!valid_slug($slug)) {
        return null;
    }
    return db_one('SELECT * FROM projects WHERE slug = :slug', [':slug' => $slug]);
}

/**
 * Freigegeben ist ein Review ohne Passwort, jeder Admin und jede Session,
 * die das Passwort in der aktuellen password_version eingegeben hat. Ändert
 * Max das Passwort (Phase 2), steigt die Version und alte Freigaben enden.
 */
function has_review_access(array $p): bool {
    if ($p['password_hash'] === null || is_admin()) {
        return true;
    }
    return ($_SESSION['unlocked'][$p['slug']] ?? null) === (int)$p['password_version'];
}

/** Projekt laden und Freigabe prüfen. Für alle JSON-Endpunkte eines Reviews. */
function load_review(string $slug): array {
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
    if (!has_review_access($p)) {
        json_fail(403, 'Passwort erforderlich');
    }
    return $p;
}

/** POST /api/review/<slug>/unlock */
function handle_unlock(string $slug, array $body): never {
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
    if ($p['password_hash'] === null) {
        json_out(['ok' => true]);
    }
    // Wie beim Admin-Login: nur Fehlversuche zählen.
    if (rate_limit_exceeded('unlock', 10)) {
        json_fail(429, 'Zu viele Fehlversuche. Bitte in einer Stunde erneut versuchen.');
    }
    if (!password_verify((string)($body['password'] ?? ''), $p['password_hash'])) {
        rate_limit_count('unlock');
        json_fail(401, 'Passwort falsch');
    }
    start_session();
    session_regenerate_id(true);
    $_SESSION['unlocked'][$slug] = (int)$p['password_version'];
    json_out(['ok' => true]);
}

/**
 * Fragt Bunny nach dem Encoding-Stand, solange ein Review auf „encoding"
 * steht. Läuft im Admin und auf der Kundenseite: der Kunde soll sein Video
 * auch sehen, wenn gerade niemand den Admin offen hat.
 * Fehler bei Bunny lassen den alten Status stehen. Die Seite lädt trotzdem.
 */
function refresh_video_status(array $p): array {
    if ($p['video_status'] !== 'encoding') {
        return $p;
    }
    try {
        $info = bunny_video_info($p['bunny_guid']);
    } catch (BunnyError $e) {
        return $p;
    }
    if ($info['status'] !== 'encoding') {
        db_run('UPDATE projects SET video_status = :s WHERE id = :id', [':s' => $info['status'], ':id' => (int)$p['id']]);
        $p['video_status'] = $info['status'];
    }
    // Die Framerate braucht nur der EDL-Export. Bunny kennt sie, sobald das Encoding fertig ist.
    if ($info['status'] === 'ready' && $info['framerate'] !== null && $p['fps'] === null) {
        db_run('UPDATE projects SET fps = :f WHERE id = :id', [':f' => $info['framerate'], ':id' => (int)$p['id']]);
        $p['fps'] = $info['framerate'];
    }
    return $p;
}

/**
 * Holt die Framerate für Reviews nach, die schon fertig sind, aber keine
 * haben (alle Reviews aus Phase 1). Läuft nur in der Admin-Liste, nie auf
 * der Kundenseite: liefert Bunny keinen Wert, käme sonst jeder Kundenaufruf
 * mit einer Bunny-Anfrage.
 */
function backfill_fps(array $p): array {
    if ($p['video_status'] !== 'ready' || $p['fps'] !== null) {
        return $p;
    }
    try {
        $info = bunny_video_info($p['bunny_guid']);
    } catch (BunnyError $e) {
        return $p;
    }
    if ($info['framerate'] !== null) {
        db_run('UPDATE projects SET fps = :f WHERE id = :id', [':f' => $info['framerate'], ':id' => (int)$p['id']]);
        $p['fps'] = $info['framerate'];
    }
    return $p;
}

/**
 * Link-Vorschauen holen die Seite, sobald Max den Link verschickt
 * (WhatsApp, iMessage, Slack). Ohne diesen Filter stünde jedes Review
 * schon vor dem ersten echten Aufruf auf 1. curl und ein fehlender
 * User-Agent sind auch kein Kunde.
 */
function is_link_preview(string $userAgent): bool {
    return $userAgent === ''
        || (bool)preg_match('/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|skype|curl|wget/i', $userAgent);
}

/** Zählt einen Aufruf der Kundenseite. Jedes Neuladen zählt mit, es sind Aufrufe, keine Personen. */
function count_view(int $projectId): void {
    db_run(
        'UPDATE projects SET view_count = view_count + 1, last_viewed_at = :now WHERE id = :id',
        [':now' => now_iso(), ':id' => $projectId]
    );
}

function project_comments(int $projectId): array {
    // Sortierung wie im Original: nach Zeitstempel, allgemeine Kommentare
    // (t IS NULL) zuerst, innerhalb gleicher Zeit nach Anlagedatum.
    $rows = db_all(
        'SELECT id, author, t, body, done, created_at
           FROM comments
          WHERE project_id = :pid
          ORDER BY (t IS NULL) DESC, t ASC, created_at ASC',
        [':pid' => $projectId]
    );
    return array_map(static function (array $c): array {
        return [
            'id'         => (int)$c['id'],
            'author'     => $c['author'],
            't'          => $c['t'] === null ? null : (float)$c['t'],
            'body'       => $c['body'],
            'done'       => (bool)$c['done'],
            'created_at' => $c['created_at'],
        ];
    }, $rows);
}

/** GET /api/review/<slug> */
function handle_review_get(string $slug): never {
    $p = load_review($slug);
    json_out([
        'project' => [
            'title'    => $p['title'],
            'download' => $p['download'],
        ],
        'comments' => project_comments((int)$p['id']),
    ]);
}

/**
 * POST /api/review/<slug>/comments
 * Validierung wortgleich zum alten review_add_comment.
 */
function handle_add_comment(string $slug, array $body): never {
    $p = load_review($slug);

    $author = trim((string)($body['author'] ?? ''));
    $text   = trim((string)($body['body'] ?? ''));
    $t      = $body['t'] ?? null;

    if ($author === '' || mb_strlen($author) > 60) {
        json_fail(422, 'Name fehlt oder ist zu lang');
    }
    if ($text === '' || mb_strlen($text) > 2000) {
        json_fail(422, 'Kommentar fehlt oder ist zu lang');
    }
    if ($t !== null) {
        if (!is_numeric($t)) {
            json_fail(422, 'Ungültiger Zeitstempel');
        }
        $t = (float)$t;
        if ($t < 0 || $t > 86400) {
            json_fail(422, 'Ungültiger Zeitstempel');
        }
    }

    // Das Original hatte keine Bremse — auf fremder Infrastruktur war das
    // Supabases Problem, hier ist es der eigene Server.
    if (rate_limit_exceeded('comment', 20)) {
        json_fail(429, 'Zu viele Kommentare in kurzer Zeit. Bitte in einer Stunde erneut versuchen.');
    }
    rate_limit_count('comment');

    db_run(
        'INSERT INTO comments (project_id, author, t, body, created_at)
         VALUES (:pid, :author, :t, :body, :created)',
        [
            ':pid'     => (int)$p['id'],
            ':author'  => $author,
            ':t'       => $t,
            ':body'    => $text,
            ':created' => now_iso(),
        ]
    );
    $id = db()->lastInsertRowID();

    $row = db_one('SELECT id, author, t, body, done, created_at FROM comments WHERE id = :id', [':id' => $id]);
    json_out([
        'id'         => (int)$row['id'],
        'author'     => $row['author'],
        't'          => $row['t'] === null ? null : (float)$row['t'],
        'body'       => $row['body'],
        'done'       => (bool)$row['done'],
        'created_at' => $row['created_at'],
    ], 201);
}

/**
 * POST /api/review/<slug>/comments/<id>/done
 *
 * Bewusst ohne Login: Kunde und Betreiber haken gemeinsam ab. Die Bindung an
 * das Projekt in der WHERE-Klausel bleibt, damit eine erratene Kommentar-ID
 * ohne den passenden Slug nichts nützt.
 */
function handle_set_done(string $slug, int $commentId, array $body): never {
    $p = load_review($slug);
    $done = !empty($body['done']);

    db_run(
        'UPDATE comments SET done = :done WHERE id = :id AND project_id = :pid',
        [':done' => $done ? 1 : 0, ':id' => $commentId, ':pid' => (int)$p['id']]
    );
    if (db()->changes() === 0) {
        json_fail(404, 'Kommentar nicht gefunden');
    }
    json_out(['ok' => true, 'id' => $commentId, 'done' => $done]);
}

/** GET /api/review/<slug>/video-url, frisch signiert. app.js holt sie nach einem 403 von Bunny. */
function handle_video_url(string $slug): never {
    $p = refresh_video_status(load_review($slug));
    if ($p['video_status'] !== 'ready') {
        json_fail(409, 'Das Video ist noch nicht fertig.');
    }
    json_out(['url' => bunny_signed_playlist($p['bunny_guid']), 'ttl' => (int)config()['VIDEO_URL_TTL']]);
}

/**
 * Welche Datei der Kunde bekommt. Bei „beides" (both) wählt der Kunde über
 * ?file=mp4|original. Die Modi mp4 und original ignorieren den Parameter,
 * damit alte Links gültig bleiben. null heißt: kein Download möglich.
 */
function download_choice(string $mode, ?string $param): ?string {
    if ($mode === 'mp4' || $mode === 'original') {
        return $mode;
    }
    if ($mode === 'both' && ($param === 'mp4' || $param === 'original')) {
        return $param;
    }
    return null;
}

/**
 * GET /api/review/<slug>/download
 *
 * Der Browser navigiert hierher, deshalb Hinweisseiten statt JSON. Bei Erfolg
 * eine Weiterleitung auf eine signierte Bunny-URL, die 10 Minuten gilt. Die
 * Datei läuft nicht über diesen Server und nicht durch den Arbeitsspeicher
 * des Browsers.
 */
function handle_download(string $slug): never {
    $p = find_project($slug);
    if (!$p) {
        render_notice('Review nicht gefunden', 'Der Link ist ungültig oder das Review wurde gelöscht.', 404);
    }
    if (!has_review_access($p)) {
        render_notice('Passwort erforderlich', 'Bitte öffne zuerst den Review-Link und gib das Passwort ein.', 403);
    }
    if ($p['download'] === 'off') {
        render_notice('Download nicht freigegeben', 'Für dieses Review ist kein Download vorgesehen.', 404);
    }
    $choice = download_choice($p['download'], isset($_GET['file']) ? (string)$_GET['file'] : null);
    if ($choice === null) {
        render_notice('Bitte eine Datei wählen', 'Öffne den Review-Link und wähle unter „Download" MP4 oder Original.', 400);
    }
    $p = refresh_video_status($p);
    if ($p['video_status'] !== 'ready') {
        render_notice('Noch nicht bereit', 'Das Video wird noch verarbeitet. Bitte versuche es später erneut.', 409);
    }

    $file = 'original';
    $ext  = $p['original_ext'];
    if ($choice === 'mp4') {
        try {
            $info = bunny_video_info($p['bunny_guid']);
        } catch (BunnyError $e) {
            render_notice('Download gerade nicht möglich', 'Bitte versuche es in ein paar Minuten erneut.', 502);
        }
        if ($info['mp4_height'] === null) {
            render_notice('Noch nicht bereit', 'Die Ansichtskopie wird noch erzeugt. Bitte versuche es später erneut.', 409);
        }
        $file = 'play_' . $info['mp4_height'] . 'p.mp4';
        $ext  = '.mp4';
    }

    $name = download_filename($p['title'], $ext);
    header('Location: ' . bunny_signed_file($p['bunny_guid'], $file, 600, $name), true, 302);
    exit;
}
