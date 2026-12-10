<?php
declare(strict_types=1);

/**
 * Schema für Projekte, Videos und Versionen. Alle Anweisungen sind
 * IF NOT EXISTS, der Aufruf ist bei jeder Anfrage unschädlich.
 */
function db_create_schema(SQLite3 $conn): void {
    $conn->exec('
        CREATE TABLE IF NOT EXISTS projects (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            slug             TEXT UNIQUE NOT NULL,
            title            TEXT NOT NULL,
            download         TEXT NOT NULL DEFAULT \'off\',
            password_hash    TEXT,
            password_version INTEGER NOT NULL DEFAULT 1,
            created_at       TEXT NOT NULL,
            trashed_at       TEXT
        );
    ');
    $conn->exec('
        CREATE TABLE IF NOT EXISTS videos (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            slug             TEXT UNIQUE NOT NULL,
            title            TEXT NOT NULL,
            project_id       INTEGER REFERENCES projects(id) ON DELETE CASCADE,
            download         TEXT NOT NULL DEFAULT \'off\',
            no_download      INTEGER NOT NULL DEFAULT 0,
            download_override TEXT NOT NULL DEFAULT \'inherit\',
            password_hash    TEXT,
            password_version INTEGER NOT NULL DEFAULT 1,
            created_at       TEXT NOT NULL,
            trashed_at       TEXT
        );
    ');
    $conn->exec('
        CREATE TABLE IF NOT EXISTS versions (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id       INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
            number         INTEGER NOT NULL,
            bunny_guid     TEXT UNIQUE NOT NULL,
            video_status   TEXT NOT NULL DEFAULT \'uploading\',
            original_ext   TEXT NOT NULL DEFAULT \'\',
            fps            REAL,
            start_tc       TEXT NOT NULL DEFAULT \'01:00:00:00\',
            view_count     INTEGER NOT NULL DEFAULT 0,
            last_viewed_at TEXT,
            created_at     TEXT NOT NULL,
            trashed_at     TEXT,
            UNIQUE (video_id, number)
        );
    ');
    $conn->exec('
        CREATE TABLE IF NOT EXISTS comments (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            version_id INTEGER NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
            author     TEXT NOT NULL,
            t          REAL,
            body       TEXT NOT NULL,
            done       INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
    ');
    $conn->exec('CREATE INDEX IF NOT EXISTS comments_version_idx ON comments(version_id);');
    $conn->exec('CREATE INDEX IF NOT EXISTS versions_video_idx ON versions(video_id);');
    $conn->exec('CREATE INDEX IF NOT EXISTS videos_project_idx ON videos(project_id);');
    $conn->exec('
        CREATE TABLE IF NOT EXISTS rate_limit (
            bucket       TEXT NOT NULL,
            window_start INTEGER NOT NULL,
            count        INTEGER NOT NULL,
            PRIMARY KEY (bucket, window_start)
        );
    ');
    // Zuletzt angenommener TOTP-Zeitschritt (totp.php). Ein Code gilt nur einmal.
    $conn->exec('
        CREATE TABLE IF NOT EXISTS totp_state (
            id        INTEGER PRIMARY KEY CHECK (id = 1),
            last_step INTEGER NOT NULL
        );
    ');
    // API-Tokens für Skripte wie die Resolve-Anbindung. Nur der Hash steht hier.
    $conn->exec('
        CREATE TABLE IF NOT EXISTS api_tokens (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            name         TEXT NOT NULL,
            token_hash   TEXT UNIQUE NOT NULL,
            created_at   TEXT NOT NULL,
            last_used_at TEXT,
            revoked_at   TEXT
        );
    ');
    db_add_download_override($conn);
    db_add_comment_email($conn);
}

/**
 * Erkennt, welchen Stand die Datenbank hat: 'empty' (nichts angelegt),
 * 'legacy' (ein Review pro Video, projects mit bunny_guid), 'current'
 * (Tabelle versions vorhanden) oder 'pre-bunny' (projects mit video_url).
 */
function db_schema_state(SQLite3 $conn): string {
    $has = fn(string $table): bool =>
        (bool)$conn->querySingle("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '{$table}'");
    if ($has('versions')) {
        return 'current';
    }
    if (!$has('projects')) {
        return 'empty';
    }
    $res = $conn->query('PRAGMA table_info(projects)');
    while ($col = $res->fetchArray(SQLITE3_ASSOC)) {
        if ($col['name'] === 'bunny_guid') {
            return 'legacy';
        }
    }
    return 'pre-bunny';
}

/**
 * Legt bei einer alten Datenbank projects und comments als legacy_projects
 * und legacy_comments beiseite und legt das neue Schema an. Die Daten werden
 * nicht übernommen, die alten Reviews sind Testdaten. $dbPath bleibt für
 * Log-Ausgaben, eine Kopie entsteht nicht.
 */
function db_migrate(SQLite3 $conn, ?string $dbPath): void {
    if (db_schema_state($conn) === 'legacy') {
        // PRAGMA foreign_keys wirkt nicht innerhalb einer Transaktion.
        $fkWasOn = (int)$conn->querySingle('PRAGMA foreign_keys');
        $conn->exec('PRAGMA foreign_keys = OFF;');
        // exec() wirft sonst nicht, sondern liefert false. Ohne Ausnahme liefe ein Fehler bis COMMIT durch.
        $conn->enableExceptions(true);
        $conn->exec('BEGIN IMMEDIATE');
        try {
            // Eine zweite Anfrage kann schon umbenannt haben, bevor wir die Sperre bekamen.
            if (db_schema_state($conn) === 'legacy') {
                $conn->exec('ALTER TABLE projects RENAME TO legacy_projects');
                $conn->exec('ALTER TABLE comments RENAME TO legacy_comments');
                if ($dbPath !== null) {
                    error_log("review: alte Tabellen in {$dbPath} als legacy_projects und legacy_comments beiseitegelegt");
                }
            }
            $conn->exec('COMMIT');
        } catch (Throwable $err) {
            $conn->exec('ROLLBACK');
            throw $err;
        } finally {
            // PHP 8.5 meldet das Zurücksetzen als veraltet. Es ist der einzige Weg zurück zu Warnungen.
            @$conn->enableExceptions(false);
            $conn->exec('PRAGMA foreign_keys = ' . ($fkWasOn ? 'ON' : 'OFF') . ';');
        }
    }
    db_create_schema($conn);
}

/**
 * Phase 4: Download pro Video im Projekt mit voller Wahl. Vorher gab es nur
 * den Schalter no_download. Die Spalte kommt additiv dazu, ein gesetzter
 * Schalter wird zu 'off'. no_download bleibt und wird weiter mitgeschrieben,
 * damit ein Zurückrollen des Codes die Daten richtig liest.
 */
function db_add_download_override(SQLite3 $conn): void {
    if (db_has_column($conn, 'videos', 'download_override')) {
        return;
    }
    $conn->enableExceptions(true);
    $conn->exec('BEGIN IMMEDIATE');
    try {
        // Eine zweite Anfrage kann schneller gewesen sein.
        if (!db_has_column($conn, 'videos', 'download_override')) {
            $conn->exec("ALTER TABLE videos ADD COLUMN download_override TEXT NOT NULL DEFAULT 'inherit'");
            $conn->exec("UPDATE videos SET download_override = 'off' WHERE no_download = 1");
        }
        $conn->exec('COMMIT');
    } catch (Throwable $err) {
        $conn->exec('ROLLBACK');
        throw $err;
    } finally {
        @$conn->enableExceptions(false);
    }
}

/**
 * Review-Layout 2026-11: Der Kunde nennt beim ersten Kommentar Name und
 * E-Mail. Die Spalte ist additiv und darf NULL sein, denn Kommentare vor der
 * Umstellung haben keine. Nur der Admin bekommt sie zu sehen.
 */
function db_add_comment_email(SQLite3 $conn): void {
    if (db_has_column($conn, 'comments', 'email')) {
        return;
    }
    $conn->enableExceptions(true);
    $conn->exec('BEGIN IMMEDIATE');
    try {
        // Eine zweite Anfrage kann schneller gewesen sein.
        if (!db_has_column($conn, 'comments', 'email')) {
            $conn->exec('ALTER TABLE comments ADD COLUMN email TEXT');
        }
        $conn->exec('COMMIT');
    } catch (Throwable $err) {
        $conn->exec('ROLLBACK');
        throw $err;
    } finally {
        @$conn->enableExceptions(false);
    }
}

function db_has_column(SQLite3 $conn, string $table, string $column): bool {
    $res = $conn->query('PRAGMA table_info(' . $table . ')');
    while ($row = $res->fetchArray(SQLITE3_ASSOC)) {
        if ($row['name'] === $column) {
            return true;
        }
    }
    return false;
}
