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

    def version_comments(self, version_id):
        return self.get("/admin/versions/%d/comments" % int(version_id))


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


def tus_upload(path, sig, upload_url=None, on_url=None, progress=None, should_cancel=None,
               chunk_size=CHUNK_SIZE, max_retries=3, sleep=time.sleep):
    """Lädt die Datei per TUS hoch und setzt nach Fehlern fort.

    upload_url: Adresse eines angefangenen Uploads, dann fragt HEAD den Stand ab.
    on_url(url): wird nach dem Anlegen aufgerufen, damit der Zustand die Adresse kennt.
    progress(gesendet, gesamt), should_cancel() -> bool.
    Nach max_retries Fehlern hintereinander bricht der Upload mit ApiError ab.
    """
    size = os.path.getsize(path)
    if upload_url is None:
        upload_url = tus_create(sig, size, os.path.basename(path), _filetype(path))
        if on_url:
            on_url(upload_url)
        offset = 0
    else:
        offset = tus_offset(upload_url, sig)

    failures = 0
    with open(path, "rb") as f:
        while offset < size:
            if should_cancel and should_cancel():
                raise UploadCancelled()
            if progress:
                progress(offset, size)
            f.seek(offset)
            chunk = f.read(chunk_size)
            headers = _tus_headers(sig)
            headers["Upload-Offset"] = str(offset)
            headers["Content-Type"] = "application/offset+octet-stream"
            try:
                _, resp_headers = _tus_call("PATCH", upload_url, headers, data=chunk, timeout=300)
                offset = int(resp_headers.get("Upload-Offset", offset + len(chunk)))
                failures = 0
            except ApiError as e:
                failures += 1
                if failures >= max_retries:
                    raise ApiError("Upload abgebrochen nach %d Fehlversuchen: %s" % (failures, e), e.status)
                sleep(2 ** (failures - 1))
                try:
                    offset = tus_offset(upload_url, sig)
                except ApiError:
                    pass
    if progress:
        progress(size, size)
    return upload_url
