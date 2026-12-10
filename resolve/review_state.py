"""Lokaler Zustand der Resolve-Anbindung.

Liegt unter ~/Library/Application Support/review-resolve/:
  config.json  base_url, last_preset
  links.json   timelines (Timeline-Id -> Video), projects (Resolve-Projekt-Id -> Review-Projekt),
               pending (angefangene Uploads pro Timeline-Id)
Schreiben ist atomar: erst eine Temp-Datei, dann os.replace.
"""

import json
import os
import tempfile

DEFAULT_DIR = os.path.expanduser("~/Library/Application Support/review-resolve")
DEFAULT_BASE_URL = "https://review.maxlamm.de"


def _read(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else default
    except (OSError, ValueError):
        return default


def _write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


class State:
    def __init__(self, directory=DEFAULT_DIR):
        self.dir = directory
        self.config_path = os.path.join(directory, "config.json")
        self.links_path = os.path.join(directory, "links.json")

    # --- config.json ---

    def config(self):
        cfg = _read(self.config_path, {})
        cfg.setdefault("base_url", DEFAULT_BASE_URL)
        cfg.setdefault("last_preset", None)
        return cfg

    def set_last_preset(self, name):
        cfg = _read(self.config_path, {})
        cfg["last_preset"] = name
        _write(self.config_path, cfg)

    # --- links.json ---

    def _links(self):
        data = _read(self.links_path, {})
        for key in ("timelines", "projects", "pending"):
            if not isinstance(data.get(key), dict):
                data[key] = {}
        return data

    def timeline_video(self, timeline_id):
        return self._links()["timelines"].get(timeline_id)

    def set_timeline_video(self, timeline_id, video_id, title):
        data = self._links()
        data["timelines"][timeline_id] = {"video_id": int(video_id), "title": title}
        _write(self.links_path, data)

    def forget_timeline(self, timeline_id):
        data = self._links()
        data["timelines"].pop(timeline_id, None)
        _write(self.links_path, data)

    def project_for(self, resolve_project_id):
        entry = self._links()["projects"].get(resolve_project_id)
        return None if entry is None else int(entry)

    def set_project_for(self, resolve_project_id, project_id):
        data = self._links()
        if project_id is None:
            data["projects"].pop(resolve_project_id, None)
        else:
            data["projects"][resolve_project_id] = int(project_id)
        _write(self.links_path, data)

    def pending(self, timeline_id):
        return self._links()["pending"].get(timeline_id)

    def set_pending(self, timeline_id, **entry):
        data = self._links()
        current = data["pending"].get(timeline_id, {})
        current.update(entry)
        data["pending"][timeline_id] = current
        _write(self.links_path, data)

    def clear_pending(self, timeline_id):
        data = self._links()
        data["pending"].pop(timeline_id, None)
        _write(self.links_path, data)
