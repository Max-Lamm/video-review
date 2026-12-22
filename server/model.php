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

/**
 * Im Projekt gilt die Einstellung des Projekts, außer das Video hat eine
 * eigene (download_override). 'inherit' heißt: wie das Projekt.
 */
function effective_download(array $video, ?array $project): string {
    if ($project === null) {
        return (string)$video['download'];
    }
    $own = (string)($video['download_override'] ?? 'inherit');
    if ($own !== 'inherit') {
        return $own;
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

/**
 * Kommentare einer Version. Die E-Mail des Kommentators steht nur im Ergebnis,
 * wenn $withEmail gesetzt ist. Der Aufrufer entscheidet das (nur der Admin), das
 * Modell fragt nicht selbst nach dem Login.
 */
function version_comments(int $versionId, bool $withEmail = false): array {
    // Sortierung wie im Original: nach Zeitstempel, allgemeine Kommentare
    // (t IS NULL) zuerst, innerhalb gleicher Zeit nach Anlagedatum.
    $rows = db_all(
        'SELECT id, author, email, t, body, done, created_at
           FROM comments
          WHERE version_id = :vid
          ORDER BY (t IS NULL) DESC, t ASC, created_at ASC',
        [':vid' => $versionId]
    );
    return array_map(static function (array $c) use ($withEmail): array {
        $row = [
            'id'         => (int)$c['id'],
            'author'     => $c['author'],
            't'          => $c['t'] === null ? null : (float)$c['t'],
            'body'       => $c['body'],
            'done'       => (bool)$c['done'],
            'created_at' => $c['created_at'],
        ];
        if ($withEmail) {
            $row['email'] = $c['email'];
        }
        return $row;
    }, $rows);
}

/**
 * Setzt den Erledigt-Status mehrerer Kommentare einer Version in einer
 * Transaktion. $changes: Liste aus ['id' => int, 'done' => bool]. Eine Id, die
 * es nicht gibt oder die zu einer anderen Version gehört, steht in 'missing'.
 */
function set_comments_done(int $versionId, array $changes): array {
    $updated = [];
    $missing = [];
    db()->exec('BEGIN IMMEDIATE');
    try {
        foreach ($changes as $c) {
            db_run(
                'UPDATE comments SET done = :done WHERE id = :id AND version_id = :vid',
                [':done' => $c['done'] ? 1 : 0, ':id' => $c['id'], ':vid' => $versionId]
            );
            if (db()->changes() === 0) {
                $missing[] = $c['id'];
            } else {
                $updated[] = $c['id'];
            }
        }
        db()->exec('COMMIT');
    } catch (Throwable $e) {
        db()->exec('ROLLBACK');
        throw $e;
    }
    return ['updated' => $updated, 'missing' => $missing];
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

/* ---------- Papierkorb ---------- */

/** Ungültige Papierkorb-Aktion, etwa die letzte Version eines Videos einzeln löschen. Der Admin macht daraus eine 422. */
final class TrashError extends RuntimeException {}

/**
 * Legt Projekte, Videos und Versionen in den Papierkorb. $items:
 * [['type' => 'project'|'video'|'version', 'id' => int], ...]. Gesetzt wird
 * trashed_at nur dort, wo es noch NULL ist. Videos eines Projekts bekommen
 * kein eigenes trashed_at, sie sind über das Projekt versteckt. Die letzte
 * nicht gelöschte Version eines Videos bleibt, sonst hätte es keine aktuelle
 * Version mehr: das ganze Video gehört dann in den Papierkorb (TrashError,
 * nichts wird geändert). Gibt die Zahl der neu gesetzten Einträge zurück.
 */
function trash_items(array $items): int {
    $now = now_iso();
    $count = 0;
    db()->exec('BEGIN IMMEDIATE');
    try {
        // Erst Projekte, dann Videos, dann Versionen: Eine Version eines Videos,
        // das im selben Aufruf (oder schon vorher) in den Papierkorb geht, zählt nicht einzeln.
        foreach (['project', 'video', 'version'] as $type) {
            foreach ($items as $item) {
                if ($item['type'] !== $type) {
                    continue;
                }
                $id = (int)$item['id'];
                if ($type === 'project') {
                    $count += trash_mark('projects', $id, $now);
                } elseif ($type === 'video') {
                    $count += trash_mark('videos', $id, $now);
                } else {
                    $ver = find_version($id);
                    $video = $ver === null ? null : find_video((int)$ver['video_id']);
                    if ($ver === null || $ver['trashed_at'] !== null || video_is_trashed($video)) {
                        continue;
                    }
                    if (count(video_versions((int)$ver['video_id'])) < 2) {
                        throw new TrashError('Die letzte Version lässt sich nicht einzeln löschen. Bitte das ganze Video löschen.');
                    }
                    $count += trash_mark('versions', $id, $now);
                }
            }
        }
        db()->exec('COMMIT');
    } catch (Throwable $err) {
        db()->exec('ROLLBACK');
        throw $err;
    }
    return $count;
}

/** Setzt trashed_at auf einer Zeile, falls sie noch lebt. Tabellenname nur aus eigenem Code. */
function trash_mark(string $table, int $id, string $now): int {
    db_run("UPDATE $table SET trashed_at = :t WHERE id = :id AND trashed_at IS NULL", [':t' => $now, ':id' => $id]);
    return db()->changes();
}

/**
 * Oberste Einträge im Papierkorb, neueste zuerst. Videos, die nur über ihr
 * Projekt versteckt sind, fehlen, ebenso Versionen eines Videos im Papierkorb.
 * Ein Video mit eigenem trashed_at in einem Projekt im Papierkorb erscheint
 * erst wieder, wenn das Projekt zurückkommt.
 */
function trash_list(): array {
    $days = (int)config()['TRASH_DAYS'];
    $rows = [];
    foreach (db_all('SELECT id, title, trashed_at FROM projects WHERE trashed_at IS NOT NULL') as $r) {
        $rows[] = ['type' => 'project', 'id' => (int)$r['id'], 'title' => $r['title'], 'parent_title' => null, 'trashed_at' => $r['trashed_at']];
    }
    foreach (db_all(
        'SELECT v.id, v.title, v.trashed_at, p.title AS parent_title
           FROM videos v LEFT JOIN projects p ON p.id = v.project_id
          WHERE v.trashed_at IS NOT NULL AND (v.project_id IS NULL OR p.trashed_at IS NULL)'
    ) as $r) {
        $rows[] = ['type' => 'video', 'id' => (int)$r['id'], 'title' => $r['title'], 'parent_title' => $r['parent_title'], 'trashed_at' => $r['trashed_at']];
    }
    foreach (db_all(
        'SELECT ve.id, ve.number, ve.trashed_at, v.title AS video_title
           FROM versions ve JOIN videos v ON v.id = ve.video_id LEFT JOIN projects p ON p.id = v.project_id
          WHERE ve.trashed_at IS NOT NULL AND v.trashed_at IS NULL AND (v.project_id IS NULL OR p.trashed_at IS NULL)'
    ) as $r) {
        $rows[] = ['type' => 'version', 'id' => (int)$r['id'], 'title' => 'Version ' . $r['number'], 'parent_title' => $r['video_title'], 'trashed_at' => $r['trashed_at']];
    }
    usort($rows, fn(array $a, array $b) => strcmp($b['trashed_at'], $a['trashed_at']) ?: strcmp($a['type'], $b['type']) ?: $a['id'] <=> $b['id']);
    return array_map(fn(array $r) => $r + [
        'purge_at' => gmdate('Y-m-d\TH:i:s\Z', strtotime($r['trashed_at']) + $days * 86400),
    ], $rows);
}

/**
 * Holt Einträge aus dem Papierkorb zurück. Ein Video, dessen Projekt fehlt
 * oder selbst im Papierkorb liegt, wird zum Einzelnen Video, mit den
 * Einstellungen wie beim Herausverschieben (ohne Passwort, Download aus).
 * Projekte kommen zuerst dran, damit ein Video im selben Aufruf sein Projekt
 * schon wieder vorfindet. Gibt die Zahl der wiederhergestellten Einträge zurück.
 */
function trash_restore(array $items): int {
    $count = 0;
    db()->exec('BEGIN IMMEDIATE');
    try {
        foreach (['project', 'video', 'version'] as $type) {
            foreach ($items as $item) {
                if ($item['type'] !== $type) {
                    continue;
                }
                $id = (int)$item['id'];
                if ($type === 'project') {
                    db_run('UPDATE projects SET trashed_at = NULL WHERE id = :id AND trashed_at IS NOT NULL', [':id' => $id]);
                } elseif ($type === 'video') {
                    $video = find_video($id);
                    if ($video === null || $video['trashed_at'] === null) {
                        continue;
                    }
                    $project = $video['project_id'] === null ? null : find_project((int)$video['project_id']);
                    if ($video['project_id'] !== null && ($project === null || $project['trashed_at'] !== null)) {
                        db_run(
                            "UPDATE videos
                                SET trashed_at = NULL, project_id = NULL, download = 'off', no_download = 0, download_override = 'inherit',
                                    password_hash = NULL, password_version = password_version + 1
                              WHERE id = :id",
                            [':id' => $id]
                        );
                    } else {
                        db_run('UPDATE videos SET trashed_at = NULL WHERE id = :id', [':id' => $id]);
                    }
                } else {
                    db_run('UPDATE versions SET trashed_at = NULL WHERE id = :id AND trashed_at IS NOT NULL', [':id' => $id]);
                }
                $count += db()->changes();
            }
        }
        db()->exec('COMMIT');
    } catch (Throwable $err) {
        db()->exec('ROLLBACK');
        throw $err;
    }
    return $count;
}

/**
 * Löscht Einträge aus dem Papierkorb endgültig. Erst die Bunny-Videos aller
 * betroffenen Versionen, dann die Zeilen. Scheitert Bunny bei einer Version,
 * bleibt sie mit ihrem Video und Projekt stehen und der nächste Lauf versucht
 * es wieder. Die anderen Versionen werden trotzdem gelöscht. Es gibt bewusst
 * keine Transaktion um die Bunny-Aufrufe: Bunny-Videos lassen sich nicht
 * zurückholen, eine Zeile ohne Bunny-Video wäre schlimmer als umgekehrt.
 *
 * $items null: alles, was seit mehr als $olderThanDays Tagen im Papierkorb
 * liegt (bei 0 alles). Sonst werden nur Einträge gelöscht, die selbst
 * trashed_at haben. Gibt die Zahl der Einträge zurück, die ganz weg sind.
 */
function trash_purge(?array $items, int $olderThanDays = 0): int {
    if ($items === null) {
        $cutoff = gmdate('Y-m-d\TH:i:s\Z', time() - $olderThanDays * 86400);
        $items = [];
        foreach (['project' => 'projects', 'video' => 'videos', 'version' => 'versions'] as $type => $table) {
            foreach (db_all("SELECT id FROM $table WHERE trashed_at IS NOT NULL AND trashed_at <= :c", [':c' => $cutoff]) as $r) {
                $items[] = ['type' => $type, 'id' => (int)$r['id']];
            }
        }
    }

    // Auf Zeilen auflösen: Projekt → Videos → Versionen.
    $projectIds = $videoIds = $versionIds = [];
    foreach ($items as $item) {
        $id = (int)$item['id'];
        if ($item['type'] === 'project') {
            $p = find_project($id);
            if ($p !== null && $p['trashed_at'] !== null) {
                $projectIds[$id] = true;
                foreach (db_all('SELECT id FROM videos WHERE project_id = :p', [':p' => $id]) as $r) {
                    $videoIds[(int)$r['id']] = true;
                }
            }
        } elseif ($item['type'] === 'video') {
            $v = find_video($id);
            if ($v !== null && $v['trashed_at'] !== null) {
                $videoIds[$id] = true;
            }
        } else {
            $ver = find_version($id);
            if ($ver !== null && $ver['trashed_at'] !== null) {
                $versionIds[$id] = true;
            }
        }
    }
    foreach (array_keys($videoIds) as $videoId) {
        foreach (db_all('SELECT id FROM versions WHERE video_id = :v', [':v' => $videoId]) as $r) {
            $versionIds[(int)$r['id']] = true;
        }
    }

    foreach (array_keys($versionIds) as $versionId) {
        $ver = find_version($versionId);
        try {
            bunny_delete_video($ver['bunny_guid']);
        } catch (BunnyError $e) {
            continue;
        }
        db_run('DELETE FROM versions WHERE id = :id', [':id' => $versionId]);
    }
    // Ein Video geht erst, wenn keine Version mehr da ist, ein Projekt, wenn kein Video mehr da ist.
    foreach (array_keys($videoIds) as $videoId) {
        db_run('DELETE FROM videos WHERE id = :id AND NOT EXISTS (SELECT 1 FROM versions WHERE video_id = :id)', [':id' => $videoId]);
    }
    foreach (array_keys($projectIds) as $projectId) {
        db_run('DELETE FROM projects WHERE id = :id AND NOT EXISTS (SELECT 1 FROM videos WHERE project_id = :id)', [':id' => $projectId]);
    }

    // Gezählt wird, was der Aufrufer angefragt hat und jetzt ganz weg ist.
    $gone = 0;
    foreach ($items as $item) {
        $id = (int)$item['id'];
        [$asked, $row] = match ($item['type']) {
            'project' => [isset($projectIds[$id]), find_project($id)],
            'video'   => [isset($videoIds[$id]), find_video($id)],
            default   => [isset($versionIds[$id]), find_version($id)],
        };
        if ($asked && $row === null) {
            $gone++;
        }
    }
    return $gone;
}
