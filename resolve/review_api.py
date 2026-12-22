"""Zugriff auf Review für die Resolve-Anbindung: Admin-API mit Token, TUS-Upload zu Bunny.

Nur Standardbibliothek. Das Token liegt im macOS-Schlüsselbund und erscheint
nie in einer Meldung.
"""

import base64
import json
import os
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

KEYCHAIN_SERVICE = "review.maxlamm.de"
KEYCHAIN_ACCOUNT = "resolve"
CHUNK_SIZE = 32 * 1024 * 1024

ADD_TOKEN_HINT = (
    "Token im Schlüsselbund eintragen (Terminal):\n"
    "security add-generic-password -U -s %s -a %s -w" % (KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT)
)


class ApiError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class UploadCancelled(Exception):
    pass


def keychain_token(service=KEYCHAIN_SERVICE, account=KEYCHAIN_ACCOUNT):
    try:
        out = subprocess.run(
            ["/usr/bin/security", "find-generic-password", "-s", service, "-a", account, "-w"],
            capture_output=True, text=True, timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired) as e:
        raise ApiError("Schlüsselbund nicht lesbar (%s).\n\n%s" % (e.__class__.__name__, ADD_TOKEN_HINT))
    token = out.stdout.strip()
    if out.returncode != 0 or not token:
        raise ApiError("Kein Token im Schlüsselbund.\n\n" + ADD_TOKEN_HINT)
    return token


def _error_text(status, body):
    try:
        message = json.loads(body).get("error") or ""
    except (ValueError, AttributeError):
        message = ""
    if status == 401:
        return "Token falsch oder gesperrt.\n\n" + ADD_TOKEN_HINT
    if status == 429:
        return "Zu viele falsche Tokens. Bitte eine Stunde warten."
    if status == 404:
        return message or "Nicht gefunden (404)."
    return message or "Review antwortet mit Fehler %d." % status


class Client:
    def __init__(self, base_url, token, timeout=30):
        self.base_url = base_url.rstrip("/")
        self._token = token
        self.timeout = timeout

    def __repr__(self):
        return "Client(%r)" % self.base_url

    def _request(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(self.base_url + path, data=data, method=method)
        req.add_header("Authorization", "Bearer " + self._token)
        req.add_header("Accept", "application/json")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as e:
            raise ApiError(_error_text(e.code, e.read().decode("utf-8", "replace")), e.code)
        except (urllib.error.URLError, OSError) as e:
            raise ApiError("Review ist nicht erreichbar (%s)." % getattr(e, "reason", e))
        try:
            return json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError:
            raise ApiError("Review hat keine gültige Antwort geliefert.")

    def get(self, path):
        return self._request("GET", path)

    def post(self, path, body=None):
        return self._request("POST", path, body if body is not None else {})

    # --- Admin-API ---

    def library(self):
        return self.get("/admin/library")

    def project(self, project_id):
        return self.get("/admin/projects/%d" % int(project_id))

    def video(self, video_id):
        return self.get("/admin/videos/%d" % int(video_id))

    def create_project(self, title, download="off", password=""):
        return self.post("/admin/projects", {"title": title, "download": download, "password": password})

    def create_video(self, title, filename, project_id=None, fps=None, start_tc=None):
        body = {"title": title, "filename": filename, "project_id": project_id}
        if project_id is None:
            body["download"] = "off"
        if fps is not None:
            body["fps"] = fps
            body["start_tc"] = start_tc
        return self.post("/admin/videos", body)

    def create_version(self, video_id, filename, fps=None, start_tc=None):
        body = {"filename": filename}
        if fps is not None:
            body["fps"] = fps
            body["start_tc"] = start_tc
        return self.post("/admin/videos/%d/versions" % int(video_id), body)

    def upload_signature(self, version_id):
        return self.get("/admin/versions/%d/upload-signature" % int(version_id))["upload"]

    def mark_uploaded(self, version_id):
        return self.post("/admin/versions/%d/uploaded" % int(version_id))

    def links(self):
        """Alle Projekte und Videos mit Projekt-Titel, ohne Papierkorb."""
        return self.get("/admin/links")

    def version_comments(self, version_id):
        return self.get("/admin/versions/%d/comments" % int(version_id))

    def set_comments_done(self, version_id, changes):
        """Erledigt-Status senden. changes: {kommentar_id: bool}. Rückgabe: Ids, die es nicht mehr gibt."""
        items = [{"id": int(i), "done": bool(d)} for i, d in sorted(changes.items())]
        missing = []
        for start in range(0, len(items), 500):
            r = self.post("/admin/versions/%d/comments/done" % int(version_id), {"changes": items[start:start + 500]})
            missing += r.get("missing", [])
        return missing


# --- TUS ---

def _tus_headers(sig):
    return {
        "Tus-Resumable": "1.0.0",
        "AuthorizationSignature": str(sig["signature"]),
        "AuthorizationExpire": str(sig["expire"]),
        "VideoId": str(sig["guid"]),
        "LibraryId": str(sig["library_id"]),
    }


def _b64(s):
    return base64.b64encode(s.encode("utf-8")).decode("ascii")


def _tus_call(method, url, headers, data=None, timeout=60):
    req = urllib.request.Request(url, data=data, method=method)
    for k, v in headers.items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.headers
    except urllib.error.HTTPError as e:
        raise ApiError("Bunny antwortet beim Upload mit Fehler %d." % e.code, e.code)
    except (urllib.error.URLError, OSError) as e:
        raise ApiError("Bunny ist nicht erreichbar (%s)." % getattr(e, "reason", e))


def tus_create(sig, size, filename, filetype="video/quicktime"):
    headers = _tus_headers(sig)
    headers["Upload-Length"] = str(size)
    headers["Upload-Metadata"] = "filetype %s,title %s" % (_b64(filetype), _b64(filename))
    headers["Content-Length"] = "0"
    _, resp_headers = _tus_call("POST", sig["endpoint"], headers, data=b"")
    location = resp_headers.get("Location")
    if not location:
        raise ApiError("Bunny hat keine Upload-Adresse geliefert.")
    return urllib.parse.urljoin(sig["endpoint"], location)


def tus_offset(url, sig):
    headers = _tus_headers(sig)
    _, resp_headers = _tus_call("HEAD", url, headers)
    try:
        return int(resp_headers.get("Upload-Offset"))
    except (TypeError, ValueError):
        raise ApiError("Bunny hat keinen Upload-Stand geliefert.")


def _filetype(path):
    ext = os.path.splitext(path)[1].lower()
    return {".mp4": "video/mp4", ".m4v": "video/mp4", ".mxf": "application/mxf"}.get(ext, "video/quicktime")


class TusUpload:
    """TUS-Upload in Schritten, damit ein Fenster zwischen den Stücken reagieren kann.

    step() sendet ein Stück und liefert True, solange noch etwas fehlt.
    Nach Fehlern fragt HEAD den Stand ab, nach max_retries Fehlern hintereinander
    bricht step() mit ApiError ab. Die Datei bleibt dabei immer liegen.
    """

    def __init__(self, path, sig, upload_url=None, on_url=None, chunk_size=CHUNK_SIZE,
                 max_retries=3, sleep=time.sleep):
        self.path = path
        self.sig = sig
        self.url = upload_url
        self.on_url = on_url
        self.chunk_size = chunk_size
        self.max_retries = max_retries
        self.sleep = sleep
        self.size = os.path.getsize(path)
        self.offset = None
        self.failures = 0

    def set_signature(self, sig):
        self.sig = sig

    @property
    def done(self):
        return self.offset is not None and self.offset >= self.size

    def start(self):
        if self.url is None:
            self.url = tus_create(self.sig, self.size, os.path.basename(self.path), _filetype(self.path))
            if self.on_url:
                self.on_url(self.url)
            self.offset = 0
        else:
            self.offset = tus_offset(self.url, self.sig)

    def step(self):
        if self.offset is None:
            self.start()
        if self.done:
            return False
        with open(self.path, "rb") as f:
            f.seek(self.offset)
            chunk = f.read(self.chunk_size)
        headers = _tus_headers(self.sig)
        headers["Upload-Offset"] = str(self.offset)
        headers["Content-Type"] = "application/offset+octet-stream"
        try:
            _, resp_headers = _tus_call("PATCH", self.url, headers, data=chunk, timeout=300)
            self.offset = int(resp_headers.get("Upload-Offset", self.offset + len(chunk)))
            self.failures = 0
        except ApiError as e:
            self.failures += 1
            if self.failures >= self.max_retries:
                raise ApiError("Upload abgebrochen nach %d Fehlversuchen: %s" % (self.failures, e), e.status)
            self.sleep(2 ** (self.failures - 1))
            try:
                self.offset = tus_offset(self.url, self.sig)
            except ApiError:
                pass
        return not self.done


def tus_upload(path, sig, upload_url=None, on_url=None, progress=None, should_cancel=None,
               chunk_size=CHUNK_SIZE, max_retries=3, sleep=time.sleep):
    """Lädt die Datei komplett hoch (blockierend). Rückgabe: die Upload-Adresse.

    progress(gesendet, gesamt) vor jedem Stück, should_cancel() -> bool.
    """
    up = TusUpload(path, sig, upload_url, on_url, chunk_size, max_retries, sleep)
    up.start()
    while not up.done:
        if should_cancel and should_cancel():
            raise UploadCancelled()
        if progress:
            progress(up.offset, up.size)
        up.step()
    if progress:
        progress(up.size, up.size)
    return up.url
