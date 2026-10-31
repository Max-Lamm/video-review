<?php
declare(strict_types=1);
/*
 * Aufräumen, einmal pro Nacht per Cronjob auf dem Uberspace (siehe README):
 * alles, was länger als TRASH_DAYS im Papierkorb liegt, endgültig löschen,
 * samt den Videos bei Bunny. Scheitert Bunny bei einer Version, bleibt sie
 * liegen und die nächste Nacht versucht es wieder.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/bunny.php';
require_once __DIR__ . '/model.php';

$purged = trash_purge(null, (int)config()['TRASH_DAYS']);
echo now_iso(), " Papierkorb: $purged\n";
