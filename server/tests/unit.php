<?php
declare(strict_types=1);
/*
 * Offline-Tests für die reinen Funktionen. Kein Server, kein Netz.
 *   php server/tests/unit.php
 */
// Die Modell-Tests brauchen eine echte, frische Datenbank aus config.test.php.
putenv('REVIEW_CONFIG=' . __DIR__ . '/config.test.php');
$testCfg = require __DIR__ . '/config.test.php';
foreach (['', '-wal', '-shm'] as $suffix) {
    @unlink($testCfg['DB_PATH'] . $suffix);
}

require_once __DIR__ . '/../db.php';
require_once __DIR__ . '/../bunny.php';
require_once __DIR__ . '/../edl.php';
require_once __DIR__ . '/../auth.php';
require_once __DIR__ . '/../totp.php';
require_once __DIR__ . '/../model.php';
require_once __DIR__ . '/../api.php';
require_once __DIR__ . '/../admin.php';

$pass = 0;
$fail = 0;

function check(string $name, mixed $expected, mixed $actual): void {
    global $pass, $fail;
    if ($expected === $actual) {
        echo "  ok    $name\n";
        $pass++;
    } else {
        echo "  FAIL  $name\n        erwartet: " . var_export($expected, true)
            . "\n        bekommen: " . var_export($actual, true) . "\n";
        $fail++;
    }
}

echo "Konfiguration\n";
check('vollständige Konfiguration', [], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_API_KEY' => 'k', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 't',
]));
check('fehlende und Platzhalter-Werte', ['BUNNY_API_KEY', 'BUNNY_TOKEN_KEY'], config_missing_keys([
    'BUNNY_LIBRARY_ID' => '1', 'BUNNY_CDN_HOST' => 'h', 'BUNNY_TOKEN_KEY' => 'HIER_EINTRAGEN',
]));

echo "\nURL-Signatur (Vektoren aus BunnyWay/BunnyCDN.TokenAuthentication, e2e/vectors.json)\n";
check('plain',
    'https://token-tester.b-cdn.net/300kb.jpg?token=HS256-o10JRWlsAItyAsdKS6jJKjabHN4FrFsplDHPV1idcX4&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/300kb.jpg', 'SecurityKey', 1598024587));
check('path_only',
    'https://token-tester.b-cdn.net/abc/300kb.jpg?token=HS256-uVZvT3SbEoVKYJyDJgbcsDmSFf73cv-uNUVaJiKWpbQ&token_path=%2Fabc&expires=1598024587',
    bunny_sign_url('https://token-tester.b-cdn.net/abc/300kb.jpg', 'SecurityKey', 1598024587, '/abc'));
// Erwartungswert mit Bunnys Referenz-Signer (php/url_signing.php, Commit 48ff1af)
// erzeugt: sign_bcdn_url(<url>, 'SecurityKey', 0, '', true, '/0f2d7c1e-guid/', '', '', false, 1598024587)
check('Verzeichnis-Token für HLS',
    'https://vz-test.b-cdn.net/bcdn_token=HS256-KmTELhJq2-p3Z6mSVx6VYuWK4V7udg7MaCm1CkiJ0t8&token_path=%2F0f2d7c1e-guid%2F&expires=1598024587/0f2d7c1e-guid/playlist.m3u8',
    bunny_sign_url('https://vz-test.b-cdn.net/0f2d7c1e-guid/playlist.m3u8', 'SecurityKey', 1598024587, '/0f2d7c1e-guid/', true));

echo "\nTUS-Signatur\n";
check('sha256(library_id . api_key . expire . guid)',
    'd6dfb7a9927fc2362d2e48a02f92edbc217ced28bee94a07c71e70a803d58ef2',
    bunny_tus_signature('12345', 'api-key-xyz', 1700000000, '0f2d7c1e-1111-2222-3333-444455556666'));

echo "\nBunny-Status\n";
check('4 ist fertig', 'ready', bunny_map_status(4));
check('5 ist Fehler', 'failed', bunny_map_status(5));
check('6 ist Upload-Fehler', 'failed', bunny_map_status(6));
check('0 bleibt in Arbeit', 'encoding', bunny_map_status(0));
check('3 bleibt in Arbeit', 'encoding', bunny_map_status(3));
check('8 bleibt in Arbeit', 'encoding', bunny_map_status(8));

echo "\nMP4-Höhe\n";
check('höchstens 1080p', 1080, bunny_pick_mp4_height('360p,720p,1080p,2160p'));
check('kleines Original', 720, bunny_pick_mp4_height('240p,360p,720p'));
check('Reihenfolge egal', 720, bunny_pick_mp4_height('720p, 360p'));
check('nur 4K', null, bunny_pick_mp4_height('2160p'));
check('leer', null, bunny_pick_mp4_height(''));
check('null', null, bunny_pick_mp4_height(null));

echo "\nGUID\n";
check('gültige GUID', true, bunny_valid_guid('0f2d7c1e-1111-2222-3333-444455556666'));
check('Großbuchstaben', false, bunny_valid_guid('0F2D7C1E-1111-2222-3333-444455556666'));
check('Pfad-Trick', false, bunny_valid_guid('../videos'));

echo "\nSchema\n";
$old = new SQLite3(':memory:');
$old->exec('CREATE TABLE projects (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, video_url TEXT, allow_download INTEGER, created_at TEXT)');
check('Zustand vor Bunny', 'pre-bunny', db_schema_state($old));
check('alte Datenbank erkannt', true, str_contains((string)db_schema_problem($old), 'alte Datenbank'));
$new = new SQLite3(':memory:');
db_create_schema($new);
check('neue Datenbank in Ordnung', null, db_schema_problem($new));
check('halber Stand gemeldet', true, db_schema_problem(new SQLite3(':memory:')) !== null);
check('Zustand leer', 'empty', db_schema_state(new SQLite3(':memory:')));

$legacy = new SQLite3(':memory:');
$legacy->exec('PRAGMA foreign_keys = ON');
$legacy->exec("CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
    bunny_guid TEXT UNIQUE NOT NULL, video_status TEXT NOT NULL DEFAULT 'uploading',
    download TEXT NOT NULL DEFAULT 'off', password_hash TEXT, original_ext TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, password_version INTEGER NOT NULL DEFAULT 1,
    view_count INTEGER NOT NULL DEFAULT 0, last_viewed_at TEXT, fps REAL,
    start_tc TEXT NOT NULL DEFAULT '01:00:00:00')");
$legacy->exec('CREATE TABLE comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    author TEXT NOT NULL, t REAL, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)');
$legacy->exec("INSERT INTO projects (slug, title, bunny_guid, created_at) VALUES ('abcdefghjk', 'Alt', 'guid-1', '2026-01-01T00:00:00Z')");
$legacy->exec("INSERT INTO comments (project_id, author, body, created_at) VALUES (1, 'Max', 'Hallo', '2026-01-01T00:00:00Z')");
check('Zustand alt', 'legacy', db_schema_state($legacy));
db_migrate($legacy, null);
check('Zustand nach Beiseitelegen', 'current', db_schema_state($legacy));
check('Beiseitelegen: alte Daten bleiben in legacy_projects', 1, (int)$legacy->querySingle('SELECT COUNT(*) FROM legacy_projects'));
check('Beiseitelegen: neue Tabellen leer', 0, (int)$legacy->querySingle('SELECT COUNT(*) FROM videos') + (int)$legacy->querySingle('SELECT COUNT(*) FROM comments'));
check('Zweiter Lauf ändert nichts', 'current', (function ($c) { db_migrate($c, null); return db_schema_state($c); })($legacy));
check('Leere Datenbank ist current nach Schema', 'current', (function () { $c = new SQLite3(':memory:'); db_create_schema($c); return db_schema_state($c); })());
check('Fremdschlüssel comments → versions', 'versions', (function () { $c = new SQLite3(':memory:'); db_create_schema($c); return $c->querySingle("SELECT \"table\" FROM pragma_foreign_key_list('comments')"); })());
check('Fehler beim Beiseitelegen: Rollback lässt alles beim Alten', 'legacy', (function () use ($legacy) {
    $c = new SQLite3(':memory:');
    $c->exec('CREATE TABLE projects (id INTEGER PRIMARY KEY, bunny_guid TEXT)');
    $c->exec('CREATE TABLE comments (id INTEGER PRIMARY KEY, project_id INTEGER)');
    $c->exec('CREATE TABLE legacy_comments (id INTEGER PRIMARY KEY)');
    try { db_migrate($c, null); } catch (Throwable $e) {}
    return db_schema_state($c);
})());

echo "\nMigration download_override (Phase 4)\n";
// Schema wie auf main vor Phase 4: videos ohne download_override.
$pre = new SQLite3(':memory:');
$pre->exec("CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
    download TEXT NOT NULL DEFAULT 'off', password_hash TEXT, password_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, trashed_at TEXT)");
$pre->exec("CREATE TABLE videos (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE, download TEXT NOT NULL DEFAULT 'off',
    no_download INTEGER NOT NULL DEFAULT 0, password_hash TEXT, password_version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, trashed_at TEXT)");
$pre->exec("INSERT INTO projects (slug, title, download, created_at) VALUES ('pppppppppp', 'P', 'both', 'x')");
$pre->exec("INSERT INTO videos (slug, title, project_id, no_download, created_at) VALUES ('aaaaaaaaaa', 'an', 1, 0, 'x')");
$pre->exec("INSERT INTO videos (slug, title, project_id, no_download, created_at) VALUES ('bbbbbbbbbb', 'aus', 1, 1, 'x')");
$pre->exec("INSERT INTO videos (slug, title, project_id, download, created_at) VALUES ('cccccccccc', 'einzeln', NULL, 'mp4', 'x')");
db_create_schema($pre);
check('Spalte angelegt', true, db_has_column($pre, 'videos', 'download_override'));
check('Video ohne Schalter erbt', 'inherit', $pre->querySingle("SELECT download_override FROM videos WHERE slug = 'aaaaaaaaaa'"));
check('Video mit Schalter wird off', 'off', $pre->querySingle("SELECT download_override FROM videos WHERE slug = 'bbbbbbbbbb'"));
check('Einzelnes Video bleibt inherit', 'inherit', $pre->querySingle("SELECT download_override FROM videos WHERE slug = 'cccccccccc'"));
check('Einzelnes Video behält download', 'mp4', $pre->querySingle("SELECT download FROM videos WHERE slug = 'cccccccccc'"));
check('no_download bleibt', 1, (int)$pre->querySingle("SELECT no_download FROM videos WHERE slug = 'bbbbbbbbbb'"));
$pre->exec("UPDATE videos SET download_override = 'mp4' WHERE slug = 'aaaaaaaaaa'");
db_create_schema($pre);
check('Zweiter Lauf ändert nichts', 'mp4', $pre->querySingle("SELECT download_override FROM videos WHERE slug = 'aaaaaaaaaa'"));
check('Zweiter Lauf: off bleibt', 'off', $pre->querySingle("SELECT download_override FROM videos WHERE slug = 'bbbbbbbbbb'"));

echo "\nDownload-Dateiname\n";
// Formel live gegen die Library geprüft (2026-10-08): der Parameter geht
// unkodiert in die Signatur, in der URL steht er kodiert. Ohne Signatur sperrt Bunny.
check('dl in der Signatur',
    'https://vz-test.b-cdn.net/0f2d7c1e-guid/original?token=HS256-0pA82KBohzw9tbaLPf0stvVhgDab_NEieVFPyVd4uQo&dl=Mein%20Spot.mov&expires=1598024587',
    bunny_sign_url('https://vz-test.b-cdn.net/0f2d7c1e-guid/original', 'SecurityKey', 1598024587, '', false, ['dl' => 'Mein Spot.mov']));
check('Titel mit Endung', 'Mein Spot.mov', download_filename('Mein Spot', '.mov'));
check('Umlaute umschreiben', 'Gruesse aus Muenchen Strasse.mp4', download_filename('Grüße aus München Straße', '.mp4'));
check('Anführungszeichen und Schrägstriche weg', 'ab cd.mp4', download_filename('a"b / c\\d', '.mp4'));
check('Leerzeichen zusammenfassen', 'a b.mp4', download_filename("  a \t  b  ", '.mp4'));
check('leerer Titel', 'video.mp4', download_filename('"""', '.mp4'));
check('ohne Endung', 'Spot', download_filename('Spot', ''));
check('Endung aus Dateiname', '.mov', original_extension('Spot_v3 FINAL.MOV'));
check('Endung mxf', '.mxf', original_extension('a.b.mxf'));
check('keine Endung', '', original_extension('Spot'));
check('Endung mit Unsinn', '', original_extension('Spot.m"ov'));
check('Endung zu lang', '', original_extension('Spot.verylongext'));

echo "\nTimecode\n";
check('Basis 25', 25, tc_base(25.0));
check('Basis 23,976', 24, tc_base(23.976));
check('Basis 29,97', 30, tc_base(29.97));
check('TC in Frames', 90000, tc_to_frames('01:00:00:00', 25));
check('TC mit Frames', 90137, tc_to_frames('01:00:05:12', 25));
check('Frames zu groß für Basis', null, tc_to_frames('01:00:00:25', 25));
check('Frames passen zu 30', 3000 * 30 + 29, tc_to_frames('00:50:00:29', 30));
check('kurzes Format', null, tc_to_frames('1:00:00:00', 25));
check('Minuten über 59', null, tc_to_frames('01:60:00:00', 25));
check('Frames in TC', '01:00:05:12', tc_from_frames(90137, 25));
check('Stunde läuft um', '00:00:00:00', tc_from_frames(24 * 3600 * 25, 25));
check('Format gültig', true, valid_timecode_format('01:00:00:29'));
check('Format ungültig', false, valid_timecode_format('01:00:00'));

echo "\nEDL\n";
check('Pipe und Umbruch', 'a b c', edl_clean("a |\n b\t\tc "));
$edlComments = [
    ['t' => 10.0, 'author' => 'Ben',   'body' => "Zeile eins\nZeile zwei | mit Pipe", 'done' => true],
    ['t' => null, 'author' => 'Anna',  'body' => 'Allgemein: Musik leiser',           'done' => false],
    ['t' => 5.48, 'author' => 'Anna',  'body' => 'Logo zwei Frames früher',           'done' => false],
    ['t' => 0.0,  'author' => 'Max|X', 'body' => "  Start  \t sauber ",              'done' => false],
];
check('EDL 25 fps', file_get_contents(__DIR__ . '/fixtures/edl-25.edl'),
    build_edl('Spot 30s | "Final"', 25.0, '01:00:00:00', $edlComments));
check('EDL 23,976 fps', file_get_contents(__DIR__ . '/fixtures/edl-23976.edl'),
    build_edl('Spot 30s | "Final"', 23.976, '00:59:59:12', $edlComments));
check('gleicher Frame wird ein Marker',
    "TITLE: x\nFCM: NON-DROP FRAME\n\n"
    . "001  001      V     C        01:00:01:00 01:00:01:01 01:00:01:00 01:00:01:01\n"
    . " |C:ResolveColorRed |M:Anna: eins / Ben: zwei |D:1\n\n"
    . "002  001      V     C        01:00:02:00 01:00:02:01 01:00:02:00 01:00:02:01\n"
    . " |C:ResolveColorGreen |M:Cem: drei |D:1\n\n",
    build_edl('x', 25.0, '01:00:00:00', [
        ['t' => 1.0,  'author' => 'Anna', 'body' => 'eins', 'done' => true],
        ['t' => 1.01, 'author' => 'Ben',  'body' => 'zwei', 'done' => false],
        ['t' => 2.0,  'author' => 'Cem',  'body' => 'drei', 'done' => true],
    ]));
check('Start-TC passt nicht', null, build_edl('x', 25.0, '01:00:00:25', $edlComments));
check('ohne Kommentare', "TITLE: Review\nFCM: NON-DROP FRAME\n\n", build_edl('|', 25.0, '01:00:00:00', []));

echo "\nLink-Vorschau\n";
check('Chrome zählt', false, is_link_preview('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36'));
check('iPhone Safari zählt', false, is_link_preview('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'));
check('WhatsApp', true, is_link_preview('WhatsApp/2.23.20.0 A'));
check('iMessage', true, is_link_preview('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0'));
check('Slack', true, is_link_preview('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)'));
check('Telegram', true, is_link_preview('TelegramBot (like TwitterBot)'));
check('curl', true, is_link_preview('curl/8.7.1'));
check('leer', true, is_link_preview(''));

echo "\nDownload-Auswahl\n";
check('mp4 ohne Parameter', 'mp4', download_choice('mp4', null));
check('mp4 ignoriert Parameter', 'mp4', download_choice('mp4', 'original'));
check('original ohne Parameter', 'original', download_choice('original', null));
check('original ignoriert Parameter', 'original', download_choice('original', 'mp4'));
check('beides mit mp4', 'mp4', download_choice('both', 'mp4'));
check('beides mit original', 'original', download_choice('both', 'original'));
check('beides ohne Parameter', null, download_choice('both', null));
check('beides mit ungültigem Parameter', null, download_choice('both', 'alles'));
check('aus', null, download_choice('off', 'mp4'));

echo "\nRate-Limit: IPv6 pro /64\n";
check('IPv4 bleibt', '203.0.113.7', ip_bucket('203.0.113.7'));
check('IPv6 wird /64', '2001:a61:2b3a:a701::/64', ip_bucket('2001:a61:2b3a:a701:284c:510b:d7dc:c0ee'));
check('IPv6 gleiches /64', ip_bucket('2001:a61:2b3a:a701::1'), ip_bucket('2001:a61:2b3a:a701:ffff::2'));
check('IPv6 anderes /64', false, ip_bucket('2001:a61:2b3a:a701::1') === ip_bucket('2001:a61:2b3a:a702::1'));
check('IPv4-mapped wie IPv4', '203.0.113.7', ip_bucket('::ffff:203.0.113.7'));
check('Unsinn bleibt', 'kaputt', ip_bucket('kaputt'));

echo "\nTOTP (Testvektoren aus RFC 6238, SHA1, letzte 6 Ziffern)\n";
$rfc = base32_encode('12345678901234567890');
check('Base32 hin und zurück', '12345678901234567890', base32_decode($rfc));
check('T = 59', '287082', totp_code('12345678901234567890', intdiv(59, 30)));
check('T = 1111111109', '081804', totp_code('12345678901234567890', intdiv(1111111109, 30)));
check('T = 2000000000', '279037', totp_code('12345678901234567890', intdiv(2000000000, 30)));
$now = 1111111109;
check('Code passt', intdiv($now, 30), totp_match($rfc, '081804', $now, null));
check('Code zwei Schritte alt', null, totp_match($rfc, '081804', $now + 60, null));
check('Code schon benutzt', null, totp_match($rfc, '081804', $now, intdiv($now, 30)));
check('Falscher Code', null, totp_match($rfc, '000000', $now, null));

echo "\nModell\n";
$ts = '2026-10-31T00:00:00Z';
db_run("INSERT INTO projects (slug, title, created_at) VALUES ('projslug01x', 'Projekt', :t)", [':t' => $ts]);
$pid = (int)db()->lastInsertRowID();
db_run("INSERT INTO projects (slug, title, created_at, trashed_at) VALUES ('trashproj01', 'Im Papierkorb', :t, :t)", [':t' => $ts]);
$trashedPid = (int)db()->lastInsertRowID();
db_run("INSERT INTO videos (slug, title, project_id, created_at) VALUES ('vidslug0001', 'Video', :p, :t)", [':p' => $pid, ':t' => $ts]);
$vid = (int)db()->lastInsertRowID();
db_run("INSERT INTO videos (slug, title, project_id, created_at) VALUES ('vidslug0002', 'Im Papierkorb', :p, :t)", [':p' => $trashedPid, ':t' => $ts]);
$vidInTrashedProject = (int)db()->lastInsertRowID();
db_run("INSERT INTO videos (slug, title, created_at) VALUES ('vidsingle01', 'Einzeln', :t)", [':t' => $ts]);
$vidSingle = (int)db()->lastInsertRowID();
$versionIds = [];
foreach ([1, 2, 3] as $n) {
    db_run("INSERT INTO versions (video_id, number, bunny_guid, video_status, created_at) VALUES (:v, :n, :g, :s, :t)",
        [':v' => $vid, ':n' => $n, ':g' => "guid-$n", ':s' => $n === 3 ? 'ready' : 'encoding', ':t' => $ts]);
    $versionIds[$n] = (int)db()->lastInsertRowID();
}
// Version 3: ein offener, ein erledigter Kommentar. Version 1: ein offener.
foreach ([[3, 0, 5.0, 'b'], [3, 1, null, 'a'], [3, 0, 1.0, 'c'], [1, 0, 2.0, 'alt']] as [$n, $done, $t, $body]) {
    db_run("INSERT INTO comments (version_id, author, t, body, done, created_at) VALUES (:v, 'Anna', :t, :b, :d, :c)",
        [':v' => $versionIds[$n], ':t' => $t, ':b' => $body, ':d' => $done, ':c' => $ts]);
}

echo "\nE-Mail an Kommentaren\n";
$pre2 = new SQLite3(':memory:');
$pre2->exec('CREATE TABLE comments (id INTEGER PRIMARY KEY AUTOINCREMENT, version_id INTEGER NOT NULL, author TEXT NOT NULL, t REAL, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)');
$pre2->exec("INSERT INTO comments (version_id, author, body, created_at) VALUES (1, 'Anna', 'alt', '2026-01-01T00:00:00Z')");
check('E-Mail: vor der Migration fehlt die Spalte', false, db_has_column($pre2, 'comments', 'email'));
db_add_comment_email($pre2);
check('E-Mail: nach der Migration ist die Spalte da', true, db_has_column($pre2, 'comments', 'email'));
check('E-Mail: alte Zeile hat NULL', null, $pre2->querySingle('SELECT email FROM comments WHERE id = 1'));
db_add_comment_email($pre2);
check('E-Mail: zweiter Lauf wirft nicht und ändert nichts', 1, (int)$pre2->querySingle('SELECT COUNT(*) FROM comments'));
check('E-Mail: frisches Schema hat die Spalte', true, (function () { $c = new SQLite3(':memory:'); db_create_schema($c); return db_has_column($c, 'comments', 'email'); })());
db_run("UPDATE comments SET email = 'anna@example.com' WHERE version_id = :v AND body = 'c'", [':v' => $versionIds[3]]);
$ohne = version_comments($versionIds[3]);
$mit = version_comments($versionIds[3], true);
check('E-Mail: version_comments ohne Flag hat kein Feld email', false, array_key_exists('email', $ohne[0]));
check('E-Mail: version_comments mit Flag hat das Feld', true, array_key_exists('email', $mit[0]));
$byBody = static fn(array $rows, string $b): array => array_values(array_filter($rows, static fn(array $r): bool => $r['body'] === $b))[0];
check('E-Mail: Wert kommt an', 'anna@example.com', $byBody($mit, 'c')['email']);
check('E-Mail: Zeile ohne E-Mail liefert NULL', null, $byBody($mit, 'b')['email']);
check('E-Mail: ohne Flag steht sie nirgends im Ergebnis', false, str_contains(json_encode($ohne), 'anna@example.com'));

check('effective_download einzeln', 'mp4', effective_download(['project_id' => null, 'download' => 'mp4', 'no_download' => 0], null));
check('effective_download erbt', 'both', effective_download(['project_id' => 1, 'download' => 'off', 'no_download' => 0], ['download' => 'both']));
// Phase 4: download_override statt Schalter. no_download allein wirkt nicht mehr.
check('effective_download eigener Modus aus', 'off', effective_download(['project_id' => 1, 'download' => 'mp4', 'no_download' => 1, 'download_override' => 'off'], ['download' => 'both']));
foreach (['off', 'mp4', 'original', 'both'] as $pd) {
    check("effective_download Projekt {$pd}, Video inherit", $pd, effective_download(['project_id' => 1, 'download' => 'off', 'download_override' => 'inherit'], ['download' => $pd]));
    foreach (['off', 'mp4', 'original', 'both'] as $vd) {
        check("effective_download Projekt {$pd}, Video {$vd}", $vd, effective_download(['project_id' => 1, 'download' => 'off', 'download_override' => $vd], ['download' => $pd]));
    }
}
check('effective_download einzeln ignoriert override', 'mp4', effective_download(['project_id' => null, 'download' => 'mp4', 'download_override' => 'off'], null));
check('parse_download_override inherit', 'inherit', parse_download_override(['download_override' => 'inherit']));
check('parse_download_override original', 'original', parse_download_override(['download_override' => 'original']));
check('parse_download_override ungültig', null, parse_download_override(['download_override' => 'alles']));
check('parse_download_override alter Schalter an', 'off', parse_download_override(['no_download' => true]));
check('parse_download_override alter Schalter aus', 'inherit', parse_download_override(['no_download' => false]));
check('parse_download_override nichts', 'inherit', parse_download_override([]));
check('access_owner Projekt', 'p:projslug', access_owner(['slug' => 'vidslug', 'password_hash' => null, 'password_version' => 1, 'project_id' => 1], ['slug' => 'projslug', 'password_hash' => 'h', 'password_version' => 4])['key']);
check('access_owner Projekt: Hash und Version vom Projekt', ['h', 4], (function () {
    $o = access_owner(['slug' => 'vidslug', 'password_hash' => null, 'password_version' => 1, 'project_id' => 1], ['slug' => 'projslug', 'password_hash' => 'h', 'password_version' => 4]);
    return [$o['hash'], $o['version']];
})());
check('access_owner einzeln', 'vidslug', access_owner(['slug' => 'vidslug', 'password_hash' => 'h', 'password_version' => 2, 'project_id' => null], null)['key']);
check('access_owner einzeln: Version', 2, access_owner(['slug' => 'vidslug', 'password_hash' => 'h', 'password_version' => 2, 'project_id' => null], null)['version']);
check('has_access ohne Passwort', true, has_access(['key' => 'x', 'hash' => null, 'version' => 1]));
check('find_video_by_slug', $vid, find_video_by_slug('vidslug0001')['id']);
check('find_video_by_slug ungültig', null, find_video_by_slug('../x'));
check('find_video_by_slug unbekannt', null, find_video_by_slug('unbekannt01'));
check('find_project_by_slug', $pid, find_project_by_slug('projslug01x')['id']);
check('find_project_by_slug ungültig', null, find_project_by_slug('A'));
check('find_video', 'Video', find_video($vid)['title']);
check('find_video unbekannt', null, find_video(9999));
check('find_project', 'Projekt', find_project($pid)['title']);
check('find_version', 2, find_version($versionIds[2])['number']);
check('find_version unbekannt', null, find_version(9999));
check('video_is_trashed normal', false, video_is_trashed(find_video($vid)));
check('video_is_trashed selbst', true, video_is_trashed(['trashed_at' => $ts, 'project_id' => null]));
check('video_is_trashed einzeln lebt', false, video_is_trashed(find_video($vidSingle)));
check('video_is_trashed über Projekt', true, video_is_trashed(find_video($vidInTrashedProject)));
check('current_version nimmt höchste Nummer', 3, current_version($vid)['number']);
check('current_version ohne Versionen', null, current_version($vidSingle));
check('video_versions absteigend', [3, 2, 1], array_column(video_versions($vid), 'number'));
check('version_by_number', $versionIds[2], version_by_number($vid, 2)['id']);
check('version_by_number unbekannt', null, version_by_number($vid, 7));
check('offene Kommentare nur aktuelle Version', 2, open_comment_count($versionIds[3]));
check('Kommentare gesamt', 3, comment_count($versionIds[3]));
check('Kommentare der alten Version zählen nicht mit', 1, comment_count($versionIds[1]));
check('version_comments Reihenfolge', ['a', 'c', 'b'], array_column(version_comments($versionIds[3]), 'body'));
check('version_comments Typen', [true, 1.0], (function () use ($versionIds) {
    $c = version_comments($versionIds[3]);
    return [$c[0]['done'], $c[1]['t']];
})());
check('thumbnail_url nur bei ready', null, thumbnail_url(find_version($versionIds[1])));
check('thumbnail_url signiert', true, (function () use ($versionIds) {
    $u = thumbnail_url(find_version($versionIds[3]));
    return str_starts_with((string)$u, 'https://vz-fake.b-cdn.net/guid-3/thumbnail.jpg?token=') && str_contains($u, 'expires=');
})());
check('count_view zählt pro Version', [1, 0], (function () use ($versionIds) {
    count_view($versionIds[3]);
    return [(int)find_version($versionIds[3])['view_count'], (int)find_version($versionIds[2])['view_count']];
})());
check('refresh_version_status lässt fertige Version stehen', 'ready', refresh_version_status(find_version($versionIds[3]))['video_status']);
check('backfill_fps lässt Version ohne ready stehen', 'encoding', backfill_fps(find_version($versionIds[1]))['video_status']);
check('current_version überspringt Papierkorb', 2, (function () use ($vid) { db_run("UPDATE versions SET trashed_at = '2026-10-31T00:00:00Z' WHERE video_id = :v AND number = 3", [':v' => $vid]); return current_version($vid)['number']; })());
check('video_versions ohne Papierkorb', [2, 1], array_column(video_versions($vid), 'number'));
check('version_by_number ohne Papierkorb', null, version_by_number($vid, 3));

echo "\nPapierkorb\n";
$tsOld = '2026-01-01T00:00:00Z';
db_run("INSERT INTO projects (slug, title, created_at) VALUES ('trashpro02x', 'Papierkorb-Projekt', :t)", [':t' => $ts]);
$tpid = (int)db()->lastInsertRowID();
$mkVideo = function (string $slug, string $title, ?int $project, ?string $trashed) use ($ts): int {
    db_run('INSERT INTO videos (slug, title, project_id, created_at, trashed_at) VALUES (:s, :ti, :p, :t, :tr)',
        [':s' => $slug, ':ti' => $title, ':p' => $project, ':t' => $ts, ':tr' => $trashed]);
    return (int)db()->lastInsertRowID();
};
$mkVersion = function (int $video, int $n, string $guid) use ($ts): int {
    db_run("INSERT INTO versions (video_id, number, bunny_guid, video_status, created_at) VALUES (:v, :n, :g, 'ready', :t)",
        [':v' => $video, ':n' => $n, ':g' => $guid, ':t' => $ts]);
    return (int)db()->lastInsertRowID();
};
$vInP = $mkVideo('trashvid001', 'Im Projekt', $tpid, null);
$vEarly = $mkVideo('trashvid002', 'Früher gelöscht', $tpid, $tsOld);
$vOrphan = $mkVideo('trashvid003', 'Verwaist', $trashedPid, $tsOld);
$vOnly = $mkVideo('trashvid004', 'Eine Version', null, null);
$onlyVersion = $mkVersion($vOnly, 1, 'guid-only-1');
$vTwo = $mkVideo('trashvid005', 'Zwei Versionen', null, null);
$twoV1 = $mkVersion($vTwo, 1, 'guid-two-1');
$twoV2 = $mkVersion($vTwo, 2, 'guid-two-2');

check('trash_items zählt neu gesetzte Einträge', 1, trash_items([['type' => 'project', 'id' => $tpid]]));
check('trash_items ändert nichts doppelt', 0, trash_items([['type' => 'project', 'id' => $tpid]]));
check('Projekt im Papierkorb versteckt Videos', true, video_is_trashed(find_video($vInP)));
check('Video im Projekt bekommt kein eigenes trashed_at', null, find_video($vInP)['trashed_at']);
check('Liste zeigt nur das Projekt', ['project'], array_column(array_filter(trash_list(), fn($i) => $i['type'] !== 'version' && ($i['id'] === $tpid || $i['id'] === $vInP)), 'type'));
check('Liste: früher gelöschtes Video unter Projekt im Papierkorb fehlt', [], array_filter(trash_list(), fn($i) => $i['type'] === 'video' && $i['id'] === $vEarly));
check('Liste: Felder', ['project', 'Papierkorb-Projekt', null], (function () use ($tpid) {
    $i = array_values(array_filter(trash_list(), fn($i) => $i['type'] === 'project' && $i['id'] === $tpid))[0];
    return [$i['type'], $i['title'], $i['parent_title']];
})());
check('Liste: purge_at nach TRASH_DAYS', gmdate('Y-m-d\TH:i:s\Z', strtotime($tsOld) + 14 * 86400), (function () use ($mkVideo, $tsOld) {
    $solo = $mkVideo('trashvid009', 'Solo', null, $tsOld);
    return array_values(array_filter(trash_list(), fn($i) => $i['type'] === 'video' && $i['id'] === $solo))[0]['purge_at'];
})());
check('Vorher einzeln gelöschtes Video bleibt liegen', true, (function () use ($tpid, $vEarly) { trash_restore([['type' => 'project', 'id' => $tpid]]); return find_video($vEarly)['trashed_at'] !== null; })());
check('Projekt wiederhergestellt', null, find_project($tpid)['trashed_at']);
check('Video im Projekt wieder erreichbar', false, video_is_trashed(find_video($vInP)));
check('Liste zeigt jetzt das früher gelöschte Video mit Projekttitel', 'Papierkorb-Projekt', (function () use ($vEarly) {
    return array_values(array_filter(trash_list(), fn($i) => $i['type'] === 'video' && $i['id'] === $vEarly))[0]['parent_title'];
})());
check('Wiederherstellen ohne Projekt wird einzeln', null, (function () use ($vOrphan) { trash_restore([['type' => 'video', 'id' => $vOrphan]]); return find_video($vOrphan)['project_id']; })());
check('Wiederherstellen ohne Projekt: Einstellungen zurückgesetzt', ['off', 0, null, null], (function () use ($vOrphan) {
    $v = find_video($vOrphan);
    return [$v['download'], (int)$v['no_download'], $v['password_hash'], $v['trashed_at']];
})());
check('Wiederherstellen ohne Projekt: Passwortversion steigt', 2, (int)find_video($vOrphan)['password_version']);
check('Wiederherstellen mit lebendem Projekt bleibt im Projekt', $tpid, (function () use ($vEarly, $tpid) { trash_restore([['type' => 'video', 'id' => $vEarly]]); return (int)find_video($vEarly)['project_id']; })());
check('Letzte Version nicht einzeln löschbar', 'TrashError', (function () use ($onlyVersion) { try { trash_items([['type' => 'version', 'id' => $onlyVersion]]); return 'kein Fehler'; } catch (TrashError $e) { return 'TrashError'; } })());
check('Letzte Version bleibt unverändert', null, find_version($onlyVersion)['trashed_at']);
check('Alle Versionen auf einmal: Fehler, nichts geändert', [null, null], (function () use ($twoV1, $twoV2) {
    try { trash_items([['type' => 'version', 'id' => $twoV1], ['type' => 'version', 'id' => $twoV2]]); } catch (TrashError $e) {}
    return [find_version($twoV1)['trashed_at'], find_version($twoV2)['trashed_at']];
})());
check('Eine von zwei Versionen einzeln löschbar', 1, trash_items([['type' => 'version', 'id' => $twoV2]]));
check('Version im Papierkorb ist nicht mehr aktuell', 1, current_version($vTwo)['number']);
check('Liste: Version mit Videotitel', ['Version 2', 'Zwei Versionen'], (function () use ($twoV2) {
    $i = array_values(array_filter(trash_list(), fn($i) => $i['type'] === 'version' && $i['id'] === $twoV2))[0];
    return [$i['title'], $i['parent_title']];
})());
check('Video samt Version im selben Aufruf: Version zählt nicht einzeln', 1, trash_items([['type' => 'video', 'id' => $vOnly], ['type' => 'version', 'id' => $onlyVersion]]));
check('Version restore', 1, trash_restore([['type' => 'version', 'id' => $twoV2]]));
check('Purge ohne Papierkorb-Eintrag löscht nichts', [0, true], [trash_purge([['type' => 'video', 'id' => $vInP]]), find_video($vInP) !== null]);
check('Purge entfernt Video ohne Version', [1, null], (function () use ($mkVideo) {
    $id = $mkVideo('trashvid006', 'Leer', null, '2026-01-01T00:00:00Z');
    return [trash_purge([['type' => 'video', 'id' => $id]]), find_video($id)];
})());
check('Purge mit Alter lässt Neues liegen und nimmt Altes', [true, true], (function () use ($mkVideo) {
    $id = $mkVideo('trashvid007', 'Frisch', null, now_iso());
    return [trash_purge(null, 30) >= 1, find_video($id) !== null];
})());
check('Purge null mit Alter nimmt Altes, samt Projekt', [true, null, null], (function () use ($mkVideo, $ts) {
    db_run("INSERT INTO projects (slug, title, created_at, trashed_at) VALUES ('trashpro03x', 'Alt', :t, '2026-01-01T00:00:00Z')", [':t' => $ts]);
    $p = (int)db()->lastInsertRowID();
    $v = $mkVideo('trashvid008', 'Im alten Projekt', $p, null);
    return [trash_purge(null, 30) >= 1, find_project($p), find_video($v)];
})());

echo "\nAPI-Tokens\n";
[$tokId, $tok] = token_create('Resolve Test');
check('Token hat Präfix und Länge', [true, 68], [str_starts_with($tok, 'rvw_'), strlen($tok)]);
check('Token wird gefunden', $tokId, (int)(token_find($tok)['id'] ?? 0));
check('Falsches Token', null, token_find('rvw_' . str_repeat('0', 64)));
check('Token ohne Präfix', null, token_find(substr($tok, 4)));
check('Hash statt Token geht nicht', null, token_find(hash('sha256', $tok)));
check('Datenbank speichert kein Klartext-Token', 0, (int)db_one('SELECT COUNT(*) AS n FROM api_tokens WHERE token_hash = :t', [':t' => $tok])['n']);
check('Liste ohne Hash', false, array_key_exists('token_hash', token_list()[0]));
check('Sperren', true, token_revoke($tokId));
check('Zweites Sperren ändert nichts', false, token_revoke($tokId));
check('Gesperrtes Token gilt nicht', null, token_find($tok));
check('Leerer Name wird abgelehnt', true, (function () {
    try { token_create('  '); return false; } catch (InvalidArgumentException $e) { return true; }
})());

echo "\nToken-Prüfung\n";
[, $tok2] = token_create('Resolve Rate');
db_run('DELETE FROM rate_limit');
check('Gültiges Token', 'ok', token_check($tok2));
check('last_used_at gesetzt', true, token_find($tok2)['last_used_at'] !== null);
check('Falsches Token', 'invalid', token_check('rvw_' . str_repeat('a', 64)));
for ($i = 0; $i < 19; $i++) { token_check('rvw_' . str_repeat('b', 64)); }
check('Nach 20 Fehlversuchen gesperrt, auch richtiges Token', 'limited', token_check($tok2));
db_run('DELETE FROM rate_limit');
check('Nach Ablauf wieder gültig', 'ok', token_check($tok2));

echo "\nFramerate und Start-Timecode beim Anlegen\n";
check('Ohne Werte wie bisher', [null, '01:00:00:00'], parse_fps_start([]));
check('25 fps ohne Start', [25.0, '01:00:00:00'], parse_fps_start(['fps' => 25]));
check('23.976 mit Start', [23.976, '00:59:50:23'], parse_fps_start(['fps' => 23.976, 'start_tc' => '00:59:50:23']));
check('fps als Text', [29.97, '01:00:00:00'], parse_fps_start(['fps' => '29.97']));

echo "\nErledigt-Status aus Resolve\n";
(function () {
    $video = function (string $slug): int {
        db_run('INSERT INTO videos (slug, title, created_at) VALUES (:s, :s, :c)', [':s' => $slug, ':c' => now_iso()]);
        $vid = (int)db()->lastInsertRowID();
        db_run("INSERT INTO versions (video_id, number, bunny_guid, created_at) VALUES (:v, 1, :g, :c)",
            [':v' => $vid, ':g' => 'guid-' . $slug, ':c' => now_iso()]);
        return (int)db()->lastInsertRowID();
    };
    $comment = function (int $ver): int {
        db_run("INSERT INTO comments (version_id, author, t, body, created_at) VALUES (:v, 'A', 1.0, 'x', :c)", [':v' => $ver, ':c' => now_iso()]);
        return (int)db()->lastInsertRowID();
    };
    $done = fn(int $id): int => (int)db_one('SELECT done FROM comments WHERE id = :i', [':i' => $id])['done'];
    $v1 = $video('resolvedone1');
    $v2 = $video('resolvedone2');
    [$a, $b, $other] = [$comment($v1), $comment($v1), $comment($v2)];
    check('Zwei erledigt', ['updated' => [$a, $b], 'missing' => []],
        set_comments_done($v1, [['id' => $a, 'done' => true], ['id' => $b, 'done' => true]]));
    check('Stand in der Datenbank', [1, 1], [$done($a), $done($b)]);
    check('Doppelter Aufruf', ['updated' => [$a], 'missing' => []], set_comments_done($v1, [['id' => $a, 'done' => true]]));
    set_comments_done($v1, [['id' => $a, 'done' => false]]);
    check('Wieder offen', [0, 1], [$done($a), $done($b)]);
    check('Fremde Version und gelöschte Id', ['updated' => [], 'missing' => [$other, 999999]],
        set_comments_done($v1, [['id' => $other, 'done' => true], ['id' => 999999, 'done' => true]]));
    check('Fremder Kommentar unverändert', 0, $done($other));
})();
check('Änderungen gültig', [['id' => 4, 'done' => false]], parse_done_changes([['id' => 4, 'done' => false, 'x' => 1]]));
check('Änderungen ungültig', array_fill(0, 7, null), array_map('parse_done_changes', [
    null, [], 'x', [['id' => '4', 'done' => true]], [['id' => 0, 'done' => true]], [['id' => 4, 'done' => 1]],
    array_fill(0, 501, ['id' => 1, 'done' => true]),
]));

// --- weitere Tests hier einfügen ---

echo "\n$pass bestanden, $fail fehlgeschlagen\n";
exit($fail === 0 ? 0 : 1);
