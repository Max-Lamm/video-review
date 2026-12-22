<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/bunny.php';
require_once __DIR__ . '/edl.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/totp.php';
require_once __DIR__ . '/model.php';
require_once __DIR__ . '/api.php';
require_once __DIR__ . '/admin.php';

$path   = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/*
 * Nur für den Dev-Server: die .htaccess-Bedingung "echte Dateien direkt
 * ausliefern" nachbilden, damit `php -S ... index.php` sich wie Apache
 * verhält. `return false` gibt die Anfrage an den eingebauten Static-Handler
 * zurück. Unter Apache wirkungslos.
 *
 * Achtung beim lokalen Testen: der eingebaute Server beherrscht KEINE
 * Range-Requests, er antwortet auf ein Range-Header mit 200 und der ganzen
 * Datei. Scrubbing im Player wirkt lokal deshalb träge und lässt sich hier
 * nicht abnehmen — das muss gegen Apache geprüft werden (siehe README).
 */
if (php_sapi_name() === 'cli-server' && $path !== '/index.php') {
    $candidate = __DIR__ . $path;
    if (is_file($candidate) && !str_ends_with($candidate, '.php')) {
        return false;
    }
}

// Scharf seit 2026-12-01. Zum Testen neuer Quellen auf true setzen: Dann meldet
// der Browser Verstöße nur in der Konsole und blockiert nichts.
const CSP_REPORT_ONLY = false;
header((CSP_REPORT_ONLY ? 'Content-Security-Policy-Report-Only: ' : 'Content-Security-Policy: ') . csp_header());

/* ---------- Öffentliche API ---------- */

if (preg_match('#^/api/review/([a-z0-9]{10,32})$#', $path, $m) && $method === 'GET') {
    handle_review_get($m[1]);
}

if (preg_match('#^/api/review/([a-z0-9]{10,32})/comments$#', $path, $m) && $method === 'POST') {
    handle_add_comment($m[1], read_json_body());
}

if (preg_match('#^/api/review/([a-z0-9]{10,32})/comments/(\d+)/done$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_set_done($m[1], (int)$m[2], read_json_body());
}

if (preg_match('#^/api/review/([a-z0-9]{10,32})/unlock$#', $path, $m) && $method === 'POST') {
    handle_unlock($m[1], read_json_body());
}

if (preg_match('#^/api/project/([a-z0-9]{10,32})/unlock$#', $path, $m) && $method === 'POST') {
    handle_project_unlock($m[1], read_json_body());
}

if (preg_match('#^/api/review/([a-z0-9]{10,32})/video-url$#', $path, $m) && $method === 'GET') {
    handle_video_url($m[1]);
}

if (preg_match('#^/api/review/([a-z0-9]{10,32})/download$#', $path, $m) && $method === 'GET') {
    handle_download($m[1]);
}

/* ---------- Admin-API ---------- */

if ($path === '/admin/login' && $method === 'POST') {
    handle_login(read_json_body());
}

if ($path === '/admin/logout' && $method === 'POST') {
    require_admin();
    handle_logout();
}

if ($path === '/admin/links' && $method === 'GET') {
    require_admin();
    handle_links();
}

if ($path === '/admin/library' && $method === 'GET') {
    require_admin();
    handle_library();
}

if ($path === '/admin/projects' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_create_project(read_json_body());
}

if (preg_match('#^/admin/projects/(\d+)$#', $path, $m)) {
    if ($method === 'GET') {
        require_admin();
        handle_get_project((int)$m[1]);
    }
    if ($method === 'POST') {
        require_admin();
        require_csrf();
        handle_update_project((int)$m[1], read_json_body());
    }
}

if ($path === '/admin/videos' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_create_video(read_json_body());
}

if ($path === '/admin/videos/move' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_move_videos(read_json_body());
}

if (preg_match('#^/admin/videos/(\d+)$#', $path, $m)) {
    if ($method === 'GET') {
        require_admin();
        handle_get_video((int)$m[1]);
    }
    if ($method === 'POST') {
        require_admin();
        require_csrf();
        handle_update_video((int)$m[1], read_json_body());
    }
}

if (preg_match('#^/admin/videos/(\d+)/versions$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_create_version((int)$m[1], read_json_body());
}

if (preg_match('#^/admin/versions/(\d+)/upload-signature$#', $path, $m) && $method === 'GET') {
    require_admin();
    handle_upload_signature((int)$m[1]);
}

if (preg_match('#^/admin/versions/(\d+)/edl$#', $path, $m) && $method === 'GET') {
    require_admin();
    handle_export_edl((int)$m[1]);
}

if (preg_match('#^/admin/versions/(\d+)/comments$#', $path, $m) && $method === 'GET') {
    require_admin();
    handle_version_comments((int)$m[1]);
}

if (preg_match('#^/admin/versions/(\d+)/comments/done$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_set_comments_done((int)$m[1], read_json_body());
}

if (preg_match('#^/admin/versions/(\d+)/uploaded$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_mark_uploaded((int)$m[1]);
}

if (preg_match('#^/admin/versions/(\d+)$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_update_version((int)$m[1], read_json_body());
}

if (preg_match('#^/admin/comments/(\d+)/delete$#', $path, $m) && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_delete_comment((int)$m[1]);
}

if ($path === '/admin/trash' && $method === 'GET') {
    require_admin();
    handle_trash_list();
}

if ($path === '/admin/trash' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_trash(read_json_body());
}

if ($path === '/admin/trash/restore' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_trash_restore(read_json_body());
}

if ($path === '/admin/trash/purge' && $method === 'POST') {
    require_admin();
    require_csrf();
    handle_trash_purge(read_json_body());
}

/* ---------- Seiten ---------- */

if ($path === '/admin' || $path === '/admin/') {
    if (is_admin()) {
        render_page(__DIR__ . '/views/admin.php', ['pageTitle' => 'Admin', 'csrf' => csrf_token(), 'adminNav' => true, 'brandLink' => true]);
    } else {
        render_page(__DIR__ . '/views/login.php', ['pageTitle' => 'Admin-Login', 'brandLink' => true]);
    }
}

// Einzel-Link: ohne Rückweg und ohne Projekt im HTML.
if (preg_match('#^/r/([a-z0-9]{10,32})$#', $path, $m)) {
    render_player($m[1], null);
}

// Projekt-Link und ein Video darin. Nur die zweite Route kennt den Rückweg.
if (preg_match('#^/p/([a-z0-9]{10,32})$#', $path, $m)) {
    render_project($m[1]);
}

if (preg_match('#^/p/([a-z0-9]{10,32})/([a-z0-9]{10,32})$#', $path, $m)) {
    render_player($m[2], $m[1]);
}

if ($path === '/' || $path === '') {
    render_notice(
        'Kein Review ausgewählt',
        'Bitte benutze den Link, den du von ' . config()['BRAND_NAME'] . ' erhalten hast.',
        404
    );
}

render_notice('Seite nicht gefunden', 'Diese Adresse gibt es hier nicht.', 404);

/* ---------- Kundenseiten ---------- */

function render_not_found(): never {
    render_notice('Nicht gefunden', 'Der Link ist ungültig oder der Inhalt wurde gelöscht.', 404);
}

function render_unlock(string $unlockUrl): never {
    render_page(__DIR__ . '/views/unlock.php', [
        'pageTitle' => 'Passwort erforderlich', 'unlockUrl' => $unlockUrl, 'withFooter' => true,
    ]);
}

/**
 * Player für /r/<vslug> und /p/<pslug>/<vslug>. $projectSlug ist nur bei der
 * zweiten Route gesetzt und muss zum Video passen. Nur sie bekommt den
 * Rückweg mit dem Projekttitel, der Einzel-Link zeigt das Projekt nie.
 */
function render_player(string $vslug, ?string $projectSlug): never {
    $found = public_video($vslug);
    if (!$found) {
        render_not_found();
    }
    [$video, $project] = $found;
    if ($projectSlug !== null && ($project === null || $project['slug'] !== $projectSlug)) {
        render_not_found();
    }
    if (!has_access(access_owner($video, $project))) {
        render_unlock('/api/review/' . $vslug . '/unlock');
    }
    $version = selected_version($video);
    if (!$version) {
        render_not_found();
    }
    $version = refresh_version_status($version);
    if ($version['video_status'] === 'failed') {
        render_notice(
            'Video nicht verfügbar',
            'Beim Verarbeiten des Videos ist ein Fehler aufgetreten. Bitte melde dich bei ' . config()['BRAND_NAME'] . '.',
            503
        );
    }
    if ($version['video_status'] !== 'ready') {
        render_page(__DIR__ . '/views/processing.php', ['pageTitle' => $video['title'], 'videoTitle' => $video['title']]);
    }
    // Nur die fertige Kundenseite zählt. Passwort- und Verarbeitungsseite
    // enden schon oben, der Betreiber, Link-Vorschauen und HEAD zählen nicht.
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && !is_admin() && !is_link_preview((string)($_SERVER['HTTP_USER_AGENT'] ?? ''))) {
        count_view((int)$version['id']);
        matomo_track(['action_name' => 'Video: ' . review_label($video, $project)]);
    }
    $current = current_version((int)$video['id']);
    $isCurrent = (int)$version['id'] === (int)$current['id'];
    render_page(__DIR__ . '/views/review.php', [
        'pageTitle' => $video['title'],
        'bareLayout' => true,
        'slug'      => $vslug,
        'videoTitle' => $video['title'],
        'version'   => $version,
        'isCurrent' => $isCurrent,
        'versions'  => video_versions((int)$video['id']),
        // Der Download gilt nur für die aktuelle Version.
        'download'  => $isCurrent ? effective_download($video, $project) : 'off',
        'backUrl'   => $projectSlug !== null ? '/p/' . $projectSlug : null,
        'backTitle' => $projectSlug !== null ? $project['title'] : null,
        'videoUrl'  => bunny_signed_playlist($version['bunny_guid']),
        'videoTtl'  => (int)config()['VIDEO_URL_TTL'],
        // Safari malt bei preload="metadata" keinen Frame, der Player bliebe
        // schwarz. Das Bunny-Thumbnail füllt ihn bis zum Start, wie auf der
        // Homepage und auf den Kacheln.
        'posterUrl' => thumbnail_url($version),
        // Der Betreiber sieht im Review zusätzlich Löschen-Knöpfe an den
        // Kommentaren, so wie im Original.
        'isAdmin'   => is_admin(),
        'csrf'      => is_admin() ? csrf_token() : null,
    ]);
}

/** Kunden-Projektseite /p/<pslug>. Der Aufrufzähler zählt nur im Player, Matomo zählt auch die Projektseite. */
function render_project(string $pslug): never {
    $project = find_project_by_slug($pslug);
    if (!$project || $project['trashed_at'] !== null) {
        render_not_found();
    }
    if (!has_access(access_owner(['slug' => ''], $project))) {
        render_unlock('/api/project/' . $pslug . '/unlock');
    }
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && !is_admin()) {
        matomo_track(['action_name' => 'Projekt: ' . $project['title']]);
    }
    $tiles = project_tiles($project);
    $dates = array_filter(array_column($tiles, 'created_at'));
    render_page(__DIR__ . '/views/project.php', [
        'pageTitle' => $project['title'],
        'project'   => $project,
        'tiles'     => $tiles,
        'updated'   => $dates ? max($dates) : $project['created_at'],
    ]);
}

/* ---------- Rendering ---------- */

function render_page(string $view, array $vars): never {
    extract($vars, EXTR_SKIP);
    require __DIR__ . '/views/layout_head.php';
    require $view;
    require __DIR__ . '/views/layout_foot.php';
    exit;
}

function render_notice(string $title, string $text, int $status = 200): never {
    http_response_code($status);
    $pageTitle   = $title;
    $noticeTitle = $title;
    $noticeText  = $text;
    require __DIR__ . '/views/layout_head.php';
    require __DIR__ . '/views/notice.php';
    require __DIR__ . '/views/layout_foot.php';
    exit;
}
