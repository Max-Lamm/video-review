#!/usr/bin/env bash
#
# HTTP-Smoke-Tests. Erwartet einen laufenden Server.
#
#   ./server/tests/smoke.sh                          # gegen http://localhost:8080
#   ./server/tests/smoke.sh https://review.maxlamm.de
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
for f in config.php db.php auth.php api.php admin.php views/review.php; do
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
check "Projekte auflisten"  401 "$(code "$BASE/admin/projects")"
check "Projekt anlegen"     401 "$(code -X POST -H 'Content-Type: application/json' -d '{"title":"x","video_url":"/video/a/b.mp4"}' "$BASE/admin/projects")"
check "Projekt löschen"     401 "$(code -X POST "$BASE/admin/projects/1/delete")"
check "Kommentar löschen"   401 "$(code -X POST "$BASE/admin/comments/1/delete")"

echo
echo "Upload-Endpunkte ohne Session"
check "Upload starten"     401 "$(code -X POST -H 'Content-Type: application/json' -d '{"filename":"x.mp4","size":100}' "$BASE/admin/uploads")"
check "Upload-Status"      401 "$(code "$BASE/admin/uploads/aaaaaaaaaaaaaaaa")"
check "Chunk hochladen"    401 "$(code -X POST -H 'Content-Type: application/octet-stream' --data-binary "x" "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/chunks/0")"
check "Upload abschließen" 401 "$(code -X POST "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/complete")"
check "Upload abbrechen"   401 "$(code -X POST "$BASE/admin/uploads/aaaaaaaaaaaaaaaa/abort")"

# Tiefere Upload-Tests brauchen eine echte Session. ADMIN_PASSWORD kann von
# außen gesetzt werden, steht nirgends im Repo:
#   ADMIN_PASSWORD=dein-passwort ./server/tests/smoke.sh
if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
  echo
  echo "Upload-Verhalten (angemeldet)"
  JAR="$(mktemp)"
  trap 'rm -f "$JAR"' EXIT

  CSRF="$(curl -s -c "$JAR" -X POST -H 'Content-Type: application/json' \
    -d "{\"password\":\"${ADMIN_PASSWORD}\"}" "$BASE/admin/login" \
    | php -r 'echo json_decode(stream_get_contents(STDIN), true)["csrf"] ?? "";')"

  if [[ -z "$CSRF" ]]; then
    printf '  FAIL  %s\n' "Login mit ADMIN_PASSWORD fehlgeschlagen — Upload-Tests übersprungen"
    FAIL=$((FAIL + 1))
  else
    auth_code() { curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }
    auth_body() { curl -s -b "$JAR" -H "X-CSRF-Token: $CSRF" "$@"; }

    check "ungültiger Token bei Chunk-Upload" 404 \
      "$(auth_code -X POST -H 'Content-Type: application/octet-stream' --data-binary 'x' \
         "$BASE/admin/uploads/nichtvorhandentoken12/chunks/0")"

    INIT="$(auth_body -X POST -H 'Content-Type: application/json' \
      -d '{"filename":"smoke-test.mp4","size":10}' "$BASE/admin/uploads")"
    TOKEN="$(echo "$INIT" | php -r 'echo json_decode(stream_get_contents(STDIN), true)["token"] ?? "";')"

    if [[ -z "$TOKEN" ]]; then
      printf '  FAIL  %s: %s\n' "Upload-Init lieferte keinen Token" "$INIT"
      FAIL=$((FAIL + 1))
    else
      # Kein Chunk hochgeladen — muss lückenhaft und damit 422 sein, nicht
      # stillschweigend eine leere Datei erzeugen.
      check "complete ohne hochgeladene Chunks" 422 \
        "$(auth_code -X POST "$BASE/admin/uploads/$TOKEN/complete")"
      auth_code -X POST "$BASE/admin/uploads/$TOKEN/abort" > /dev/null   # aufräumen
    fi
  fi
else
  echo
  echo "  (Upload-Verhaltenstests übersprungen — ADMIN_PASSWORD=<passwort> setzen, um sie zu fahren)"
fi

echo
echo "Öffentliche API"
check "Review unbekannt"    404 "$(code "$BASE/api/review/zzzzzzzzzzzzzzzz")"
check "Kommentar auf unbekanntes Review" \
      404 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"b"}' "$BASE/api/review/zzzzzzzzzzzzzzzz/comments")"

# Validierung braucht ein echtes Review. SLUG kann von außen gesetzt werden:
#   SLUG=abcdefghijklmnop ./server/tests/smoke.sh
if [[ -n "${SLUG:-}" ]]; then
  echo
  echo "Validierung gegen Review $SLUG"
  check "Review lädt"        200 "$(code "$BASE/api/review/$SLUG")"
  check "leerer Name"        422 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"","body":"x"}' "$BASE/api/review/$SLUG/comments")"
  check "Name zu lang"       422 "$(code -X POST -H 'Content-Type: application/json' -d "{\"author\":\"$(printf 'a%.0s' {1..61})\",\"body\":\"x\"}" "$BASE/api/review/$SLUG/comments")"
  check "leerer Kommentar"   422 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"  "}' "$BASE/api/review/$SLUG/comments")"
  check "Kommentar zu lang"  422 "$(code -X POST -H 'Content-Type: application/json' -d "{\"author\":\"a\",\"body\":\"$(printf 'b%.0s' {1..2001})\"}" "$BASE/api/review/$SLUG/comments")"
  check "t negativ"          422 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"x","t":-1}' "$BASE/api/review/$SLUG/comments")"
  check "t zu groß"          422 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"x","t":99999}' "$BASE/api/review/$SLUG/comments")"
  check "t keine Zahl"       422 "$(code -X POST -H 'Content-Type: application/json' -d '{"author":"a","body":"x","t":"halb drei"}' "$BASE/api/review/$SLUG/comments")"
else
  echo
  echo "  (Validierungstests übersprungen — SLUG=<slug> setzen, um sie zu fahren)"
fi

echo
echo "$PASS bestanden, $FAIL fehlgeschlagen"
[[ $FAIL -eq 0 ]]
