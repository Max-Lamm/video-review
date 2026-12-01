<?php
declare(strict_types=1);
/*
 * Aufräumen, einmal pro Nacht per Cronjob auf dem Uberspace (siehe README):
 * alles, was länger als TRASH_DAYS im Papierkorb liegt, endgültig löschen,
 * samt den Videos bei Bunny. Scheitert Bunny bei einer Version, bleibt sie
 * liegen und die nächste Nacht versucht es wieder.
 *
 * Ausgabe nur, wenn etwas im Papierkorb in TRASH_WARN_DAYS Tagen
 * endgültig gelöscht wird. Cron schickt jede Ausgabe per MAILTO, ohne Ausgabe
 * kommt keine Mail.
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/bunny.php';
require_once __DIR__ . '/model.php';

trash_purge(null, (int)config()['TRASH_DAYS']);

const TRASH_WARN_DAYS = 3;
// Nur das 24-Stunden-Fenster genau TRASH_WARN_DAYS Tage vor dem Löschen. So steht
// jeder Eintrag in genau einer Mail. Auf die volle Stunde gerundet, damit die
// Fenster der Nächte (Cron immer zur selben Minute) lückenlos aneinander liegen.
$hour    = intdiv(time(), 3600) * 3600;
$winFrom = $hour + (TRASH_WARN_DAYS - 1) * 86400;
$winTo   = $hour + TRASH_WARN_DAYS * 86400;
$soon    = array_filter(trash_list(), fn(array $r) => strtotime($r['purge_at']) > $winFrom && strtotime($r['purge_at']) <= $winTo);
if ($soon) {
    $types = ['project' => 'Projekt', 'video' => 'Video', 'version' => 'Version'];
    echo 'Review: ', count($soon) === 1 ? '1 Eintrag im Papierkorb wird' : count($soon) . ' Einträge im Papierkorb werden',
        ' in ', TRASH_WARN_DAYS, " Tagen endgültig gelöscht.\n\n";
    foreach (array_reverse($soon) as $r) {
        $title  = $r['type'] === 'version' ? $r['title'] : $types[$r['type']] . ' „' . $r['title'] . '“';
        $parent = $r['parent_title'] === null ? '' : ' (aus „' . $r['parent_title'] . '“)';
        echo '- ', $title, $parent, ', wird am ', date('d.m.Y', strtotime($r['purge_at'])), " gelöscht\n";
    }
    echo "\nWiederherstellen: https://review.maxlamm.de/admin#/papierkorb\n";
}
