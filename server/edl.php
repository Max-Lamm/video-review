<?php
declare(strict_types=1);

/*
 * EDL-Export der Kommentare als Resolve-Marker (CMX3600). Reine Funktionen
 * ohne Datenbank und Netz. Resolve liest die Datei über
 * Timeline → Import → Timeline Markers from EDL.
 */

/** Zählbasis für Non-Drop-Frame: 23,976 zählt mit 24, 29,97 mit 30. */
function tc_base(float $fps): int {
    return max(1, (int)round($fps));
}

/** "HH:MM:SS:FF" in Frames. Null bei falschem Format oder wenn FF nicht zur Basis passt. */
function tc_to_frames(string $tc, int $base): ?int {
    if (!preg_match('/^(\d{2}):([0-5]\d):([0-5]\d):(\d{2})$/', $tc, $m)) {
        return null;
    }
    if ((int)$m[4] >= $base) {
        return null;
    }
    return (((int)$m[1] * 60 + (int)$m[2]) * 60 + (int)$m[3]) * $base + (int)$m[4];
}

/** Frames in "HH:MM:SS:FF". Die Stunde läuft nach 23 auf 00 um, wie in Resolve. */
function tc_from_frames(int $frames, int $base): string {
    $s = intdiv($frames, $base);
    return sprintf('%02d:%02d:%02d:%02d', intdiv($s, 3600) % 24, intdiv($s, 60) % 60, $s % 60, $frames % $base);
}

/** Nur das Format HH:MM:SS:FF. Ob FF zur Framerate passt, prüft tc_to_frames(). */
function valid_timecode_format(string $tc): bool {
    return tc_to_frames($tc, 100) !== null;
}

/** Eine Zeile für die EDL: "|" trennt bei Resolve die Felder, ein Zeilenumbruch beendet das Event. */
function edl_clean(string $s): string {
    return trim(preg_replace('/\s+/u', ' ', str_replace('|', '', $s)));
}

/**
 * Baut die EDL. $comments sind Zeilen aus project_comments() (t, author,
 * body, done). Kommentare ohne Timecode fehlen. Jedes Event ist 1 Frame
 * lang, mehrere Kommentare auf demselben Frame werden ein Marker (Resolve
 * behält pro Frame nur einen), rot sobald einer davon offen ist. Null, wenn $startTc nicht zur Framerate passt.
 */
function build_edl(string $title, float $fps, string $startTc, array $comments): ?string {
    $base  = tc_base($fps);
    $start = tc_to_frames($startTc, $base);
    if ($start === null) {
        return null;
    }
    $timed = array_values(array_filter($comments, static fn(array $c): bool => $c['t'] !== null));
    usort($timed, static fn(array $a, array $b): int => $a['t'] <=> $b['t']);

    $title = edl_clean($title);
    $out = 'TITLE: ' . ($title === '' ? 'Review' : $title) . "\nFCM: NON-DROP FRAME\n\n";
    $groups = [];
    foreach ($timed as $c) {
        $groups[$start + (int)round((float)$c['t'] * $fps)][] = $c;
    }
    $n = 0;
    foreach ($groups as $frame => $group) {
        $in    = tc_from_frames($frame, $base);
        $outTc = tc_from_frames($frame + 1, $base);
        $open  = array_filter($group, static fn(array $c): bool => !$c['done']) !== [];
        $text  = implode(' / ', array_map(static fn(array $c): string => edl_clean($c['author'] . ': ' . $c['body']), $group));
        $out .= sprintf("%03d  001      V     C        %s %s %s %s\n", ++$n, $in, $outTc, $in, $outTc);
        $out .= ' |C:' . ($open ? 'ResolveColorRed' : 'ResolveColorGreen') . ' |M:' . $text . " |D:1\n\n";
    }
    return $out;
}
