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
for f in config.php db.php auth.php api.php admin.php bunny.php edl.php cron.php views/review.php; do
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

# --- Kundenseite: aktiv ab Task 5 (WITH_PUBLIC=1) ---
if [[ -n "${WITH_PUBLIC:-}" ]]; then
  echo
  echo "Öffentliche API"
  check "unbekannter Slug"    404 "$(code "$BASE/r/zzzzzzzzzzzzzzzz")"
  check "Review unbekannt"    404 "$(code "$BASE/api/review/zzzzzzzzzzzzzzzz")"
  check "Kommentar auf unbekanntes Review" \
        404 "$(code -X POST -H "$J" -d '{"author":"a","body":"b"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/comments")"
fi
# --- Ende Kundenseite ---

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
    post "/admin/videos/$VID2" '{"title":""}'
    check "Videotitel leer" 422 "$RCODE"

    echo
    echo "Versionen"
    check "EDL ohne fps" 409 "$(auth_code "$BASE/admin/versions/$VER2/edl")"
    check "EDL unbekannte Version" 404 "$(auth_code "$BASE/admin/versions/999999/edl")"
    check "fps ungültig" 422 "$(post_code "/admin/versions/$VER2" '{"fps":0}')"
    check "fps von Hand" 200 "$(post_code "/admin/versions/$VER2" '{"fps":"29.97"}')"
    check "fps gespeichert" 29.97 "$(vfield "$VID2" versions.0.fps)"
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
    check "Verschieben ohne Auswahl" 422 "$(post_code /admin/videos/move "{\"ids\":[],\"project_id\":$PID}")"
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
    check "Liste: trash_days" 30 "$(auth_body "$BASE/admin/trash" | jfield trash_days)"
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

    # --- Kundenseite: aktiv ab Task 5 (WITH_PUBLIC=1) ---
    # Die alten Abschnitte unten laufen noch gegen die Ein-Video-API und sind
    # bis Task 5 nicht angepasst. Task 5 schreibt sie auf Videos, Versionen und
    # die Routen /r/ und /p/ um und entfernt den Schalter.
    if [[ -n "${WITH_PUBLIC:-}" ]]; then
      # nach Task 5: Papierkorb auf den Kunden-Routen
      echo
      echo "Papierkorb auf der Kundenseite"
      SLUG1B="$(vfield "$VID1" video.slug)"
      post_code /admin/trash "$(ti video "$VID1")" > /dev/null
      check "Video im Papierkorb: /r/<slug> 404" 404 "$(code "$BASE/r/$SLUG1B")"
      post_code /admin/trash/restore "$(ti video "$VID1")" > /dev/null
      post_code /admin/trash "$(ti project "$PID")" > /dev/null
      check "Projekt im Papierkorb: /p/<slug> 404" 404 "$(code "$BASE/p/$PSLUG")"
      post_code /admin/trash/restore "$(ti project "$PID")" > /dev/null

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
    # --- Ende Kundenseite ---
  fi
else
  echo
  echo "  (Angemeldete Tests übersprungen. ADMIN_PASSWORD und FAKE_BUNNY setzen, siehe Kopf der Datei.)"
fi

echo
echo "$PASS bestanden, $FAIL fehlgeschlagen"
[[ $FAIL -eq 0 ]]
