<?php
declare(strict_types=1);

require_once __DIR__ . '/matomo.php';

/**
 * Öffentliche Endpunkte. Zugang ist der unerratbare Slug. Hat ein Video oder
 * sein Projekt ein Passwort, braucht jeder Endpunkt zusätzlich eine Freigabe
 * in der Session.
 * Das gilt für alle Endpunkte, nicht nur für die Seite: sonst ließen sich
 * Kommentare oder Video-URLs ohne Passwort direkt über die API holen.
 */

/**
 * Wählt Video und Projekt für einen Slug. Im Papierkorb (selbst oder über das
 * Projekt) heißt: gibt es nicht. Liefert [video, project] oder null.
 */
function public_video(string $slug): ?array {
    $video = find_video_by_slug($slug);
    if (!$video || video_is_trashed($video)) {
        return null;
    }
    $project = $video['project_id'] === null ? null : find_project((int)$video['project_id']);
    return [$video, $project];
}

/**
 * Die gewählte Version: ohne ?v die aktuelle, sonst genau die Nummer.
 * Alles, was keine positive Ganzzahl ist, gibt es nicht (null).
 */
function selected_version(array $video): ?array {
    if (!isset($_GET['v'])) {
        return current_version((int)$video['id']);
    }
    $v = $_GET['v'];
    if (!is_string($v) || !preg_match('/^[1-9][0-9]{0,8}$/', $v)) {
        return null;
    }
    return version_by_number((int)$video['id'], (int)$v);
}

/**
 * Video, Projekt und gewählte Version für die Endpunkte unter /api/review/<slug>.
 * Reihenfolge: 404 für Unbekanntes und Papierkorb, dann 403 ohne Freigabe, dann
 * 404 für eine unbekannte Version. Wer nicht freigegeben ist, erfährt so
 * nichts über vorhandene Versionen.
 */
function load_review(string $slug): array {
    $found = public_video($slug);
    if (!$found) {
        json_fail(404, 'Video nicht gefunden');
    }
    [$video, $project] = $found;
    if (!has_access(access_owner($video, $project))) {
        json_fail(403, 'Passwort erforderlich');
    }
    $version = selected_version($video);
    if (!$version) {
        json_fail(404, 'Version nicht gefunden');
    }
    return ['video' => $video, 'project' => $project, 'version' => $version];
}

/**
 * Prüft das Passwort gegen den Eigentümer der Freigabe und merkt es in der
 * Session. Wie beim Admin-Login zählen nur Fehlversuche.
 */
function unlock_owner(array $owner, array $body): never {
    if ($owner['hash'] === null) {
        json_out(['ok' => true]);
    }
    if (rate_limit_exceeded('unlock', 10)) {
        json_fail(429, 'Zu viele Fehlversuche. Bitte in einer Stunde erneut versuchen.');
    }
    if (!password_verify((string)($body['password'] ?? ''), $owner['hash'])) {
        rate_limit_count('unlock');
        json_fail(401, 'Passwort falsch');
    }
    start_session();
    session_regenerate_id(true);
    $_SESSION['unlocked'][$owner['key']] = (int)$owner['version'];
    json_out(['ok' => true]);
}

/** POST /api/review/<vslug>/unlock. Ein Video im Projekt entsperrt das Projekt. */
function handle_unlock(string $slug, array $body): never {
    $found = public_video($slug);
    if (!$found) {
        json_fail(404, 'Video nicht gefunden');
    }
    unlock_owner(access_owner($found[0], $found[1]), $body);
}

/** POST /api/project/<pslug>/unlock */
function handle_project_unlock(string $slug, array $body): never {
    $project = find_project_by_slug($slug);
    if (!$project || $project['trashed_at'] !== null) {
        json_fail(404, 'Projekt nicht gefunden');
    }
    unlock_owner(access_owner(['slug' => ''], $project), $body);
}

/**
 * Link-Vorschauen holen die Seite, sobald Max den Link verschickt
 * (WhatsApp, iMessage, Slack). Ohne diesen Filter stünde jedes Review
 * schon vor dem ersten echten Aufruf auf 1. curl und ein fehlender
 * User-Agent sind auch kein Kunde.
 */
/** Name eines Videos für Matomo: Projekt und Video, ohne Projekt nur das Video. */
function review_label(array $video, ?array $project): string {
    return $project !== null ? $project['title'] . ' / ' . $video['title'] : (string)$video['title'];
}

function is_link_preview(string $userAgent): bool {
    return $userAgent === ''
        || (bool)preg_match('/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|skype|curl|wget/i', $userAgent);
}

/**
 * GET /api/review/<vslug>[?v=N]
 * Bewusst ohne Projekt-Slug und Projekttitel: ein Einzel-Link verrät das
 * Projekt nie.
 */
function handle_review_get(string $slug): never {
    $r = load_review($slug);
    $video = $r['video'];
    $current = current_version((int)$video['id']);
    json_out([
        'video' => [
            'title'    => $video['title'],
            'version'  => [
                'number'     => (int)$r['version']['number'],
                'is_current' => (int)$r['version']['id'] === (int)$current['id'],
            ],
            'versions' => array_map(
                fn(array $v) => ['number' => (int)$v['number'], 'created_at' => $v['created_at']],
                video_versions((int)$video['id'])
            ),
            'download' => effective_download($video, $r['project']),
        ],
        // Die E-Mail der Kommentatoren sieht nur der Betreiber.
        'comments' => version_comments((int)$r['version']['id'], is_admin()),
    ]);
}

/**
 * POST /api/review/<slug>/comments?v=N
 * Validierung wortgleich zum alten review_add_comment.
 */
function handle_add_comment(string $slug, array $body): never {
    $r = load_review($slug);

    $author = trim((string)($body['author'] ?? ''));
    $email  = trim((string)($body['email'] ?? ''));
    $text   = trim((string)($body['body'] ?? ''));
    $t      = $body['t'] ?? null;

    if ($author === '' || mb_strlen($author) > 60) {
        json_fail(422, 'Name fehlt oder ist zu lang');
    }
    if ($text === '' || mb_strlen($text) > 2000) {
        json_fail(422, 'Kommentar fehlt oder ist zu lang');
    }
    // Nur das Format. Ob die Adresse existiert, prüft niemand.
    if ($email === '' || mb_strlen($email) > 254 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
        json_fail(422, 'E-Mail fehlt oder ist ungültig');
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

    // Bremse gegen Spam: Wer den Link hat, darf kommentieren.
    if (rate_limit_exceeded('comment', 20)) {
        json_fail(429, 'Zu viele Kommentare in kurzer Zeit. Bitte in einer Stunde erneut versuchen.');
    }
    rate_limit_count('comment');

    db_run(
        'INSERT INTO comments (version_id, author, email, t, body, created_at)
         VALUES (:vid, :author, :email, :t, :body, :created)',
        [
            ':vid'     => (int)$r['version']['id'],
            ':author'  => $author,
            ':email'   => $email,
            ':t'       => $t,
            ':body'    => $text,
            ':created' => now_iso(),
        ]
    );
    $id = db()->lastInsertRowID();
    if (!is_admin()) {
        matomo_track(['e_c' => 'Review', 'e_a' => 'Kommentar', 'e_n' => review_label($r['video'], $r['project'])]);
    }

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
 * Nur der Betreiber hakt ab (Feedback 2026-10-31, vorher durfte der Kunde
 * mit). Der Kunde sieht erledigte Kommentare weiter, aber ohne Knopf. Die
 * Bindung an die Version in der WHERE-Klausel bleibt, damit eine erratene
 * Kommentar-ID ohne den passenden Slug nichts nützt.
 */
function handle_set_done(string $slug, int $commentId, array $body): never {
    $r = load_review($slug);
    $done = !empty($body['done']);

    db_run(
        'UPDATE comments SET done = :done WHERE id = :id AND version_id = :vid',
        [':done' => $done ? 1 : 0, ':id' => $commentId, ':vid' => (int)$r['version']['id']]
    );
    if (db()->changes() === 0) {
        json_fail(404, 'Kommentar nicht gefunden');
    }
    json_out(['ok' => true, 'id' => $commentId, 'done' => $done]);
}

/** GET /api/review/<slug>/video-url[?v=N], frisch signiert. app.js holt sie nach einem 403 von Bunny. */
function handle_video_url(string $slug): never {
    $ver = refresh_version_status(load_review($slug)['version']);
    if ($ver['video_status'] !== 'ready') {
        json_fail(409, 'Das Video ist noch nicht fertig.');
    }
    json_out(['url' => bunny_signed_playlist($ver['bunny_guid']), 'ttl' => (int)config()['VIDEO_URL_TTL']]);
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
 * Immer die aktuelle Version, ein Parameter v wird ignoriert. Der Browser
 * navigiert hierher, deshalb Hinweisseiten statt JSON. Bei Erfolg eine
 * Weiterleitung auf eine signierte Bunny-URL, die 10 Minuten gilt. Die
 * Datei läuft nicht über diesen Server und nicht durch den Arbeitsspeicher
 * des Browsers.
 */
function handle_download(string $slug): never {
    $found = public_video($slug);
    if (!$found) {
        render_notice('Video nicht gefunden', 'Der Link ist ungültig oder das Video wurde gelöscht.', 404);
    }
    [$video, $project] = $found;
    if (!has_access(access_owner($video, $project))) {
        render_notice('Passwort erforderlich', 'Bitte öffne zuerst den Link und gib das Passwort ein.', 403);
    }
    $mode = effective_download($video, $project);
    if ($mode === 'off') {
        render_notice('Download nicht freigegeben', 'Für dieses Video ist kein Download vorgesehen.', 404);
    }
    $choice = download_choice($mode, isset($_GET['file']) ? (string)$_GET['file'] : null);
    if ($choice === null) {
        render_notice('Bitte eine Datei wählen', 'Öffne den Link und wähle unter „Download" MP4 oder Original.', 400);
    }
    $ver = current_version((int)$video['id']);
    $ver = $ver === null ? null : refresh_version_status($ver);
    if ($ver === null || $ver['video_status'] !== 'ready') {
        render_notice('Noch nicht bereit', 'Das Video wird noch verarbeitet. Bitte versuche es später erneut.', 409);
    }

    $file = 'original';
    $ext  = $ver['original_ext'];
    if ($choice === 'mp4') {
        try {
            $info = bunny_video_info($ver['bunny_guid']);
        } catch (BunnyError $e) {
            render_notice('Download gerade nicht möglich', 'Bitte versuche es in ein paar Minuten erneut.', 502);
        }
        if ($info['mp4_height'] === null) {
            render_notice('Noch nicht bereit', 'Die Ansichtskopie wird noch erzeugt. Bitte versuche es später erneut.', 409);
        }
        $file = 'play_' . $info['mp4_height'] . 'p.mp4';
        $ext  = '.mp4';
    }

    $name = download_filename($video['title'], $ext);
    if (!is_admin()) {
        matomo_track(['e_c' => 'Review', 'e_a' => 'Download ' . $choice, 'e_n' => review_label($video, $project)]);
    }
    header('Location: ' . bunny_signed_file($ver['bunny_guid'], $file, 600, $name), true, 302);
    exit;
}

/**
 * Kacheln der Kunden-Projektseite, neueste aktuelle Version zuerst. Ohne
 * fertige aktuelle Version gibt es keine Vorschau und keinen Link ('ready'
 * false), die Kachel zeigt dann „in Arbeit".
 */
function project_tiles(array $project): array {
    $tiles = [];
    foreach (db_all(
        'SELECT * FROM videos WHERE project_id = :p AND trashed_at IS NULL',
        [':p' => (int)$project['id']]
    ) as $video) {
        $ver = current_version((int)$video['id']);
        $ver = $ver === null ? null : refresh_version_status($ver);
        $ready = $ver !== null && $ver['video_status'] === 'ready';
        $tiles[] = [
            'id'         => (int)$video['id'],
            'slug'       => $video['slug'],
            'title'      => $video['title'],
            'ready'      => $ready,
            'number'     => $ver === null ? 1 : (int)$ver['number'],
            'comments'   => $ver === null ? 0 : comment_count((int)$ver['id']),
            'thumb'      => $ver === null ? null : thumbnail_url($ver),
            'created_at' => $ver === null ? null : $ver['created_at'],
        ];
    }
    usort($tiles, fn(array $a, array $b) => strcmp((string)$b['created_at'], (string)$a['created_at']) ?: $b['id'] <=> $a['id']);
    return $tiles;
}
