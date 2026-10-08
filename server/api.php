<?php
declare(strict_types=1);

/**
 * Öffentliche Endpunkte. Alle brauchen einen gültigen Slug und sonst nichts —
 * der unerratbare Link ist der Zugang, genau wie im Original.
 *
 * Ersetzt die drei Supabase-RPC-Funktionen review_get, review_add_comment
 * und review_set_done aus ARCHIV-original/supabase_setup.sql.
 */

function find_project(string $slug): ?array {
    if (!valid_slug($slug)) {
        return null;
    }
    return db_one('SELECT * FROM projects WHERE slug = :slug', [':slug' => $slug]);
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
    return $p;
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
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
    json_out([
        'project' => [
            'title'          => $p['title'],
            'video_url'      => $p['video_url'],
            'allow_download' => (bool)$p['allow_download'],
        ],
        'comments' => project_comments((int)$p['id']),
    ]);
}

/**
 * POST /api/review/<slug>/comments
 * Validierung wortgleich zum alten review_add_comment.
 */
function handle_add_comment(string $slug, array $body): never {
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }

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
    $p = find_project($slug);
    if (!$p) {
        json_fail(404, 'Review nicht gefunden');
    }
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
