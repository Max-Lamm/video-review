<?php
declare(strict_types=1);

/**
 * Fachlogik für Projekte, Videos und Versionen. Ein Projekt bündelt Videos,
 * ein Video hat Versionen, Kommentare hängen an der Version. Ein Video ohne
 * Projekt (project_id IS NULL) ist ein Einzelnes Video mit eigenem Link.
 */

/* ---------- Laden ---------- */

function find_video_by_slug(string $slug): ?array {
    if (!valid_slug($slug)) {
        return null;
    }
    return db_one('SELECT * FROM videos WHERE slug = :slug', [':slug' => $slug]);
}

function find_project_by_slug(string $slug): ?array {
    if (!valid_slug($slug)) {
        return null;
    }
    return db_one('SELECT * FROM projects WHERE slug = :slug', [':slug' => $slug]);
}

function find_video(int $id): ?array {
    return db_one('SELECT * FROM videos WHERE id = :id', [':id' => $id]);
}

function find_project(int $id): ?array {
    return db_one('SELECT * FROM projects WHERE id = :id', [':id' => $id]);
}

function find_version(int $id): ?array {
    return db_one('SELECT * FROM versions WHERE id = :id', [':id' => $id]);
}

/** Im Papierkorb ist ein Video selbst oder über sein Projekt. Kunden-Routen liefern dann 404. */
function video_is_trashed(array $video): bool {
    if ($video['trashed_at'] !== null) {
        return true;
    }
    if ($video['project_id'] === null) {
        return false;
    }
    $project = find_project((int)$video['project_id']);
    return $project === null || $project['trashed_at'] !== null;
}

/* ---------- Versionen ---------- */

/** Die Version mit der höchsten Nummer, ohne Papierkorb. */
function current_version(int $videoId): ?array {
    return db_one(
        'SELECT * FROM versions WHERE video_id = :v AND trashed_at IS NULL ORDER BY number DESC LIMIT 1',
        [':v' => $videoId]
    );
}

/** Alle Versionen ohne Papierkorb, neueste zuerst. */
function video_versions(int $videoId): array {
    return db_all(
        'SELECT * FROM versions WHERE video_id = :v AND trashed_at IS NULL ORDER BY number DESC',
        [':v' => $videoId]
    );
}

function version_by_number(int $videoId, int $number): ?array {
    return db_one(
        'SELECT * FROM versions WHERE video_id = :v AND number = :n AND trashed_at IS NULL',
        [':v' => $videoId, ':n' => $number]
    );
}

/* ---------- Download und Zugang ---------- */

/** Im Projekt gilt die Einstellung des Projekts, außer das Video hat den Schalter „kein Download". */
function effective_download(array $video, ?array $project): string {
    if ($project === null) {
        return (string)$video['download'];
    }
    if ((int)$video['no_download'] === 1) {
        return 'off';
    }
    return (string)$project['download'];
}

/**
 * Wem die Freigabe gehört. Im Projekt schützt das Projektpasswort alle Videos
 * mit einer Freigabe, bei einem Einzelnen Video gehört sie dem Video.
 */
function access_owner(array $video, ?array $project): array {
    if ($project !== null) {
        return [
            'key'     => 'p:' . $project['slug'],
            'hash'    => $project['password_hash'],
            'version' => (int)$project['password_version'],
        ];
    }
    return [
        'key'     => (string)$video['slug'],
        'hash'    => $video['password_hash'],
        'version' => (int)$video['password_version'],
    ];
}

/**
 * Freigegeben ist, was kein Passwort hat, jeder Admin und jede Session, die
 * das Passwort in der aktuellen Version eingegeben hat. Ändert Max das
 * Passwort, steigt die Version und alte Freigaben enden.
 */
function has_access(array $owner): bool {
    if ($owner['hash'] === null || is_admin()) {
        return true;
    }
    return ($_SESSION['unlocked'][$owner['key']] ?? null) === (int)$owner['version'];
}

/* ---------- Kommentare ---------- */

function open_comment_count(int $versionId): int {
    return (int)(db_one(
        'SELECT COUNT(*) AS n FROM comments WHERE version_id = :v AND done = 0',
        [':v' => $versionId]
    )['n'] ?? 0);
}

function comment_count(int $versionId): int {
    return (int)(db_one(
        'SELECT COUNT(*) AS n FROM comments WHERE version_id = :v',
        [':v' => $versionId]
    )['n'] ?? 0);
}

function version_comments(int $versionId): array {
    // Sortierung wie im Original: nach Zeitstempel, allgemeine Kommentare
    // (t IS NULL) zuerst, innerhalb gleicher Zeit nach Anlagedatum.
    $rows = db_all(
        'SELECT id, author, t, body, done, created_at
           FROM comments
          WHERE version_id = :vid
          ORDER BY (t IS NULL) DESC, t ASC, created_at ASC',
        [':vid' => $versionId]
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

/* ---------- Bunny-Stand und Aufrufe ---------- */

/**
 * Fragt Bunny nach dem Encoding-Stand, solange eine Version auf „encoding"
 * steht. Läuft im Admin und auf der Kundenseite: der Kunde soll sein Video
 * auch sehen, wenn gerade niemand den Admin offen hat.
 * Fehler bei Bunny lassen den alten Status stehen. Die Seite lädt trotzdem.
 */
function refresh_version_status(array $v): array {
    if ($v['video_status'] !== 'encoding') {
        return $v;
    }
    try {
        $info = bunny_video_info($v['bunny_guid']);
    } catch (BunnyError $e) {
        return $v;
    }
    if ($info['status'] !== 'encoding') {
        db_run('UPDATE versions SET video_status = :s WHERE id = :id', [':s' => $info['status'], ':id' => (int)$v['id']]);
        $v['video_status'] = $info['status'];
    }
    // Die Framerate braucht nur der EDL-Export. Bunny kennt sie, sobald das Encoding fertig ist.
    if ($info['status'] === 'ready' && $info['framerate'] !== null && $v['fps'] === null) {
        db_run('UPDATE versions SET fps = :f WHERE id = :id', [':f' => $info['framerate'], ':id' => (int)$v['id']]);
        $v['fps'] = $info['framerate'];
    }
    return $v;
}

/**
 * Holt die Framerate für Versionen nach, die schon fertig sind, aber keine
 * haben. Läuft nur im Admin, nie auf der Kundenseite: liefert Bunny keinen
 * Wert, käme sonst jeder Kundenaufruf mit einer Bunny-Anfrage.
 */
function backfill_fps(array $v): array {
    if ($v['video_status'] !== 'ready' || $v['fps'] !== null) {
        return $v;
    }
    try {
        $info = bunny_video_info($v['bunny_guid']);
    } catch (BunnyError $e) {
        return $v;
    }
    if ($info['framerate'] !== null) {
        db_run('UPDATE versions SET fps = :f WHERE id = :id', [':f' => $info['framerate'], ':id' => (int)$v['id']]);
        $v['fps'] = $info['framerate'];
    }
    return $v;
}

/** Zählt einen Aufruf der Kundenseite. Jedes Neuladen zählt mit, es sind Aufrufe, keine Personen. */
function count_view(int $versionId): void {
    db_run(
        'UPDATE versions SET view_count = view_count + 1, last_viewed_at = :now WHERE id = :id',
        [':now' => now_iso(), ':id' => $versionId]
    );
}

/** Signierte Vorschaubild-URL von Bunny, nur wenn die Version fertig encodiert ist. */
function thumbnail_url(array $v): ?string {
    if ($v['video_status'] !== 'ready') {
        return null;
    }
    return bunny_signed_file($v['bunny_guid'], 'thumbnail.jpg', (int)config()['VIDEO_URL_TTL']);
}
