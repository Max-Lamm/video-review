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
check "unbekannter Slug"              404 "$(code "$BASE/r/zzzzzzzzzzzzzzzz")"
check "zu kurzer Slug"                404 "$(code "$BASE/r/abc")"
check "unbekannter Pfad"              404 "$(code "$BASE/gibtsnicht")"
check "Login-Seite erreichbar"        200 "$(code "$BASE/admin")"

echo
echo "Includes sind keine Einstiegspunkte"
for f in config.php db.php auth.php api.php admin.php bunny.php edl.php views/review.php; do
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
check "Projekte auflisten"   401 "$(code "$BASE/admin/projects")"
check "Projekt anlegen"      401 "$(code -X POST -H 'Content-Type: application/json' -d '{"title":"x","download":"off"}' "$BASE/admin/projects")"
check "Upload-Signatur"      401 "$(code "$BASE/admin/projects/1/upload-signature")"
check "Upload melden"        401 "$(code -X POST "$BASE/admin/projects/1/uploaded")"
check "Projekt löschen"      401 "$(code -X POST "$BASE/admin/projects/1/delete")"
check "Projekt bearbeiten"   401 "$(code -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/admin/projects/1")"
check "Kommentar löschen"    401 "$(code -X POST "$BASE/admin/comments/1/delete")"
check "EDL-Export"           401 "$(code "$BASE/admin/projects/1/edl")"

echo
echo "Alte Upload-Routen sind weg"
check "Upload starten"     404 "$(code -X POST -H 'Content-Type: application/json' -d '{"filename":"x.mp4","size":100}' "$BASE/admin/uploads")"
check "Chunk hochladen"    404 "$(code -X POST --data-binary 'x' "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/chunks/0")"

echo
echo "Öffentliche API"
check "Review unbekannt"    404 "$(code "$BASE/api/review/zzzzzzzzzzzzzzzz")"
check "Kommentar auf unbekanntes Review" \
      404 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"b"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/comments")"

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
    create_project() { auth_body -X POST -H 'Content-Type: application/json' -d "$1" "$BASE/admin/projects"; }
    fake_status() { curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "$2" "$FAKE_BUNNY/_fake/status/$1"; }
    update_project() { auth_code -X POST -H 'Content-Type: application/json' -d "$2" "$BASE/admin/projects/$1"; }
    project_field() {  # project_field <id> <feld>, liest aus GET /admin/projects
      auth_body "$BASE/admin/projects" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
        foreach ($d["projects"] ?? [] as $p) { if ((string)$p["id"] === $argv[1]) { $v = $p[$argv[2]] ?? "";
          echo is_bool($v) ? ($v ? "true" : "false") : $v; } }' "$1" "$2"
    }

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/reset"

    echo
    echo "Admin mit Fake-Bunny"
    check "ungültige Download-Option" 422 \
      "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"title":"x","download":"alles"}' "$BASE/admin/projects")"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    check "Bunny-Ausfall beim Anlegen" 502 \
      "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"title":"smoke-ausfall","download":"off"}' "$BASE/admin/projects")"
    check "kein Eintrag nach Ausfall" "" "$(auth_body "$BASE/admin/projects" | php -r '$d = json_decode(stream_get_contents(STDIN), true);
      foreach ($d["projects"] ?? [] as $p) { if ($p["title"] === "smoke-ausfall") echo "da"; }')"

    P1="$(create_project '{"title":"smoke-1","download":"mp4","filename":"Spot FINAL.MOV"}')"
    ID1="$(echo "$P1" | jfield id)"
    SLUG1="$(echo "$P1" | jfield slug)"
    GUID1="$(echo "$P1" | jfield upload.guid)"
    check "Anlegen liefert TUS-Signatur" 64 "$(echo "$P1" | jfield upload.signature | tr -d '\n' | wc -c | tr -d ' ')"
    check "Status nach Anlegen" uploading "$(project_field "$ID1" video_status)"
    check "Upload-Signatur erneut holen" 200 "$(auth_code "$BASE/admin/projects/$ID1/upload-signature")"
    check "Upload melden" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID1/uploaded")"
    check "Status nach Upload" encoding "$(project_field "$ID1" video_status)"
    fake_status "$GUID1" '{"status":4}'
    check "Status nach Encoding" ready "$(project_field "$ID1" video_status)"
    check "Upload-Signatur nach Upload" 409 "$(auth_code "$BASE/admin/projects/$ID1/upload-signature")"

    P2="$(create_project '{"title":"smoke-2","download":"off"}')"
    ID2="$(echo "$P2" | jfield id)"
    GUID2="$(echo "$P2" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID2/uploaded" > /dev/null
    fake_status "$GUID2" '{"status":5}'
    check "Encoding-Fehler" failed "$(project_field "$ID2" video_status)"

    check "Download-Option ändern" 200 \
      "$(update_project "$ID2" '{"title":"smoke-2","download":"original","start_tc":"01:00:00:00","password_action":"keep"}')"
    check "Download-Option gespeichert" original "$(project_field "$ID2" download)"

    curl -s -o /dev/null -X POST "$FAKE_BUNNY/_fake/fail-next"
    check "Löschen bei Bunny-Ausfall" 502 "$(auth_code -X POST "$BASE/admin/projects/$ID2/delete")"
    check "Review bleibt nach Ausfall" failed "$(project_field "$ID2" video_status)"
    check "Löschen" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID2/delete")"
    check "Video bei Bunny gelöscht" 404 "$(code -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$GUID2")"

    # Video im Bunny-Dashboard schon gelöscht: Löschen im Admin muss trotzdem klappen.
    P3="$(create_project '{"title":"smoke-3","download":"off"}')"
    ID3="$(echo "$P3" | jfield id)"
    GUID3="$(echo "$P3" | jfield upload.guid)"
    curl -s -o /dev/null -X DELETE -H 'AccessKey: x' "$FAKE_BUNNY/library/1/videos/$GUID3"
    check "Löschen, wenn Bunny 404 meldet" 200 "$(auth_code -X POST "$BASE/admin/projects/$ID3/delete")"

    echo
    echo "Passwortschutz"
    P4="$(create_project '{"title":"smoke-pw","download":"mp4","password":"geheim-123"}')"
    ID4="$(echo "$P4" | jfield id)"
    SLUG4="$(echo "$P4" | jfield slug)"
    GUID4="$(echo "$P4" | jfield upload.guid)"
    check "Liste zeigt Passwort" true "$(project_field "$ID4" has_password)"
    check "Seite fragt nach Passwort" 1 "$(curl -s "$BASE/r/$SLUG4" | grep -c '<h1>Passwort erforderlich')"
    curl -s -o /dev/null -A 'Mozilla/5.0 (Macintosh) Smoke' "$BASE/r/$SLUG4"
    check "Passwortseite zählt nicht" 0 "$(project_field "$ID4" view_count)"
    check "Kommentare lesen ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4")"
    check "Kommentar schreiben ohne Passwort" 403 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"b"}' "$BASE/api/review/$SLUG4/comments")"
    check "Erledigt setzen ohne Passwort" 403 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"done":true}' "$BASE/api/review/$SLUG4/comments/1/done")"
    check "falsches Passwort" 401 \
      "$(code -X POST -H 'Content-Type: application/json' -d '{"password":"falsch"}' "$BASE/api/review/$SLUG4/unlock")"
    CJAR="$(mktemp)"
    check "richtiges Passwort" 200 "$(curl -s -o /dev/null -w '%{http_code}' -c "$CJAR" -b "$CJAR" \
      -X POST -H 'Content-Type: application/json' -d '{"password":"geheim-123"}' "$BASE/api/review/$SLUG4/unlock")"
    check "Kommentare lesen mit Freigabe" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$CJAR" "$BASE/api/review/$SLUG4")"
    check "Admin braucht kein Passwort" 200 "$(auth_code "$BASE/api/review/$SLUG4")"
    check "Review ohne Passwort ist offen" 200 "$(code "$BASE/api/review/$SLUG1")"
    check "Video-URL ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4/video-url")"
    check "Download ohne Passwort" 403 "$(code "$BASE/api/review/$SLUG4/download")"
    # --- weitere Passwort-Tests hier einfügen ---
    rm -f "$CJAR"
    auth_code -X POST "$BASE/admin/projects/$ID4/delete" > /dev/null

    echo
    echo "Wiedergabe"
    P5="$(create_project '{"title":"smoke-play","download":"off"}')"
    ID5="$(echo "$P5" | jfield id)"
    SLUG5="$(echo "$P5" | jfield slug)"
    GUID5="$(echo "$P5" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID5/uploaded" > /dev/null
    check "Video-URL vor Encoding" 409 "$(code "$BASE/api/review/$SLUG5/video-url")"
    check "Seite während Encoding" 1 "$(curl -s "$BASE/r/$SLUG5" | grep -c 'wird verarbeitet')"
    curl -s -o /dev/null -A 'Mozilla/5.0 (Macintosh) Smoke' "$BASE/r/$SLUG5"
    check "Verarbeitungsseite zählt nicht" 0 "$(project_field "$ID5" view_count)"
    fake_status "$GUID5" '{"status":4}'
    # Kein Admin-Aufruf dazwischen: die Kundenseite muss den Status selbst holen.
    check "Seite nach Encoding enthält Playlist" 1 "$(curl -s "$BASE/r/$SLUG5" | grep -c 'bcdn_token=HS256-')"
    VURL="$(curl -s "$BASE/api/review/$SLUG5/video-url" | jfield url)"
    check "Video-URL mit Verzeichnis-Token" 1 "$(echo "$VURL" | grep -c "token_path=%2F$GUID5%2F")"
    check "Video-URL zeigt auf Playlist" 1 "$(echo "$VURL" | grep -c "/$GUID5/playlist.m3u8$")"
    # Safari meldet keinen 403, die Seite erneuert deshalb vor dem Ablauf und braucht die Gültigkeit.
    check "Video-URL mit Gültigkeit" 21600 "$(curl -s "$BASE/api/review/$SLUG5/video-url" | jfield ttl)"
    check "Seite mit Gültigkeit" 1 "$(curl -s "$BASE/r/$SLUG5" | grep -c '"videoTtl":21600')"

    P6="$(create_project '{"title":"smoke-fail","download":"off"}')"
    ID6="$(echo "$P6" | jfield id)"
    SLUG6="$(echo "$P6" | jfield slug)"
    GUID6="$(echo "$P6" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID6/uploaded" > /dev/null
    fake_status "$GUID6" '{"status":5}'
    check "Seite bei Encoding-Fehler" 1 "$(curl -s "$BASE/r/$SLUG6" | grep -c '<h1>Video nicht verfügbar')"
    auth_code -X POST "$BASE/admin/projects/$ID6/delete" > /dev/null

    echo
    echo "Download"
    redirect() { curl -s -o /dev/null -w '%{redirect_url}' "$@"; }
    fake_status "$GUID1" '{"status":4,"hasMP4Fallback":true,"availableResolutions":"360p,720p,1080p,2160p"}'
    check "MP4 leitet weiter" 302 "$(code "$BASE/api/review/$SLUG1/download")"
    check "MP4 höchstens 1080p" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c "/$GUID1/play_1080p.mp4?token=HS256-")"
    check "MP4 mit Dateiname" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c '&dl=smoke-1.mp4&expires=')"
    fake_status "$GUID1" '{"hasMP4Fallback":false}'
    check "MP4 noch nicht erzeugt" 409 "$(code "$BASE/api/review/$SLUG1/download")"
    update_project "$ID1" '{"title":"smoke-1","download":"original","start_tc":"01:00:00:00","password_action":"keep"}' > /dev/null
    check "Original leitet weiter" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c "/$GUID1/original?token=HS256-")"
    check "Original mit Endung der Datei" 1 "$(redirect "$BASE/api/review/$SLUG1/download" | grep -c '&dl=smoke-1.mov&expires=')"
    check "Download aus" 404 "$(code "$BASE/api/review/$SLUG5/download")"
    check "Seite zeigt Download-Link" 1 "$(curl -s "$BASE/r/$SLUG1" | grep -c "/api/review/$SLUG1/download")"
    check "Seite ohne Download-Link" 0 "$(curl -s "$BASE/r/$SLUG5" | grep -c "/download")"
    check "Original ignoriert Auswahl" 1 "$(redirect "$BASE/api/review/$SLUG1/download?file=mp4" | grep -c "/$GUID1/original?token=HS256-")"
    update_project "$ID1" '{"title":"smoke-1","download":"both","start_tc":"01:00:00:00","password_action":"keep"}' > /dev/null
    check "Download-Option beides gespeichert" both "$(project_field "$ID1" download)"
    fake_status "$GUID1" '{"status":4,"hasMP4Fallback":true,"availableResolutions":"360p,720p,1080p"}'
    check "Beides ohne Auswahl" 400 "$(code "$BASE/api/review/$SLUG1/download")"
    check "Beides mit ungültiger Auswahl" 400 "$(code "$BASE/api/review/$SLUG1/download?file=alles")"
    check "Beides MP4" 1 "$(redirect "$BASE/api/review/$SLUG1/download?file=mp4" | grep -c "/$GUID1/play_1080p.mp4?token=HS256-")"
    check "Beides Original" 1 "$(redirect "$BASE/api/review/$SLUG1/download?file=original" | grep -c "/$GUID1/original?token=HS256-")"
    check "Seite zeigt beide Links" 2 "$(curl -s "$BASE/r/$SLUG1" | grep -c "/api/review/$SLUG1/download?file=")"
    check "CSS mit Version" 1 "$(curl -s "$BASE/r/$SLUG1" | grep -c 'href="/assets/style.css?v=[0-9]*"')"
    check "Script mit Version" 1 "$(curl -s "$BASE/r/$SLUG1" | grep -c 'src="/assets/app.js?v=[0-9]*"')"

    echo
    echo "Framerate"
    P7="$(create_project '{"title":"smoke-fps","download":"off"}')"
    ID7="$(echo "$P7" | jfield id)"
    GUID7="$(echo "$P7" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID7/uploaded" > /dev/null
    fake_status "$GUID7" '{"status":4,"framerate":23.976}'
    check "fps beim Wechsel auf ready" 23.976 "$(project_field "$ID7" fps)"
    check "Start-TC Standard" 01:00:00:00 "$(project_field "$ID7" start_tc)"

    # Review aus Phase 1: schon ready, Bunny lieferte damals keine Framerate.
    P8="$(create_project '{"title":"smoke-fps-alt","download":"off"}')"
    ID8="$(echo "$P8" | jfield id)"
    GUID8="$(echo "$P8" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID8/uploaded" > /dev/null
    fake_status "$GUID8" '{"status":4,"framerate":0}'
    check "fps fehlt bei Bunny" "" "$(project_field "$ID8" fps)"
    fake_status "$GUID8" '{"framerate":25}'
    check "fps nachgeholt" 25 "$(project_field "$ID8" fps)"
    auth_code -X POST "$BASE/admin/projects/$ID7/delete" > /dev/null
    auth_code -X POST "$BASE/admin/projects/$ID8/delete" > /dev/null

    echo
    echo "Aufrufe"
    UA='Mozilla/5.0 (Macintosh) Smoke'
    # Die Abschnitte davor rufen /r/$SLUG5 mehrfach mit curl auf. curl zählt nicht.
    check "curl zählt nicht" 0 "$(project_field "$ID5" view_count)"
    curl -s -o /dev/null -A "$UA" "$BASE/r/$SLUG5"
    check "Kundenaufruf zählt" 1 "$(project_field "$ID5" view_count)"
    check "zuletzt geöffnet gesetzt" 1 "$(project_field "$ID5" last_viewed_at | grep -c '^20..-..-..T')"
    curl -s -o /dev/null -b "$JAR" -A "$UA" "$BASE/r/$SLUG5"
    check "Admin-Aufruf zählt nicht" 1 "$(project_field "$ID5" view_count)"
    curl -s -o /dev/null -A 'WhatsApp/2.23.20.0 A' "$BASE/r/$SLUG5"
    check "Link-Vorschau zählt nicht" 1 "$(project_field "$ID5" view_count)"
    curl -s -o /dev/null -I -A "$UA" "$BASE/r/$SLUG5"
    check "HEAD zählt nicht" 1 "$(project_field "$ID5" view_count)"

    echo
    echo "Bearbeiten"
    P10="$(create_project '{"title":"smoke-edit","download":"off","password":"alt-123"}')"
    ID10="$(echo "$P10" | jfield id)"
    SLUG10="$(echo "$P10" | jfield slug)"
    GUID10="$(echo "$P10" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID10/uploaded" > /dev/null
    fake_status "$GUID10" '{"status":4,"framerate":25}'
    check "fps für Bearbeiten" 25 "$(project_field "$ID10" fps)"
    EJAR="$(mktemp)"
    unlock10() { curl -s -o /dev/null -w '%{http_code}' -c "$EJAR" -b "$EJAR" \
      -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$1\"}" "$BASE/api/review/$SLUG10/unlock"; }
    review10() { curl -s -o /dev/null -w '%{http_code}' -b "$EJAR" "$BASE/api/review/$SLUG10"; }
    check "Freigabe mit altem Passwort" 200 "$(unlock10 alt-123)"

    update_project "$ID10" '{"title":"x","download":"off","start_tc":"00:59:58:00","password_action":"keep"}' > /dev/null
    check "Ohne Start-TC gespeichert" 200 "$(update_project "$ID10" '{"title":"smoke-edit","download":"off","password_action":"keep"}')"
    check "Ohne Start-TC bleibt der Wert" 00:59:58:00 "$(project_field "$ID10" start_tc)"
    check "Titel leer" 422 "$(update_project "$ID10" '{"title":"","download":"off","start_tc":"01:00:00:00","password_action":"keep"}')"
    check "Download ungültig" 422 "$(update_project "$ID10" '{"title":"x","download":"alles","start_tc":"01:00:00:00","password_action":"keep"}')"
    check "Start-TC falsches Format" 422 "$(update_project "$ID10" '{"title":"x","download":"off","start_tc":"1:00:00:00","password_action":"keep"}')"
    check "Start-TC Frames zu groß" 422 "$(update_project "$ID10" '{"title":"x","download":"off","start_tc":"01:00:00:25","password_action":"keep"}')"
    check "neues Passwort leer" 422 "$(update_project "$ID10" '{"title":"x","download":"off","start_tc":"01:00:00:00","password_action":"set","password":""}')"
    check "Passwort-Aktion unbekannt" 422 "$(update_project "$ID10" '{"title":"x","download":"off","start_tc":"01:00:00:00","password_action":"egal"}')"
    check "fps von Bunny nicht änderbar" 422 "$(update_project "$ID10" '{"title":"x","download":"off","start_tc":"01:00:00:00","password_action":"keep","fps":30}')"
    check "nach Fehlern unverändert" smoke-edit "$(project_field "$ID10" title)"

    check "Behalten ändert Felder" 200 "$(update_project "$ID10" '{"title":"smoke-edit-2","download":"mp4","start_tc":"00:59:50:00","password_action":"keep"}')"
    check "Titel gespeichert" smoke-edit-2 "$(project_field "$ID10" title)"
    check "Download gespeichert" mp4 "$(project_field "$ID10" download)"
    check "Start-TC gespeichert" 00:59:50:00 "$(project_field "$ID10" start_tc)"
    check "Freigabe bleibt bei Behalten" 200 "$(review10)"

    check "Passwort neu setzen" 200 "$(update_project "$ID10" '{"title":"smoke-edit-2","download":"mp4","start_tc":"00:59:50:00","password_action":"set","password":"neu-456"}')"
    check "alte Freigabe nach Änderung" 403 "$(review10)"
    check "altes Passwort gilt nicht" 401 "$(unlock10 alt-123)"
    check "neues Passwort gilt" 200 "$(unlock10 neu-456)"
    check "Freigabe mit neuem Passwort" 200 "$(review10)"

    check "Passwort entfernen" 200 "$(update_project "$ID10" '{"title":"smoke-edit-2","download":"mp4","start_tc":"00:59:50:00","password_action":"remove"}')"
    check "Liste ohne Passwort" false "$(project_field "$ID10" has_password)"
    check "Review ohne Passwort offen" 200 "$(code "$BASE/api/review/$SLUG10")"
    check "alte Download-Route ist weg" 404 "$(auth_code -X POST -H 'Content-Type: application/json' -d '{"download":"off"}' "$BASE/admin/projects/$ID10/download")"
    rm -f "$EJAR"

    P11="$(create_project '{"title":"smoke-fps-hand","download":"off"}')"
    ID11="$(echo "$P11" | jfield id)"
    GUID11="$(echo "$P11" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID11/uploaded" > /dev/null
    fake_status "$GUID11" '{"status":4,"framerate":0}'
    check "fps fehlt" "" "$(project_field "$ID11" fps)"
    check "fps ungültig" 422 "$(update_project "$ID11" '{"title":"smoke-fps-hand","download":"off","start_tc":"01:00:00:00","password_action":"keep","fps":0}')"
    check "fps von Hand" 200 "$(update_project "$ID11" '{"title":"smoke-fps-hand","download":"off","start_tc":"01:00:00:00","password_action":"keep","fps":"29.97"}')"
    check "fps gespeichert" 29.97 "$(project_field "$ID11" fps)"
    check "fps danach fest" 422 "$(update_project "$ID11" '{"title":"smoke-fps-hand","download":"off","start_tc":"01:00:00:00","password_action":"keep","fps":25}')"
    auth_code -X POST "$BASE/admin/projects/$ID10/delete" > /dev/null
    auth_code -X POST "$BASE/admin/projects/$ID11/delete" > /dev/null

    echo
    echo "EDL"
    P12="$(create_project '{"title":"Spot Ä \"30s\"","download":"off"}')"
    ID12="$(echo "$P12" | jfield id)"
    SLUG12="$(echo "$P12" | jfield slug)"
    GUID12="$(echo "$P12" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID12/uploaded" > /dev/null
    fake_status "$GUID12" '{"status":4,"framerate":25}'
    check "fps für EDL" 25 "$(project_field "$ID12" fps)"
    curl -s -o /dev/null -X POST -H 'Content-Type: application/json' \
      -d '{"author":"Anna","body":"Logo früher","t":5.48}' "$BASE/api/review/$SLUG12/comments"
    curl -s -o /dev/null -X POST -H 'Content-Type: application/json' \
      -d '{"author":"Anna","body":"Allgemein lauter"}' "$BASE/api/review/$SLUG12/comments"
    EDL="$(auth_body "$BASE/admin/projects/$ID12/edl")"
    check "EDL-Status" 200 "$(auth_code "$BASE/admin/projects/$ID12/edl")"
    check "EDL Kopf" 1 "$(echo "$EDL" | grep -c '^FCM: NON-DROP FRAME$')"
    check "EDL Event" 1 "$(echo "$EDL" | grep -c '^001  001      V     C        01:00:05:12 01:00:05:13 01:00:05:12 01:00:05:13$')"
    check "EDL Marker" 1 "$(echo "$EDL" | grep -c '^ |C:ResolveColorRed |M:Anna: Logo früher |D:1$')"
    check "Kommentar ohne Zeit fehlt" 0 "$(echo "$EDL" | grep -c 'Allgemein')"
    check "EDL als Datei" 1 "$(curl -s -D - -o /dev/null -b "$JAR" "$BASE/admin/projects/$ID12/edl" | tr -d '\r' | grep -c '^Content-Disposition: attachment; filename="Spot Ae 30s.edl"$')"

    P13="$(create_project '{"title":"smoke-edl-ohne-fps","download":"off"}')"
    ID13="$(echo "$P13" | jfield id)"
    GUID13="$(echo "$P13" | jfield upload.guid)"
    auth_code -X POST "$BASE/admin/projects/$ID13/uploaded" > /dev/null
    fake_status "$GUID13" '{"status":4,"framerate":0}'
    project_field "$ID13" fps > /dev/null
    check "EDL ohne fps" 409 "$(auth_code "$BASE/admin/projects/$ID13/edl")"
    check "EDL unbekanntes Projekt" 404 "$(auth_code "$BASE/admin/projects/999999/edl")"
    auth_code -X POST "$BASE/admin/projects/$ID12/delete" > /dev/null
    auth_code -X POST "$BASE/admin/projects/$ID13/delete" > /dev/null

    # --- weitere angemeldete Tests hier einfügen ---

    auth_code -X POST "$BASE/admin/projects/$ID1/delete" > /dev/null   # aufräumen
    auth_code -X POST "$BASE/admin/projects/$ID5/delete" > /dev/null
  fi
else
  echo
  echo "  (Angemeldete Tests übersprungen. ADMIN_PASSWORD und FAKE_BUNNY setzen, siehe Kopf der Datei.)"
fi

echo
echo "$PASS bestanden, $FAIL fehlgeschlagen"
[[ $FAIL -eq 0 ]]
