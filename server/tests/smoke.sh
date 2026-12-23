#!/usr/bin/env bash
#
# HTTP-Smoke-Tests. Erwartet einen laufenden Server.
#
#   ./server/tests/smoke.sh                          # gegen http://localhost:8080
#   ./server/tests/smoke.sh https://review.maxlamm.de
#
# Die angemeldeten Tests laufen nur lokal gegen den Fake-Bunny:
#   rm -rf "$(php -r 'echo sys_get_temp_dir();')/review-smoke"
#   php -S localhost:8091 server/tests/fake_bunny.php &
#   REVIEW_CONFIG="$PWD/server/tests/config.test.php" php -S localhost:8080 -t server server/index.php &
#   ADMIN_PASSWORD=smoke-test-passwort FAKE_BUNNY=http://localhost:8091 ./server/tests/smoke.sh
#
set -uo pipefail

BASE="${1:-http://localhost:8080}"
PASS=0
FAIL=0

check() {  # check <beschreibung> <erwartet> <tatsächlich>
  if [[ "$2" == "$3" ]]; then
    printf '  ok    %s\n' "$1"
    PASS=$((PASS + 1))
  else
    printf '  FAIL  %s (erwartet %s, bekommen %s)\n' "$1" "$2" "$3"
    FAIL=$((FAIL + 1))
  fi
}

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# Liest ein Feld aus JSON auf stdin. Verschachtelt mit Punkt: "upload.guid".
jfield() {
  php -r '$d = json_decode(stream_get_contents(STDIN), true);
    foreach (explode(".", $argv[1]) as $k) { $d = is_array($d) ? ($d[$k] ?? null) : null; }
    echo is_bool($d) ? ($d ? "true" : "false") : (is_array($d) ? json_encode($d) : (string)$d);' "$1"
}

echo "Smoke-Tests gegen $BASE"
echo

echo "Routing"
check "Startseite ohne Review"        404 "$(code "$BASE/")"
check "zu kurzer Slug"                404 "$(code "$BASE/r/abc")"
check "unbekannter Pfad"              404 "$(code "$BASE/gibtsnicht")"
check "Login-Seite erreichbar"        200 "$(code "$BASE/admin")"

echo
echo "Includes sind keine Einstiegspunkte"
for f in config.php db.php auth.php api.php admin.php bunny.php edl.php cron.php model.php migrate.php token.php views/review.php; do
  got="$(code "$BASE/$f")"
  # Unter Apache 403/404 (per .htaccess), unter `php -S` 200 mit leerem Body,
  # weil der Dev-Server keine .htaccess kennt. Beides ist hier akzeptabel;
  # relevant ist, dass nichts Verwertbares zurückkommt.
  if [[ "$got" == "403" || "$got" == "404" ]]; then
    printf '  ok    %s gesperrt (%s)\n' "$f" "$got"; PASS=$((PASS + 1))
  elif [[ "$BASE" == http://localhost* ]]; then
    printf '  ok    %s (%s, Dev-Server ohne .htaccess)\n' "$f" "$got"; PASS=$((PASS + 1))
  else
    printf '  FAIL  %s erreichbar (%s)\n' "$f" "$got"; FAIL=$((FAIL + 1))
  fi
done

echo
echo "Admin-Endpunkte ohne Session"
J='Content-Type: application/json'
check "Bibliothek"            401 "$(code "$BASE/admin/library")"
check "Links"                 401 "$(code "$BASE/admin/links")"
check "Projekt ansehen"       401 "$(code "$BASE/admin/projects/1")"
check "Projekt anlegen"       401 "$(code -X POST -H "$J" -d '{"title":"x","download":"off"}' "$BASE/admin/projects")"
check "Projekt bearbeiten"    401 "$(code -X POST -H "$J" -d '{}' "$BASE/admin/projects/1")"
check "Video ansehen"         401 "$(code "$BASE/admin/videos/1")"
check "Video anlegen"         401 "$(code -X POST -H "$J" -d '{"title":"x","filename":"x.mp4"}' "$BASE/admin/videos")"
check "Video bearbeiten"      401 "$(code -X POST -H "$J" -d '{}' "$BASE/admin/videos/1")"
check "Neue Version"          401 "$(code -X POST -H "$J" -d '{"filename":"x.mp4"}' "$BASE/admin/videos/1/versions")"
check "Videos verschieben"    401 "$(code -X POST -H "$J" -d '{"ids":[1],"project_id":null}' "$BASE/admin/videos/move")"
check "Upload-Signatur"       401 "$(code "$BASE/admin/versions/1/upload-signature")"
check "Upload melden"         401 "$(code -X POST "$BASE/admin/versions/1/uploaded")"
check "Version bearbeiten"    401 "$(code -X POST -H "$J" -d '{"fps":25}' "$BASE/admin/versions/1")"
check "EDL-Export"            401 "$(code "$BASE/admin/versions/1/edl")"
check "Kommentar löschen"     401 "$(code -X POST "$BASE/admin/comments/1/delete")"
check "Papierkorb ansehen"    401 "$(code "$BASE/admin/trash")"
check "In den Papierkorb"     401 "$(code -X POST -H "$J" -d '{"items":[{"type":"video","id":1}]}' "$BASE/admin/trash")"
check "Wiederherstellen"      401 "$(code -X POST -H "$J" -d '{"items":[{"type":"video","id":1}]}' "$BASE/admin/trash/restore")"
check "Endgültig löschen"     401 "$(code -X POST -H "$J" -d '{"all":true}' "$BASE/admin/trash/purge")"

echo
echo "Alte Routen sind weg"
check "Upload starten"     404 "$(code -X POST -H "$J" -d '{"filename":"x.mp4","size":100}' "$BASE/admin/uploads")"
check "Chunk hochladen"    404 "$(code -X POST --data-binary 'x' "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/chunks/0")"

echo
echo "Öffentliche API"
check "unbekannter Slug"    404 "$(code "$BASE/r/zzzzzzzzzzzzzzzz")"
check "Review unbekannt"    404 "$(code "$BASE/api/review/zzzzzzzzzzzzzzzz")"
check "Projekt unbekannt"   404 "$(code "$BASE/p/zzzzzzzzzzzzzzzz")"
check "Projekt-Video unbekannt" 404 "$(code "$BASE/p/zzzzzzzzzzzzzzzz/yyyyyyyyyyyyyyyy")"
check "Kommentar auf unbekanntes Video" \
      404 "$(code -X POST -H "$J" -d '{"author":"a","body":"b","email":"a@example.com"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/comments")"
check "Unlock unbekanntes Projekt" 404 "$(code -X POST -H "$J" -d '{"password":"x"}' "$BASE/api/project/zzzzzzzzzzzzzzzz/unlock")"

if [[ -n "${ADMIN_PASSWORD:-}" && -n "${FAKE_BUNNY:-}" ]]; then
  JAR="$(mktemp)"
  trap 'rm -f "$JAR"' EXIT

  CSRF="$(curl -s -c "$JAR" -X POST -H 'Content-Type: application/json' \
    -d "{\"password\":\"${ADMIN_PASSWORD}\"}" "$BASE/admin/login" | jfield csrf)"

  if [[ -z "$CSRF" ]]; then
    printf '  FAIL  %s\n' "Login mit ADMIN_PASSWORD fehlgeschlagen, angemeldete Tests übersprungen"
    FAIL=$((FAIL + 1))
  else
    auth_code() { curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }
    auth_body() { curl -s -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }
    # post <pfad> <json>: setzt RCODE und RBODY.
    post() {
      local out
      out="$(curl -s -w $'\n%{http_code}' -b "$JAR" -H "X-CSRF-Token: $CSRF" -X POST -H 'Content-Type: application/json' -d "$2" "$BASE$1")"
      RCODE="${out##*$'\n'}"
      RBODY="${out%$'\n'*}"
    }
    post_code() { post "$1" "$2"; echo "$RCODE"; }
    # ti <typ> <id>: Papierkorb-Auswahl mit einem Eintrag. JSON mit \" in "$(...)" zerlegt bash 3.2 (macOS).
    ti() { printf '{"items":[{"type":"%s","id":%s}]}' "$1" "$2"; }
    fake_status() { curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "$2" "$FAKE_BUNNY/_fake/status/$1"; }
    # vfield <id> <pfad>: Feld aus GET /admin/videos/<id>, z. B. video.version.number
    vfield() { auth_body "$BASE/admin/videos/$1" | jfield "$2"; }
    # pfield <id> <pfad>: Feld aus GET /admin/projects/<id>
    pfield() { auth_body "$BASE/admin/projects/$1" | jfield "$2"; }
    # Feld eines Videos aus der Bibliothek, gefunden über den Titel
    libvideo() {
      auth_body "$BASE/admin/library" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["videos"] ?? [] as $v) { if ($v["title"] === $argv[1]) { $x = $v;
          foreach (explode(".", $argv[2]) as $k) { $x = is_array($x) ? ($x[$k] ?? null) : null; }
          echo is_bool($x) ? ($x ? "true" : "false") : (is_array($x) ? json_encode($x) : (string)$x); } }' "$1" "$2"
    }
    libproject() {
      auth_body "$BASE/admin/library" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["projects"] ?? [] as $p) { if ($p["title"] === $argv[1]) { $x = $p[$argv[2]] ?? "";
          echo is_bool($x) ? ($x ? "true" : "false") : (is_array($x) ? json_encode($x) : (string)$x); } }' "$1" "$2"
    }

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/reset"

    echo
    echo "API-Token"
    HERE="$(cd "$(dirname "$0")" && pwd)"
    TOKEN="$(REVIEW_CONFIG="$HERE/config.test.php" php "$HERE/../token.php" create smoke)"
    BAD="rvw_0000000000000000000000000000000000000000000000000000000000000000"
    tcode() { curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $1" "${@:2}"; }
    check "Token angelegt" 68 "${#TOKEN}"
    check "Bibliothek mit Token" 200 "$(tcode "$TOKEN" "$BASE/admin/library")"
    check "Bibliothek mit falschem Token" 401 "$(tcode "$BAD" "$BASE/admin/library")"
    check "Falsches Token trotz Session" 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H "Authorization: Bearer $BAD" "$BASE/admin/library")"
    check "Kein Cookie bei Token-Aufruf" 0 "$(curl -s -D - -o /dev/null -H "Authorization: Bearer $TOKEN" "$BASE/admin/library" | grep -ci '^set-cookie')"
    check "Projekt anlegen mit Token ohne CSRF" 201 "$(tcode "$TOKEN" -X POST -H "$J" -d '{"title":"smoke-token-proj","download":"off"}' "$BASE/admin/projects")"
    check "Projekt anlegen mit Session ohne CSRF" 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -X POST -H "$J" -d '{"title":"x","download":"off"}' "$BASE/admin/projects")"
    check "Kaputter Header ist kein Token" 401 "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Basic abc" "$BASE/admin/library")"
    TOKEN_PID="$(curl -s -H "Authorization: Bearer $TOKEN" "$BASE/admin/library" | php -r '$d=json_decode(stream_get_contents(STDIN),true); foreach($d["projects"] as $p){ if($p["title"]==="smoke-token-proj") echo $p["id"]; }')"
    post_code /admin/trash "$(ti project "$TOKEN_PID")" > /dev/null
    post_code /admin/trash/purge "$(ti project "$TOKEN_PID")" > /dev/null

    echo
    echo "Endpunkte für Resolve"
    # tpost <pfad> <json>: mit Token, setzt RCODE und RBODY.
    tpost() {
      local out
      out="$(curl -s -w $'\n%{http_code}' -H "Authorization: Bearer $TOKEN" -X POST -H "$J" -d "$2" "$BASE$1")"
      RCODE="${out##*$'\n'}"
      RBODY="${out%$'\n'*}"
    }
    tget() { curl -s -H "Authorization: Bearer $TOKEN" "$BASE$1"; }
    tpost /admin/videos '{"title":"smoke-resolve","filename":"Timeline 1.mov","project_id":null,"download":"off","fps":"abc"}'
    check "fps ungültig" 422 "$RCODE"
    tpost /admin/videos '{"title":"smoke-resolve","filename":"Timeline 1.mov","project_id":null,"download":"off","fps":24,"start_tc":"01:00:00:24"}'
    check "Frames passen nicht zu 24 fps" 422 "$RCODE"
    tpost /admin/videos '{"title":"smoke-resolve","filename":"Timeline 1.mov","project_id":null,"download":"off","start_tc":"01:00:00:00"}'
    check "Start ohne fps" 422 "$RCODE"
    tpost /admin/videos '{"title":"smoke-resolve","filename":"Timeline 1.mov","project_id":null,"download":"off","fps":25,"start_tc":"00:59:50:00"}'
    check "Video mit fps und Start" 201 "$RCODE"
    RVID="$(echo "$RBODY" | jfield id)"
    RVER="$(echo "$RBODY" | jfield version_id)"
    RGUID="$(echo "$RBODY" | jfield upload.guid)"
    check "Version: fps" 25 "$(tget "/admin/versions/$RVER/comments" | jfield version.fps)"
    check "Version: Start" 00:59:50:00 "$(tget "/admin/versions/$RVER/comments" | jfield version.start_tc)"
    check "Version: video_id" "$RVID" "$(tget "/admin/versions/$RVER/comments" | jfield version.video_id)"
    check "Video zeigt Start" 00:59:50:00 "$(tget "/admin/videos/$RVID" | php -r '$d=json_decode(stream_get_contents(STDIN),true); echo $d["versions"][0]["start_tc"] ?? "";')"
    check "Upload melden mit Token" 200 "$(tcode "$TOKEN" -X POST "$BASE/admin/versions/$RVER/uploaded")"
    fake_status "$RGUID" '{"status":4,"framerate":23.976}'
    check "Bunny überschreibt fps nicht" 25 "$(tget "/admin/versions/$RVER/comments" | jfield version.fps)"
    tpost "/admin/videos/$RVID/versions" '{"filename":"Timeline 1.mov","fps":23.976,"start_tc":"01:00:00:23"}'
    check "Neue Version mit fps und Start" 201 "$RCODE"
    RVER2="$(echo "$RBODY" | jfield version_id)"
    check "Neue Version: Nummer" 2 "$(echo "$RBODY" | jfield number)"
    check "Neue Version: Start" 01:00:00:23 "$(tget "/admin/versions/$RVER2/comments" | jfield version.start_tc)"
    tpost "/admin/videos/$RVID/versions" '{"filename":"Timeline 1.mov"}'
    check "Neue Version ohne Werte" 201 "$RCODE"
    RVER3="$(echo "$RBODY" | jfield version_id)"
    check "Ohne Werte: Start 01:00:00:00" 01:00:00:00 "$(tget "/admin/versions/$RVER3/comments" | jfield version.start_tc)"
    check "Kommentare ohne Token" 401 "$(code "$BASE/admin/versions/$RVER/comments")"
    check "Kommentare unbekannte Version" 404 "$(tcode "$TOKEN" "$BASE/admin/versions/999999/comments")"
    check "Kommentare: leere Liste" "[]" "$(tget "/admin/versions/$RVER/comments" | jfield comments)"
    DONE='{"changes":[{"id":999999,"done":true}]}'
    tpost "/admin/versions/$RVER/comments/done" "$DONE"
    check "Erledigt-Status mit Token" 200 "$RCODE"
    check "Unbekannter Kommentar gemeldet" "[999999]" "$(echo "$RBODY" | jfield missing)"
    tpost "/admin/versions/$RVER/comments/done" '{"changes":[]}'
    check "Erledigt-Status ohne Änderungen" 422 "$RCODE"
    tpost /admin/versions/999999/comments/done "$DONE"
    check "Erledigt-Status unbekannte Version" 404 "$RCODE"
    check "Erledigt-Status ohne Token" 401 "$(code -X POST -H "$J" -d "$DONE" "$BASE/admin/versions/$RVER/comments/done")"
    check "Erledigt-Status mit Session ohne CSRF" 401 "$(code -b "$JAR" -X POST -H "$J" -d "$DONE" "$BASE/admin/versions/$RVER/comments/done")"
    post_code /admin/trash "$(ti video "$RVID")" > /dev/null
    post_code /admin/trash/purge "$(ti video "$RVID")" > /dev/null

    echo
    echo "Alte Projekt-Routen sind weg"
    check "alte Upload-Signatur"  404 "$(auth_code "$BASE/admin/projects/1/upload-signature")"
    check "alte EDL-Route"        404 "$(auth_code "$BASE/admin/projects/1/edl")"
    check "altes Löschen"         404 "$(auth_code -X POST "$BASE/admin/projects/1/delete")"

    echo
    echo "Videos anlegen"
    post /admin/videos '{"title":"","filename":"x.mp4"}'
    check "Video ohne Titel" 422 "$RCODE"
    post /admin/videos '{"title":"x","filename":"x.mp4","download":"alles"}'
    check "ungültige Download-Option" 422 "$RCODE"
    post /admin/videos '{"title":"x","filename":"x.mp4","project_id":999999}'
    check "Projekt unbekannt" 422 "$RCODE"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    post /admin/videos '{"title":"smoke-ausfall","filename":"x.mp4","project_id":null,"download":"off"}'
    check "Bunny-Ausfall beim Anlegen" 502 "$RCODE"
    check "kein Eintrag nach Ausfall" "" "$(libvideo smoke-ausfall title)"

    post /admin/videos '{"title":"smoke-1","filename":"Spot FINAL.MOV","project_id":null,"download":"mp4"}'
    check "Video anlegen" 201 "$RCODE"
    V1="$RBODY"
    VID1="$(echo "$V1" | jfield id)"
    VER1="$(echo "$V1" | jfield version_id)"
    GUID1="$(echo "$V1" | jfield upload.guid)"
    check "Video anlegen liefert TUS-Signatur" 64 "$(echo "$V1" | jfield upload.signature | tr -d '\n' | wc -c | tr -d ' ')"
    check "Einzel-Link" "$BASE/r/$(echo "$V1" | jfield slug)" "$(echo "$V1" | jfield url)"
    check "Bei Bunny mit Versionsnummer" "smoke-1 v1" "$(curl -s -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$GUID1" | jfield title)"
    check "Status nach Anlegen" uploading "$(libvideo smoke-1 version.video_status)"
    check "Download des Einzelnen Videos" mp4 "$(libvideo smoke-1 effective_download)"
    check "Upload-Signatur erneut holen" 200 "$(auth_code "$BASE/admin/versions/$VER1/upload-signature")"
    check "Upload melden" 200 "$(auth_code -X POST "$BASE/admin/versions/$VER1/uploaded")"
    check "Status nach Upload" encoding "$(libvideo smoke-1 version.video_status)"
    fake_status "$GUID1" '{"status":4,"framerate":25}'
    check "Status nach Encoding" ready "$(libvideo smoke-1 version.video_status)"
    check "fps von Bunny" 25 "$(libvideo smoke-1 version.fps)"
    check "Vorschau-URL" 1 "$(libvideo smoke-1 thumb | grep -c 'thumbnail.jpg')"
    check "Upload-Signatur nach Upload" 409 "$(auth_code "$BASE/admin/versions/$VER1/upload-signature")"
    check "Upload-Signatur unbekannt" 404 "$(auth_code "$BASE/admin/versions/999999/upload-signature")"

    echo
    echo "Projekte"
    post /admin/projects '{"title":"","download":"off"}'
    check "Projekt ohne Titel" 422 "$RCODE"
    post /admin/projects '{"title":"x","download":"alles"}'
    check "Projekt mit ungültigem Download" 422 "$RCODE"
    post /admin/projects '{"title":"smoke-proj","download":"both"}'
    check "Projekt anlegen" 201 "$RCODE"
    PID="$(echo "$RBODY" | jfield id)"
    PSLUG="$(echo "$RBODY" | jfield slug)"
    check "Projekt-Link" "$BASE/p/$PSLUG" "$(echo "$RBODY" | jfield url)"
    check "Projekt in der Bibliothek" "$PID" "$(libproject smoke-proj id)"
    check "Projekt ohne Videos" 0 "$(pfield "$PID" project.video_count)"
    check "Projekt ohne Videos: updated_at" 1 "$(pfield "$PID" project.updated_at | grep -c '^20..-..-..T')"

    post /admin/videos "{\"title\":\"smoke-pv\",\"filename\":\"a.mp4\",\"project_id\":$PID,\"download\":\"off\",\"password\":\"ignoriert\"}"
    check "Video im Projekt anlegen" 201 "$RCODE"
    VID2="$(echo "$RBODY" | jfield id)"
    VSLUG2="$(echo "$RBODY" | jfield slug)"
    VER2="$(echo "$RBODY" | jfield version_id)"
    GUID2="$(echo "$RBODY" | jfield upload.guid)"
    check "Video im Projekt: Link" "$BASE/p/$PSLUG/$(echo "$RBODY" | jfield slug)" "$(echo "$RBODY" | jfield url)"
    check "Video im Projekt erbt Download" both "$(pfield "$PID" videos.0.effective_download)"
    check "Video im Projekt ohne Passwort" false "$(pfield "$PID" videos.0.has_password)"
    check "Projekt zählt Videos" 1 "$(pfield "$PID" project.video_count)"
    check "Video im Projekt nicht in der Bibliothek" "" "$(libvideo smoke-pv id)"
    auth_code -X POST "$BASE/admin/versions/$VER2/uploaded" > /dev/null
    fake_status "$GUID2" '{"status":4,"framerate":0}'
    check "Projekt: Vorschau der aktuellen Version" 1 "$(pfield "$PID" project.thumbs | grep -c 'thumbnail.jpg')"
    check "Projekt in der Bibliothek: Vorschau" 1 "$(libproject smoke-proj thumbs | grep -c 'thumbnail.jpg')"

    post "/admin/videos/$VID2" '{"title":"smoke-pv","no_download":true}'
    check "Kein Download pro Video" 200 "$RCODE"
    check "Kein Download pro Video: wirkt" off "$(pfield "$PID" videos.0.effective_download)"
    check "Projekt-Download bleibt" both "$(pfield "$PID" project.download)"
    post "/admin/videos/$VID2" '{"title":"smoke-pv","no_download":false}'
    check "Download wieder an" both "$(pfield "$PID" videos.0.effective_download)"
    # Phase 4: eigener Download pro Video im Projekt.
    post "/admin/videos/$VID2" '{"title":"smoke-pv","download_override":"original"}'
    check "Eigener Download pro Video" 200 "$RCODE"
    check "Eigener Download: wirkt" original "$(pfield "$PID" videos.0.effective_download)"
    check "Eigener Download: Feld" original "$(pfield "$PID" videos.0.download_override)"
    check "Eigener Download: Projektwert mitgeliefert" both "$(pfield "$PID" videos.0.project_download)"
    check "Eigener Download: Kundenseite nur Original" 1 "$(curl -s "$BASE/r/$VSLUG2" | grep -c 'Original herunterladen')"
    check "Eigener Download: Kundenseite ohne Menü" 0 "$(curl -s "$BASE/r/$VSLUG2" | grep -c 'id="dl-toggle"')"
    check "Eigener Download ungültig" 422 "$(post_code "/admin/videos/$VID2" '{"title":"smoke-pv","download_override":"alles"}')"
    post "/admin/videos/$VID2" '{"title":"smoke-pv","download_override":"inherit"}'
    LINKS="$(auth_body "$BASE/admin/links")"
    check "Links: Projekt" 1 "$(echo "$LINKS" | php -r '$d = json_decode(stream_get_contents(STDIN), true); echo count(array_filter($d["projects"], fn($p) => $p["title"] === "smoke-proj"));')"
    check "Links: Video im Projekt mit Projekttitel" smoke-proj "$(echo "$LINKS" | php -r '$d = json_decode(stream_get_contents(STDIN), true); foreach ($d["videos"] as $v) if ($v["title"] === "smoke-pv") echo $v["project_title"];')"
    check "Links: Einzelnes Video" 1 "$(echo "$LINKS" | php -r '$d = json_decode(stream_get_contents(STDIN), true); foreach ($d["videos"] as $v) if ($v["title"] === "smoke-1") echo $v["project_title"] === null ? 1 : 0;')"
    check "Wieder wie Projekt" both "$(pfield "$PID" videos.0.effective_download)"
    post "/admin/videos/$VID2" '{"title":""}'
    check "Videotitel leer" 422 "$RCODE"

    echo
    echo "Versionen"
    check "EDL ohne fps" 409 "$(auth_code "$BASE/admin/versions/$VER2/edl")"
    check "Kundenseite: Poster aus dem Bunny-Thumbnail" 1 "$(curl -s -b "$JAR" "$BASE/r/$VSLUG2" | grep -c '<video id="player"[^>]*poster="https://[^"]*/thumbnail.jpg')"
    check "Kundenseite als Admin: kein EDL-Knopf ohne fps" 0 "$(curl -s -b "$JAR" "$BASE/r/$VSLUG2" | grep -c 'id="edl"')"
    check "EDL unbekannte Version" 404 "$(auth_code "$BASE/admin/versions/999999/edl")"
    check "fps ungültig" 422 "$(post_code "/admin/versions/$VER2" '{"fps":0}')"
    check "fps von Hand" 200 "$(post_code "/admin/versions/$VER2" '{"fps":"29.97"}')"
    check "fps gespeichert" 29.97 "$(vfield "$VID2" versions.0.fps)"
    check "Kundenseite als Admin: EDL-Knopf mit fps" 1 "$(curl -s -b "$JAR" "$BASE/r/$VSLUG2" | grep -c 'id="edl"')"
    check "fps danach fest" 422 "$(post_code "/admin/versions/$VER2" '{"fps":25}')"
    check "fps von Bunny nicht änderbar" 422 "$(post_code "/admin/versions/$VER1" '{"fps":30}')"
    check "EDL mit fps" 200 "$(auth_code "$BASE/admin/versions/$VER2/edl")"
    check "EDL als Datei" 1 "$(curl -s -D - -o /dev/null -b "$JAR" "$BASE/admin/versions/$VER2/edl" | tr -d '\r' | grep -c '^Content-Disposition: attachment; filename="smoke-pv v1.edl"$')"
    check "EDL Kopf" 1 "$(auth_body "$BASE/admin/versions/$VER2/edl" | grep -c '^FCM: NON-DROP FRAME$')"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    check "Bunny-Ausfall bei neuer Version" 502 "$(post_code "/admin/videos/$VID2/versions" '{"filename":"b.mp4"}')"
    check "Karte zeigt weiter v1" 1 "$(pfield "$PID" videos.0.version.number)"
    post "/admin/videos/$VID2/versions" '{"filename":"b.mov"}'
    check "Neue Version" 201 "$RCODE"
    check "Neue Version ist v2" 2 "$(echo "$RBODY" | jfield number)"
    VER2B="$(echo "$RBODY" | jfield version_id)"
    check "Neue Version liefert TUS-Signatur" 64 "$(echo "$RBODY" | jfield upload.signature | tr -d '\n' | wc -c | tr -d ' ')"
    check "Bei Bunny mit Versionsnummer" "smoke-pv v2" "$(curl -s -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$(echo "$RBODY" | jfield upload.guid)" | jfield title)"
    check "Karte zeigt v2" 2 "$(pfield "$PID" videos.0.version.number)"
    check "Karte zeigt Status der neuen Version" uploading "$(pfield "$PID" videos.0.version.video_status)"
    check "Versionsliste neueste zuerst" "2,1" "$(auth_body "$BASE/admin/videos/$VID2" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
      echo implode(",", array_map(fn($v) => $v["number"], $d["versions"]));')"
    check "Neue Version für unbekanntes Video" 404 "$(post_code "/admin/videos/999999/versions" '{"filename":"b.mp4"}')"

    # Nummern werden nie doppelt vergeben, auch wenn eine Version im Papierkorb liegt.
    post /admin/trash "$(ti version "$VER2B")"
    check "Version in den Papierkorb" 200 "$RCODE"
    post "/admin/videos/$VID2/versions" '{"filename":"c.mp4"}'
    check "Nummer nach Papierkorb ist v3" 3 "$(echo "$RBODY" | jfield number)"
    check "Karte zeigt v3" 3 "$(pfield "$PID" videos.0.version.number)"

    echo
    echo "Projekt bearbeiten"
    check "Titel leer" 422 "$(post_code "/admin/projects/$PID" '{"title":"","download":"both","password_action":"keep"}')"
    check "Download ungültig" 422 "$(post_code "/admin/projects/$PID" '{"title":"x","download":"alles","password_action":"keep"}')"
    check "Passwort-Aktion unbekannt" 422 "$(post_code "/admin/projects/$PID" '{"title":"x","download":"both","password_action":"egal"}')"
    check "neues Passwort leer" 422 "$(post_code "/admin/projects/$PID" '{"title":"x","download":"both","password_action":"set","password":""}')"
    check "nach Fehlern unverändert" smoke-proj "$(pfield "$PID" project.title)"
    check "Projekt ändern" 200 "$(post_code "/admin/projects/$PID" '{"title":"smoke-proj-2","download":"mp4","password_action":"keep"}')"
    check "Titel gespeichert" smoke-proj-2 "$(pfield "$PID" project.title)"
    check "Download gespeichert" mp4 "$(pfield "$PID" project.download)"
    check "Download wirkt im Video" mp4 "$(pfield "$PID" videos.0.effective_download)"
    check "Passwort setzen" 200 "$(post_code "/admin/projects/$PID" '{"title":"smoke-proj-2","download":"mp4","password_action":"set","password":"geheim-123"}')"
    check "Projekt hat Passwort" true "$(pfield "$PID" project.has_password)"
    check "Video im Projekt hat das Passwort des Projekts" true "$(pfield "$PID" videos.0.has_password)"
    check "Passwort entfernen" 200 "$(post_code "/admin/projects/$PID" '{"title":"smoke-proj-2","download":"mp4","password_action":"remove"}')"
    check "Projekt ohne Passwort" false "$(pfield "$PID" project.has_password)"
    check "Projekt unbekannt" 404 "$(post_code "/admin/projects/999999" '{"title":"x","download":"off","password_action":"keep"}')"

    echo
    echo "Einzelnes Video bearbeiten"
    check "Passwort-Aktion fehlt" 422 "$(post_code "/admin/videos/$VID1" '{"title":"smoke-1","download":"mp4"}')"
    check "Download ungültig" 422 "$(post_code "/admin/videos/$VID1" '{"title":"smoke-1","download":"alles","password_action":"keep"}')"
    check "Video ändern" 200 "$(post_code "/admin/videos/$VID1" '{"title":"smoke-1","download":"original","password_action":"set","password":"video-pw"}')"
    check "Video hat Passwort" true "$(libvideo smoke-1 has_password)"
    check "Download gespeichert" original "$(libvideo smoke-1 effective_download)"
    check "Passwort entfernen" 200 "$(post_code "/admin/videos/$VID1" '{"title":"smoke-1","download":"original","password_action":"remove"}')"
    check "Video ohne Passwort" false "$(libvideo smoke-1 has_password)"
    check "Video unbekannt" 404 "$(auth_code "$BASE/admin/videos/999999")"

    echo
    echo "Verschieben"
    post /admin/videos '{"title":"smoke-pw","filename":"a.mp4","project_id":null,"download":"mp4","password":"geheim-123"}'
    VID3="$(echo "$RBODY" | jfield id)"
    check "Einzelnes Video mit Passwort" true "$(libvideo smoke-pw has_password)"
    check "Verschieben ohne Auswahl" 422 "$(post_code /admin/videos/move '{"ids":[],"project_id":'"$PID"'}')"
    check "Verschieben in unbekanntes Projekt" 422 "$(post_code /admin/videos/move '{"ids":['"$VID3"'],"project_id":999999}')"
    post /admin/videos/move "{\"ids\":[$VID3,999999],\"project_id\":$PID}"
    check "Verschieben ins Projekt" 200 "$RCODE"
    check "Verschieben zählt nur Vorhandene" 1 "$(echo "$RBODY" | jfield moved)"
    check "Verschieben übernimmt Projekt-Einstellungen" false "$(vfield "$VID3" video.has_password)"
    check "Video gehört zum Projekt" "$PID" "$(vfield "$VID3" video.project_id)"
    check "Video gilt Projekt-Download" mp4 "$(vfield "$VID3" video.effective_download)"
    check "Video nicht mehr in der Bibliothek" "" "$(libvideo smoke-pw id)"
    check "Projekt zählt zwei Videos" 2 "$(pfield "$PID" project.video_count)"
    post /admin/projects/$PID '{"title":"smoke-proj-2","download":"both","password_action":"keep"}'
    post_code /admin/videos/move '{"ids":['"$VID3"'],"project_id":null}' > /dev/null
    check "Herausverschieben behält Download" both "$(vfield "$VID3" video.download)"
    check "Herausverschieben: kein Projekt" "" "$(vfield "$VID3" video.project_id)"
    check "Herausverschieben: kein Passwort" false "$(vfield "$VID3" video.has_password)"
    check "Herausverschieben: wieder in der Bibliothek" both "$(libvideo smoke-pw effective_download)"
    check "Herausverschieben: Schalter zurückgesetzt" false "$(vfield "$VID3" video.no_download)"
    post /admin/videos/"$VID3" '{"title":"smoke-pw","download":"both","password_action":"set","password":"geheim-456"}'
    post_code /admin/videos/move '{"ids":['"$VID3"'],"project_id":null}' > /dev/null
    check "Verschieben nach Einzeln lässt Eigenes Passwort stehen" true "$(vfield "$VID3" video.has_password)"

    echo
    echo "Bibliothek"
    check "Bibliothek: Projekt" smoke-proj-2 "$(libproject smoke-proj-2 title)"
    check "Bibliothek: Einzelnes Video" smoke-1 "$(libvideo smoke-1 title)"
    check "Bibliothek: share_base" "$BASE" "$(auth_body "$BASE/admin/library" | jfield share_base)"
    check "Bibliothek: Kommentarzahl" 0 "$(libvideo smoke-1 comment_count)"
    check "Bibliothek: Aufrufe" 0 "$(libvideo smoke-1 view_count)"
    check "Projekt: Aufrufe summiert" 0 "$(pfield "$PID" videos.0.view_count)"

    echo
    echo "Projekt im Papierkorb"
    post /admin/projects '{"title":"smoke-trash","download":"off"}'
    TPID="$(echo "$RBODY" | jfield id)"
    check "Projekt in den Papierkorb" 200 "$(post_code /admin/trash "$(ti project "$TPID")")"
    check "Video in fremdes Projekt im Papierkorb" 422 \
      "$(post_code /admin/videos '{"title":"x","filename":"a.mp4","project_id":'"$TPID"'}')"
    check "Verschieben in Projekt im Papierkorb" 422 "$(post_code /admin/videos/move '{"ids":['"$VID1"'],"project_id":'"$TPID"'}')"
    check "Projekt im Papierkorb: 404" 404 "$(auth_code "$BASE/admin/projects/$TPID")"
    check "Projekt im Papierkorb fehlt in der Bibliothek" "" "$(libproject smoke-trash id)"

    echo
    echo "Papierkorb"
    # trashitem <typ> <titel> <feld>: Feld eines Eintrags aus GET /admin/trash
    trashitem() {
      auth_body "$BASE/admin/trash" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["items"] ?? [] as $i) { if ($i["type"] === $argv[1] && $i["title"] === $argv[2]) { echo $i[$argv[3]] ?? ""; } }' "$1" "$2" "$3"
    }
    check "Liste: Projekt" "$TPID" "$(trashitem project smoke-trash id)"
    check "Liste: Löschtag gesetzt" 1 "$(trashitem project smoke-trash purge_at | grep -c '^20[0-9-]*T[0-9:]*Z$')"
    check "Liste: trash_days" 14 "$(auth_body "$BASE/admin/trash" | jfield trash_days)"
    check "Auswahl leer" 422 "$(post_code /admin/trash '{"items":[]}')"
    check "Auswahl ohne Liste" 422 "$(post_code /admin/trash '{}')"
    check "Auswahl mit unbekanntem Typ" 422 "$(post_code /admin/trash '{"items":[{"type":"comment","id":1}]}')"
    check "Auswahl mit Text als ID" 422 "$(post_code /admin/trash '{"items":[{"type":"video","id":"1"}]}')"
    VER3="$(vfield "$VID3" video.version.id)"
    check "Letzte Version nicht einzeln löschbar" 422 "$(post_code /admin/trash "$(ti version "$VER3")")"
    check "Video mit letzter Version bleibt sichtbar" smoke-pw "$(libvideo smoke-pw title)"

    SLUG3="$(vfield "$VID3" video.slug)"
    check "Video in den Papierkorb" 200 "$(post_code /admin/trash "$(ti video "$VID3")")"
    check "Video im Papierkorb: 404 im Admin" 404 "$(auth_code "$BASE/admin/videos/$VID3")"
    check "Video im Papierkorb fehlt in der Bibliothek" "" "$(libvideo smoke-pw id)"
    check "Liste: Video" "$VID3" "$(trashitem video smoke-pw id)"
    check "Verschieben eines Videos im Papierkorb zählt nicht" 0 "$(post /admin/videos/move '{"ids":['"$VID3"'],"project_id":null}'; echo "$RBODY" | jfield moved)"
    check "Wiederherstellen" 200 "$(post_code /admin/trash/restore "$(ti video "$VID3")")"
    check "Wiederhergestellt: wieder in der Bibliothek" smoke-pw "$(libvideo smoke-pw title)"
    check "Wiederhergestellt: nicht mehr in der Liste" "" "$(trashitem video smoke-pw id)"

    echo
    echo "Endgültig löschen"
    # Der Fake zählt DELETE-Anfragen seit dem letzten Reset, wir vergleichen mit dem Stand davor.
    DEL0="$(curl -s "$FAKE_BUNNY/_fake/deleted" | jfield deleted)"
    post_code /admin/trash "$(ti video "$VID3")" > /dev/null
    check "Löschen ohne Auswahl" 422 "$(post_code /admin/trash/purge '{}')"
    check "Nicht im Papierkorb: nichts gelöscht" 0 "$(post /admin/trash/purge "$(ti video "$VID1")"; echo "$RBODY" | jfield purged)"
    check "Einzel-Video noch da" smoke-1 "$(libvideo smoke-1 title)"
    # Bunny fällt aus: Version, Video und Eintrag bleiben stehen
    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    post /admin/trash/purge "$(ti video "$VID3")"
    check "Bunny-Ausfall: nichts gelöscht" 0 "$(echo "$RBODY" | jfield purged)"
    check "Bunny-Ausfall: Eintrag bleibt" "$VID3" "$(trashitem video smoke-pw id)"
    check "Bunny-Ausfall: kein Bunny-Löschen" 0 "$(($(curl -s "$FAKE_BUNNY/_fake/deleted" | jfield deleted) - DEL0))"
    post /admin/trash/purge "$(ti video "$VID3")"
    check "Löschen" 1 "$(echo "$RBODY" | jfield purged)"
    check "Löschen ruft Bunny DELETE" 1 "$(($(curl -s "$FAKE_BUNNY/_fake/deleted" | jfield deleted) - DEL0))"
    check "Gelöscht: nicht mehr in der Liste" "" "$(trashitem video smoke-pw id)"
    # Papierkorb leeren: das Projekt und die Version aus dem Nummern-Test
    post /admin/trash/purge '{"all":true}'
    check "Papierkorb leeren" 200 "$RCODE"
    check "Papierkorb leeren: zwei Einträge" 2 "$(echo "$RBODY" | jfield purged)"
    check "Papierkorb leer" "[]" "$(auth_body "$BASE/admin/trash" | jfield items)"
    check "Papierkorb leeren löscht die Version bei Bunny" 2 "$(($(curl -s "$FAKE_BUNNY/_fake/deleted" | jfield deleted) - DEL0))"
    check "Projekt gelöscht" 404 "$(auth_code "$BASE/admin/projects/$TPID")"

    # --- Kundenseite ---
    UA='Mozilla/5.0 (Macintosh) Smoke'
    redirect() { curl -s -o /dev/null -w '%{redirect_url}' "$@"; }
    body() { curl -s "$@"; }
    # vcount <video-id> <nummer>: Aufrufe einer Version aus dem Admin
    vcount() {
      auth_body "$BASE/admin/videos/$1" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["versions"] ?? [] as $v) { if ((string)$v["number"] === $argv[1]) { echo $v["view_count"]; } }' "$2"
    }
    # Ein Video mit zwei fertigen Versionen und einer in Arbeit: v1 ready, v2 ready, v3 uploading.
    ready_version() { auth_code -X POST "$BASE/admin/versions/$1/uploaded" > /dev/null; fake_status "$2" '{"status":4,"framerate":25}'; }

    echo
    echo "Projekt-Video mit Versionen"
    post /admin/projects '{"title":"smoke-kunde","download":"both"}'
    KPID="$(echo "$RBODY" | jfield id)"
    KPSLUG="$(echo "$RBODY" | jfield slug)"
    post /admin/videos "{\"title\":\"smoke-kv\",\"filename\":\"a.mp4\",\"project_id\":$KPID}"
    KVID="$(echo "$RBODY" | jfield id)"
    KVSLUG="$(echo "$RBODY" | jfield slug)"
    KVER1="$(echo "$RBODY" | jfield version_id)"
    KGUID1="$(echo "$RBODY" | jfield upload.guid)"
    check "Video in Verarbeitung: Link zeigt Verarbeitung" 1 "$(body "$BASE/r/$KVSLUG" | grep -c 'wird verarbeitet')"
    check "Verarbeitung: Projektseite zeigt in Arbeit" 1 "$(body "$BASE/p/$KPSLUG" | grep -c 'in Arbeit')"
    check "Verarbeitung: Kachel ohne Link" 0 "$(body "$BASE/p/$KPSLUG" | grep -c "/p/$KPSLUG/$KVSLUG")"
    ready_version "$KVER1" "$KGUID1"
    post "/admin/videos/$KVID/versions" '{"filename":"b.mov"}'
    KVER2="$(echo "$RBODY" | jfield version_id)"
    KGUID2="$(echo "$RBODY" | jfield upload.guid)"
    ready_version "$KVER2" "$KGUID2"
    fake_status "$KGUID2" '{"hasMP4Fallback":true,"availableResolutions":"360p,720p,1080p"}'

    check "Video-Link nach Verarbeitung" 200 "$(code "$BASE/r/$KVSLUG")"
    check "Projektseite" 200 "$(code "$BASE/p/$KPSLUG")"
    check "Projekt-Video-Route" 200 "$(code "$BASE/p/$KPSLUG/$KVSLUG")"
    SINGLESLUG="$(vfield "$VID1" video.slug)"
    check "Video fremdes Projekt" 404 "$(code "$BASE/p/$KPSLUG/$SINGLESLUG")"
    check "Projekt unbekannt" 404 "$(code "$BASE/p/zzzzzzzzzzzzzzzz")"
    check "Projekt-Slug als Video" 404 "$(code "$BASE/r/$KPSLUG")"
    check "Video-Slug als Projekt" 404 "$(code "$BASE/p/$KVSLUG")"
    check "Einzel-Link verrät kein Projekt: Seite" 0 "$(body "$BASE/r/$KVSLUG" | grep -c "$KPSLUG")"
    check "Einzel-Link verrät kein Projekt: API" 0 "$(body "$BASE/api/review/$KVSLUG" | grep -c "$KPSLUG")"
    check "Einzel-Link verrät kein Projekt: Titel" 0 "$(body "$BASE/r/$KVSLUG" | grep -c 'smoke-kunde')"
    check "Einzel-Link verrät kein Projekt: API-Titel" 0 "$(body "$BASE/api/review/$KVSLUG" | grep -c 'smoke-kunde')"
    check "Einzel-Link ohne Rückweg" 0 "$(body "$BASE/r/$KVSLUG" | grep -c 'review__back')"
    check "Rückweg über die Projekt-Route" 1 "$(body "$BASE/p/$KPSLUG/$KVSLUG" | grep -c "review__back\" href=\"/p/$KPSLUG\">← smoke-kunde")"
    check "Rückweg im BOOT" 1 "$(body "$BASE/p/$KPSLUG/$KVSLUG" | grep -c "\"backUrl\":\"\\\\/p\\\\/$KPSLUG\"")"
    check "Einzel-Link: backUrl null" 1 "$(body "$BASE/r/$KVSLUG" | grep -c '"backUrl":null')"

    echo
    echo "Projektseite"
    PAGE="$(body "$BASE/p/$KPSLUG")"
    check "Titel" 1 "$(echo "$PAGE" | grep -c '<h1 class="page-title">smoke-kunde</h1>')"
    check "Anzahl und Datum" 1 "$(echo "$PAGE" | grep -c '1 Video · zuletzt aktualisiert [0-9][0-9]\.[0-9][0-9]\.20[0-9][0-9]')"
    check "Kachel verlinkt auf Projekt-Video" 1 "$(echo "$PAGE" | grep -c "href=\"/p/$KPSLUG/$KVSLUG\"")"
    check "Kachel mit Vorschaubild" 1 "$(echo "$PAGE" | grep -c 'thumbnail.jpg')"
    check "Kachel mit Version ab v2" 1 "$(echo "$PAGE" | grep -c 'tile__ver">v2<')"
    check "Kachel mit Kommentarzahl" 1 "$(echo "$PAGE" | grep -c '0 Kommentare')"
    check "Projektseite: nur ein Skript" 1 "$(echo "$PAGE" | grep -o '<script' | wc -l | tr -d ' ')"
    check "Projektseite: Skript ist project.js" 1 "$(echo "$PAGE" | grep -c '<script src="[^"]*/project\.js[?"]')"
    check "Projektseite zählt nicht" 0 "$(vcount "$KVID" 2)"
    curl -s -o /dev/null -A "$UA" "$BASE/p/$KPSLUG"
    check "Projektseite zählt nicht, auch mit Browser" 0 "$(vcount "$KVID" 2)"

    echo
    echo "Versionen auf der Kundenseite"
    check "Aktuelle Version" 2 "$(body "$BASE/api/review/$KVSLUG" | jfield video.version.number)"
    check "Aktuelle Version: is_current" true "$(body "$BASE/api/review/$KVSLUG" | jfield video.version.is_current)"
    check "Versionsliste" "[2,1]" "$(body "$BASE/api/review/$KVSLUG" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
      echo json_encode(array_map(fn($v) => $v["number"], $d["video"]["versions"]));')"
    check "Alte Version erreichbar" 200 "$(code "$BASE/api/review/$KVSLUG?v=1")"
    check "Alte Version: is_current" false "$(body "$BASE/api/review/$KVSLUG?v=1" | jfield video.version.is_current)"
    check "Unbekannte Version" 404 "$(code "$BASE/api/review/$KVSLUG?v=9")"
    check "Version keine Zahl" 404 "$(code "$BASE/api/review/$KVSLUG?v=abc")"
    check "Version null" 404 "$(code "$BASE/api/review/$KVSLUG?v=0")"
    check "Version leer" 404 "$(code "$BASE/api/review/$KVSLUG?v=")"
    check "Seite alte Version" 200 "$(code "$BASE/r/$KVSLUG?v=1")"
    check "Seite unbekannte Version" 404 "$(code "$BASE/r/$KVSLUG?v=9")"
    check "Seite Version keine Zahl" 404 "$(code "$BASE/p/$KPSLUG/$KVSLUG?v=x")"
    check "Versionsmenü" 2 "$(body "$BASE/r/$KVSLUG" | grep -c '<option')"
    check "Versionsmenü: nur die Nummer" 0 "$(body "$BASE/r/$KVSLUG" | grep -c '(aktuell)')"
    check "Versionsmenü: alte Version gewählt" 1 "$(body "$BASE/r/$KVSLUG?v=1" | grep -c 'value="?v=1" selected')"
    check "BOOT mit Version" 1 "$(body "$BASE/r/$KVSLUG?v=1" | grep -c '"version":1')"
    check "Alte Version: Video-URL" 1 "$(body "$BASE/api/review/$KVSLUG/video-url?v=1" | jfield url | grep -c "/$KGUID1/playlist.m3u8")"
    check "Neue Version: Video-URL" 1 "$(body "$BASE/api/review/$KVSLUG/video-url" | jfield url | grep -c "/$KGUID2/playlist.m3u8")"

    # Kommentare hängen an der gewählten Version
    CJ='Content-Type: application/json'
    check "Kommentar auf alter Version" 201 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"alt","t":5.48,"email":"anna@example.com"}' "$BASE/api/review/$KVSLUG/comments?v=1")"
    check "Kommentar auf aktueller Version" 201 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"neu","email":"anna@example.com"}' "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar ohne E-Mail" 422 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"x"}' "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar mit leerer E-Mail" 422 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"x","email":"   "}' "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar mit ungültiger E-Mail" 422 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"x","email":"kunde@kein"}' "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar mit E-Mail ohne At-Zeichen" 422 "$(code -X POST -H "$CJ" -d '{"author":"Anna","body":"x","email":"kunde.example.com"}' "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar mit zu langer E-Mail" 422 "$(code -X POST -H "$CJ" -d "{\"author\":\"Anna\",\"body\":\"x\",\"email\":\"$(printf 'a%.0s' $(seq 1 250))@example.com\"}" "$BASE/api/review/$KVSLUG/comments")"
    check "Kommentar auf unbekannter Version" 404 "$(code -X POST -H "$CJ" -d '{"author":"a","body":"b","email":"a@example.com"}' "$BASE/api/review/$KVSLUG/comments?v=9")"
    check "Kommentare alte Version" 1 "$(body "$BASE/api/review/$KVSLUG?v=1" | php -r '$d = json_decode(stream_get_contents(STDIN), true); echo count($d["comments"]);')"
    check "Kommentare alte Version: Text" alt "$(body "$BASE/api/review/$KVSLUG?v=1" | jfield comments.0.body)"
    check "Kommentare aktuelle Version" neu "$(body "$BASE/api/review/$KVSLUG" | jfield comments.0.body)"
    OLDC="$(body "$BASE/api/review/$KVSLUG?v=1" | jfield comments.0.id)"
    # Abhaken darf seit Phase 4 nur der Betreiber, mit Session und CSRF.
    check "Erledigt ohne Login" 401 "$(code -X POST -H "$CJ" -d '{"done":true}' "$BASE/api/review/$KVSLUG/comments/$OLDC/done?v=1")"
    check "Erledigt ohne CSRF" 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -X POST -H "$CJ" -d '{"done":true}' "$BASE/api/review/$KVSLUG/comments/$OLDC/done?v=1")"
    check "Erledigt auf falscher Version" 404 "$(auth_code -X POST -H "$CJ" -d '{"done":true}' "$BASE/api/review/$KVSLUG/comments/$OLDC/done")"
    check "Erledigt auf der richtigen Version" 200 "$(auth_code -X POST -H "$CJ" -d '{"done":true}' "$BASE/api/review/$KVSLUG/comments/$OLDC/done?v=1")"
    check "Erledigt bleibt für den Kunden lesbar" true "$(body "$BASE/api/review/$KVSLUG?v=1" | jfield comments.0.done)"
    check "Kachel zählt nur die aktuelle Version" 1 "$(body "$BASE/p/$KPSLUG" | grep -c '1 Kommentar<')"
    EDL="$(auth_body "$BASE/admin/versions/$KVER1/edl")"
    check "EDL der alten Version: Marker" 1 "$(echo "$EDL" | grep -c '|M:Anna: alt |')"
    check "EDL der alten Version: Mikrozeit" 1 "$(echo "$EDL" | grep -c '^001  001      V     C        01:00:05:12 01:00:05:13 01:00:05:12 01:00:05:13$')"
    check "EDL der neuen Version: ohne alten Marker" 0 "$(auth_body "$BASE/admin/versions/$KVER2/edl" | grep -c 'M:Anna: alt')"

    echo
    echo "Aufrufe"
    check "curl zählt nicht" 0 "$(vcount "$KVID" 2)"
    curl -s -o /dev/null -A "$UA" "$BASE/r/$KVSLUG"
    check "Kundenaufruf zählt auf die aktuelle Version" 1 "$(vcount "$KVID" 2)"
    check "Alte Version bleibt bei 0" 0 "$(vcount "$KVID" 1)"
    curl -s -o /dev/null -A "$UA" "$BASE/r/$KVSLUG?v=1"
    check "Aufruf alter Version zählt dort" 1 "$(vcount "$KVID" 1)"
    curl -s -o /dev/null -A "$UA" "$BASE/p/$KPSLUG/$KVSLUG"
    check "Projekt-Video-Route zählt" 2 "$(vcount "$KVID" 2)"
    curl -s -o /dev/null -b "$JAR" -A "$UA" "$BASE/r/$KVSLUG"
    check "Admin-Aufruf zählt nicht" 2 "$(vcount "$KVID" 2)"
    curl -s -o /dev/null -A 'WhatsApp/2.23.20.0 A' "$BASE/r/$KVSLUG"
    check "Link-Vorschau zählt nicht" 2 "$(vcount "$KVID" 2)"
    curl -s -o /dev/null -I -A "$UA" "$BASE/r/$KVSLUG"
    check "HEAD zählt nicht" 2 "$(vcount "$KVID" 2)"
    check "zuletzt geöffnet gesetzt" 1 "$(auth_body "$BASE/admin/videos/$KVID" | jfield video.last_viewed_at | grep -c '^20..-..-..T')"

    echo
    echo "Download"
    check "Download beides ohne Auswahl" 400 "$(code "$BASE/api/review/$KVSLUG/download")"
    check "Download beides ungültig" 400 "$(code "$BASE/api/review/$KVSLUG/download?file=alles")"
    check "Download Original: aktuelle Version" 1 "$(redirect "$BASE/api/review/$KVSLUG/download?file=original" | grep -c "/$KGUID2/original?token=HS256-")"
    check "Download Original: Endung der Datei" 1 "$(redirect "$BASE/api/review/$KVSLUG/download?file=original" | grep -c '&dl=smoke-kv.mov&expires=')"
    check "Download ignoriert alte Version" 1 "$(redirect "$BASE/api/review/$KVSLUG/download?file=original&v=1" | grep -c "/$KGUID2/original?token=HS256-")"
    check "Download MP4 höchstens 1080p" 1 "$(redirect "$BASE/api/review/$KVSLUG/download?file=mp4" | grep -c "/$KGUID2/play_1080p.mp4?token=HS256-")"
    check "Download MP4 mit Dateiname" 1 "$(redirect "$BASE/api/review/$KVSLUG/download?file=mp4" | grep -c '&dl=smoke-kv.mp4&expires=')"
    fake_status "$KGUID2" '{"hasMP4Fallback":false}'
    check "MP4 noch nicht erzeugt" 409 "$(code "$BASE/api/review/$KVSLUG/download?file=mp4")"
    fake_status "$KGUID2" '{"hasMP4Fallback":true}'
    check "Seite zeigt beide Links" 2 "$(body "$BASE/r/$KVSLUG" | grep -c "/api/review/$KVSLUG/download?file=")"
    check "Alte Version ohne Download" 0 "$(body "$BASE/r/$KVSLUG?v=1" | grep -c "/download")"
    check "Download aus pro Video" 200 "$(post_code "/admin/videos/$KVID" '{"title":"smoke-kv","no_download":true}')"
    check "Download aus: 404" 404 "$(code "$BASE/api/review/$KVSLUG/download?file=mp4")"
    check "Download aus: kein Link" 0 "$(body "$BASE/r/$KVSLUG" | grep -c "/download")"
    post "/admin/videos/$KVID" '{"title":"smoke-kv","no_download":false}'
    check "CSS mit Version" 1 "$(body "$BASE/r/$KVSLUG" | grep -c 'href="/assets/style.css?v=[0-9]*"')"
    check "Script mit Version" 1 "$(body "$BASE/r/$KVSLUG" | grep -c 'src="/assets/app.js?v=[0-9]*"')"

    echo
    echo "Einzelnes Video: Download und Verarbeitung"
    SLUG1="$(vfield "$VID1" video.slug)"
    fake_status "$GUID1" '{"status":4,"hasMP4Fallback":true,"availableResolutions":"360p,720p,1080p,2160p"}'
    check "Einzelnes Video lädt" 200 "$(code "$BASE/r/$SLUG1")"
    check "Einzelnes Video: Download wie am Video (original)" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c "/$GUID1/original?token=HS256-")"
    check "Original ignoriert Auswahl" 1 "$(redirect "$BASE/api/review/$SLUG1/download?file=mp4" | grep -c "/$GUID1/original?token=HS256-")"
    check "Einzelnes Video ohne Menü bei einer Version" 0 "$(body "$BASE/r/$SLUG1" | grep -c '<option')"
    check "Seite zeigt Download-Link" 1 "$(body "$BASE/r/$SLUG1" | grep -c "/api/review/$SLUG1/download\"")"

    # Eine neue Version in Arbeit ersetzt die Seite des Links durch die Verarbeitungsseite
    post "/admin/videos/$KVID/versions" '{"filename":"c.mp4"}'
    check "Neue Version angelegt" 3 "$(echo "$RBODY" | jfield number)"
    check "Link zeigt Verarbeitung bei neuer Version" 1 "$(body "$BASE/r/$KVSLUG" | grep -c 'wird verarbeitet')"
    check "Projekt-Route zeigt Verarbeitung" 1 "$(body "$BASE/p/$KPSLUG/$KVSLUG" | grep -c 'wird verarbeitet')"
    check "Verarbeitungsseite zählt nicht" 2 "$(curl -s -o /dev/null -A "$UA" "$BASE/r/$KVSLUG"; vcount "$KVID" 2)"
    check "Video-URL der neuen Version vor Encoding" 409 "$(code "$BASE/api/review/$KVSLUG/video-url")"
    check "Alte Version bleibt abspielbar" 200 "$(code "$BASE/r/$KVSLUG?v=2")"
    check "Projektseite: Kachel in Arbeit" 1 "$(body "$BASE/p/$KPSLUG" | grep -c 'in Arbeit')"
    check "Download wartet auf die neue Version" 409 "$(code "$BASE/api/review/$KVSLUG/download?file=original")"
    ready_version "$(echo "$RBODY" | jfield version_id)" "$(echo "$RBODY" | jfield upload.guid)"
    check "Neue Version fertig: Link zeigt den Player" 200 "$(code "$BASE/r/$KVSLUG")"
    check "Neue Version fertig: Download greift" 302 "$(code "$BASE/api/review/$KVSLUG/download?file=original")"

    echo
    echo "Wiedergabe"
    check "Seite alter Version enthält Playlist" 1 "$(body "$BASE/r/$KVSLUG?v=2" | grep -c 'bcdn_token=HS256-')"
    check "Video-URL mit Verzeichnis-Token" 1 "$(body "$BASE/api/review/$KVSLUG/video-url?v=2" | jfield url | grep -c "token_path=%2F$KGUID2%2F")"
    check "Video-URL mit Gültigkeit" 21600 "$(body "$BASE/api/review/$KVSLUG/video-url?v=2" | jfield ttl)"
    check "Seite mit Gültigkeit" 1 "$(body "$BASE/r/$KVSLUG?v=2" | grep -c '"videoTtl":21600')"

    echo
    post /admin/videos '{"title":"smoke-fail","filename":"a.mp4","project_id":null,"download":"off"}'
    FAILSLUG="$(echo "$RBODY" | jfield slug)"
    auth_code -X POST "$BASE/admin/versions/$(echo "$RBODY" | jfield version_id)/uploaded" > /dev/null
    fake_status "$(echo "$RBODY" | jfield upload.guid)" '{"status":5}'
    check "Seite bei Encoding-Fehler" 1 "$(body "$BASE/r/$FAILSLUG" | grep -c '<h1 class="page-title">Video nicht verfügbar')"

    echo
    echo "Framerate"
    check "fps beim Wechsel auf ready" 25 "$(auth_body "$BASE/admin/videos/$KVID" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
      foreach ($d["versions"] as $v) { if ($v["number"] === 2) echo $v["fps"]; }')"

    echo
    echo "Passwortschutz im Projekt"
    check "Projekt ohne Passwort ist offen" 200 "$(code "$BASE/api/review/$KVSLUG?v=2")"
    check "Passwort setzen" 200 "$(post_code "/admin/projects/$KPID" '{"title":"smoke-kunde","download":"both","password_action":"set","password":"geheim-123"}')"
    check "Einzel-Link fragt Projekt-Passwort" 1 "$(body "$BASE/r/$KVSLUG" | grep -c '<h1 class="page-title">Passwort erforderlich')"
    check "Einzel-Link: Formular zeigt auf das Video" 1 "$(body "$BASE/r/$KVSLUG" | grep -c "data-url=\"/api/review/$KVSLUG/unlock\"")"
    check "Einzel-Link: Passwortseite verrät kein Projekt" 0 "$(body "$BASE/r/$KVSLUG" | grep -c "$KPSLUG")"
    check "Projektseite fragt Passwort" 1 "$(body "$BASE/p/$KPSLUG" | grep -c "data-url=\"/api/project/$KPSLUG/unlock\"")"
    check "Projektseite ohne Passwort: keine Kachel" 0 "$(body "$BASE/p/$KPSLUG" | grep -c 'class="tiles"')"
    check "Projekt-Video-Route fragt Passwort" 1 "$(body "$BASE/p/$KPSLUG/$KVSLUG" | grep -c '<h1 class="page-title">Passwort erforderlich')"
    curl -s -o /dev/null -A "$UA" "$BASE/r/$KVSLUG"
    check "Passwortseite zählt nicht" 2 "$(vcount "$KVID" 2)"
    check "Kommentare lesen ohne Passwort" 403 "$(code "$BASE/api/review/$KVSLUG")"
    check "Kommentar schreiben ohne Passwort" 403 "$(code -X POST -H "$CJ" -d '{"author":"a","body":"b","email":"a@example.com"}' "$BASE/api/review/$KVSLUG/comments")"
    check "Erledigt setzen ohne Login" 401 "$(code -X POST -H "$CJ" -d '{"done":true}' "$BASE/api/review/$KVSLUG/comments/1/done")"
    check "Video-URL ohne Passwort" 403 "$(code "$BASE/api/review/$KVSLUG/video-url")"
    check "Download ohne Passwort" 403 "$(code "$BASE/api/review/$KVSLUG/download?file=mp4")"
    check "falsches Passwort (Video)" 401 "$(code -X POST -H "$CJ" -d '{"password":"falsch"}' "$BASE/api/review/$KVSLUG/unlock")"
    check "falsches Passwort (Projekt)" 401 "$(code -X POST -H "$CJ" -d '{"password":"falsch"}' "$BASE/api/project/$KPSLUG/unlock")"
    check "Unlock unbekanntes Projekt" 404 "$(code -X POST -H "$CJ" -d '{"password":"x"}' "$BASE/api/project/zzzzzzzzzzzzzzzz/unlock")"
    check "Unlock unbekanntes Video" 404 "$(code -X POST -H "$CJ" -d '{"password":"x"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/unlock")"
    check "Admin braucht kein Passwort" 200 "$(auth_code "$BASE/api/review/$KVSLUG?v=2")"
    check "Admin sieht den Einzel-Link" 200 "$(auth_code "$BASE/r/$KVSLUG?v=2")"

    CJAR="$(mktemp)"
    check "Projekt-Passwort entsperrt" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$CJAR" -b "$CJAR" -X POST -H "$CJ" -d '{"password":"geheim-123"}' "$BASE/api/project/$KPSLUG/unlock")"
    check "Projekt-Passwort entsperrt Einzel-Link" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/api/review/$KVSLUG?v=2")"
    check "Projektseite mit Freigabe" 1 "$(curl -s -b "$CJAR" "$BASE/p/$KPSLUG" | grep -c 'class="tiles"')"
    check "Einzel-Seite mit Freigabe" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/r/$KVSLUG?v=2")"
    check "Download mit Freigabe" 302 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/api/review/$KVSLUG/download?file=original")"
    DJAR="$(mktemp)"
    check "Video-Unlock entsperrt das Projekt" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$DJAR" -b "$DJAR" -X POST -H "$CJ" -d '{"password":"geheim-123"}' "$BASE/api/review/$KVSLUG/unlock")"
    check "Video-Unlock: Projektseite offen" 1 "$(curl -s -b "$DJAR" "$BASE/p/$KPSLUG" | grep -c 'class="tiles"')"
    check "Passwort ändern: alte Freigabe endet" 200 "$(post_code "/admin/projects/$KPID" '{"title":"smoke-kunde","download":"both","password_action":"set","password":"neu-456"}')"
    check "alte Freigabe nach Änderung" 403 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/api/review/$KVSLUG?v=2")"
    check "altes Passwort gilt nicht" 401 "$(code -X POST -H "$CJ" -d '{"password":"geheim-123"}' "$BASE/api/project/$KPSLUG/unlock")"
    check "neues Passwort gilt" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$CJAR" -b "$CJAR" -X POST -H "$CJ" -d '{"password":"neu-456"}' "$BASE/api/project/$KPSLUG/unlock")"
    check "Passwort entfernen" 200 "$(post_code "/admin/projects/$KPID" '{"title":"smoke-kunde","download":"both","password_action":"remove"}')"
    check "Ohne Passwort wieder offen" 200 "$(code "$BASE/api/review/$KVSLUG?v=2")"
    rm -f "$CJAR" "$DJAR"

    echo
    echo "Einzelnes Video mit Passwort"
    post /admin/videos '{"title":"smoke-solo-pw","filename":"a.mp4","project_id":null,"download":"off","password":"solo-123"}'
    SOLOSLUG="$(echo "$RBODY" | jfield slug)"
    SOLOGUID="$(echo "$RBODY" | jfield upload.guid)"
    ready_version "$(echo "$RBODY" | jfield version_id)" "$SOLOGUID"
    check "Einzelnes Video fragt Passwort" 1 "$(body "$BASE/r/$SOLOSLUG" | grep -c '<h1 class="page-title">Passwort erforderlich')"
    SJAR="$(mktemp)"
    check "Einzelnes Video: Passwort" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$SJAR" -b "$SJAR" -X POST -H "$CJ" -d '{"password":"solo-123"}' "$BASE/api/review/$SOLOSLUG/unlock")"
    check "Einzelnes Video: offen mit Freigabe" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$SJAR" "$BASE/r/$SOLOSLUG")"
    rm -f "$SJAR"

    echo
    echo "Papierkorb auf der Kundenseite"
    check "Vor dem Löschen erreichbar" 200 "$(code "$BASE/r/$KVSLUG")"
    post_code /admin/trash "$(ti video "$KVID")" > /dev/null
    check "Video im Papierkorb: /r/<slug> 404" 404 "$(code "$BASE/r/$KVSLUG")"
    check "Video im Papierkorb: Projekt-Route 404" 404 "$(code "$BASE/p/$KPSLUG/$KVSLUG")"
    check "Video im Papierkorb: API 404" 404 "$(code "$BASE/api/review/$KVSLUG")"
    check "Video im Papierkorb: Download 404" 404 "$(code "$BASE/api/review/$KVSLUG/download?file=mp4")"
    check "Video im Papierkorb: Unlock 404" 404 "$(code -X POST -H "$CJ" -d '{"password":"x"}' "$BASE/api/review/$KVSLUG/unlock")"
    check "Video im Papierkorb: nicht auf der Projektseite" 0 "$(body "$BASE/p/$KPSLUG" | grep -c "$KVSLUG")"
    post_code /admin/trash/restore "$(ti video "$KVID")" > /dev/null
    check "Wiederhergestellt: /r/<slug>" 200 "$(code -A "$UA" "$BASE/r/$KVSLUG?v=2")"
    post_code /admin/trash "$(ti project "$KPID")" > /dev/null
    check "Projekt im Papierkorb: /p/<slug> 404" 404 "$(code "$BASE/p/$KPSLUG")"
    check "Projekt im Papierkorb: Video 404" 404 "$(code "$BASE/r/$KVSLUG")"
    check "Projekt im Papierkorb: Projekt-Route 404" 404 "$(code "$BASE/p/$KPSLUG/$KVSLUG")"
    check "Projekt im Papierkorb: API 404" 404 "$(code "$BASE/api/review/$KVSLUG")"
    check "Projekt im Papierkorb: Unlock 404" 404 "$(code -X POST -H "$CJ" -d '{"password":"x"}' "$BASE/api/project/$KPSLUG/unlock")"
    post_code /admin/trash/restore "$(ti project "$KPID")" > /dev/null
    check "Projekt zurück: /p/<slug>" 200 "$(code "$BASE/p/$KPSLUG")"
    # Version im Papierkorb
    post_code /admin/trash "$(ti version "$KVER1")" > /dev/null
    check "Version im Papierkorb: 404" 404 "$(code "$BASE/api/review/$KVSLUG?v=1")"
    check "Version im Papierkorb: Seite 404" 404 "$(code "$BASE/r/$KVSLUG?v=1")"
    check "Version im Papierkorb: nicht im Menü" 0 "$(body "$BASE/r/$KVSLUG?v=2" | grep -c 'value="?v=1"')"
    # E-Mail: Der Kunde bekommt sie nie zu sehen. Steht am Ende, weil der Kommentar die Zählungen darüber verschieben würde.
    MAILRESP="$(curl -s -w '\n%{http_code}' -X POST -H "$CJ" -d '{"author":"Mailtest","body":"mit Mail","email":"mailcheck@example.com"}' "$BASE/api/review/$KVSLUG/comments?v=2")"
    check "Anlegen mit E-Mail" 201 "$(printf '%s' "$MAILRESP" | tail -n 1)"
    check "Anlegen: Antwort ohne E-Mail" 0 "$(printf '%s' "$MAILRESP" | head -n 1 | grep -c 'mailcheck@example.com')"
    check "Anlegen: Antwort mit Text" "mit Mail" "$(printf '%s' "$MAILRESP" | head -n 1 | jfield body)"
    check "Kunde sieht die E-Mail nicht" 0 "$(body "$BASE/api/review/$KVSLUG?v=2" | grep -c 'mailcheck@example.com')"
    check "Kunde sieht den Kommentar" 1 "$(body "$BASE/api/review/$KVSLUG?v=2" | grep -c 'mit Mail')"
    # --- Ende Kundenseite ---
  fi
else
  echo
  echo "  (Angemeldete Tests übersprungen. ADMIN_PASSWORD und FAKE_BUNNY setzen, siehe Kopf der Datei.)"
fi

echo
echo "$PASS bestanden, $FAIL fehlgeschlagen"
[[ $FAIL -eq 0 ]]
