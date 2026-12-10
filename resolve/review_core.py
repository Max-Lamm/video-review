"""Rechnung für die Resolve-Anbindung: Timecode, Render-Start, Marker.

Reine Funktionen ohne Netz und ohne Resolve. Die Timecode-Rechnung spiegelt
server/edl.php: Non-Drop-Frame, 23,976 zählt mit 24, 29,97 mit 30.
"""

import math
import re

MARKER_PREFIX = "review:"

_TC = re.compile(r"^(\d{2}):([0-5]\d):([0-5]\d)([:;])(\d{2})$")


class TimecodeError(ValueError):
    pass


def round_half_up(x):
    """Rundet wie PHP round(): 0,5 immer nach oben (bei positiven Werten)."""
    return int(math.floor(x + 0.5))


def tc_base(fps):
    return max(1, round_half_up(float(fps)))


def tc_to_frames(tc, base):
    """'HH:MM:SS:FF' in Frames. Drop-Frame (';') lehnt die Funktion ab."""
    m = _TC.match(tc or "")
    if not m:
        raise TimecodeError("Timecode %r hat nicht das Format HH:MM:SS:FF." % tc)
    if m.group(4) == ";":
        raise TimecodeError("Drop-Frame-Timecode (%s) wird nicht unterstützt. Bitte die Timeline auf Non-Drop-Frame stellen." % tc)
    ff = int(m.group(5))
    if ff >= base:
        raise TimecodeError("Die Frames in %s passen nicht zu %d fps." % (tc, base))
    h, mi, s = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return ((h * 60 + mi) * 60 + s) * base + ff


def tc_from_frames(frames, base):
    s = frames // base
    return "%02d:%02d:%02d:%02d" % ((s // 3600) % 24, (s // 60) % 60, s % 60, frames % base)


def render_start_tc(timeline_start_tc, mark_in, fps, mark_in_absolute=True):
    """Timecode des ersten gerenderten Frames.

    mark_in kommt aus der Render-Job-Info von Resolve. Ob Resolve den Wert
    absolut (Frame-Nummer inklusive Timeline-Start) oder relativ zum Start
    liefert, klärt der erste Test in Resolve (Bauplan, Task 11).
    """
    base = tc_base(fps)
    start = tc_to_frames(timeline_start_tc, base)
    if mark_in is None:
        return tc_from_frames(start, base)
    mark_in = int(mark_in)
    first = mark_in if mark_in_absolute else start + mark_in
    if first < start:
        raise TimecodeError("Der Render-Bereich beginnt vor dem Start der Timeline.")
    return tc_from_frames(first, base)


def mark_in_is_absolute(mark_in, start_frame, end_frame, default=True):
    """Erkennt, ob MarkIn absolut (mit Timeline-Start) oder relativ zählt.

    Absolut liegt MarkIn zwischen start_frame und end_frame, relativ zwischen
    0 und der Länge. Passen beide Bereiche (Timeline startet bei 0 oder sehr
    früh), entscheidet default. Bei Start 0 ist das Ergebnis ohnehin gleich.
    """
    mark_in, start_frame, end_frame = int(mark_in), int(start_frame), int(end_frame)
    absolute = start_frame <= mark_in <= end_frame
    relative = 0 <= mark_in <= end_frame - start_frame
    if absolute and not relative:
        return True
    if relative and not absolute:
        return False
    return default


def same_fps(a, b):
    """Gleiche Framerate mit Spielraum für 23.976 gegen 23.98."""
    return abs(float(a) - float(b)) < 0.01


def marker_frames(comments, fps, version_start_tc, timeline_start_tc):
    """Frame ab Timeline-Start pro Kommentar.

    Rückgabe: (liste von (frame, kommentar)), (kommentare ohne Timecode).
    Kommentare vor dem Start der Timeline fallen in die zweite Liste nicht,
    sie lösen einen Fehler aus: dann passt die Timeline nicht zur Version.
    """
    base = tc_base(fps)
    offset = tc_to_frames(version_start_tc, base) - tc_to_frames(timeline_start_tc, base)
    timed, untimed = [], []
    for c in comments:
        if c.get("t") is None:
            untimed.append(c)
            continue
        frame = offset + round_half_up(float(c["t"]) * float(fps))
        if frame < 0:
            raise TimecodeError("Ein Kommentar liegt vor dem Start der Timeline. Passt die Timeline zur Version?")
        timed.append((frame, c))
    return timed, untimed


def _one_line(text):
    return " ".join(str(text).split())


def group_markers(timed, version_id):
    """Ein Marker pro Frame, wie in der EDL.

    Rot, sobald ein Kommentar auf dem Frame offen ist, sonst grün.
    Rückgabe: Liste von dicts mit frame, color, name, note, custom_data.
    """
    groups = {}
    for frame, c in sorted(timed, key=lambda fc: (fc[0], fc[1].get("created_at") or "")):
        groups.setdefault(frame, []).append(c)
    out = []
    for frame in sorted(groups):
        group = groups[frame]
        is_open = any(not c.get("done") for c in group)
        if len(group) == 1:
            name = "Review: " + _one_line(group[0].get("author", ""))
        else:
            name = "Review: %d Kommentare" % len(group)
        note = "\n".join(
            "%s%s: %s" % ("" if not c.get("done") else "[erledigt] ", _one_line(c.get("author", "")), str(c.get("body", "")).strip())
            for c in group
        )
        out.append({
            "frame": frame,
            "color": "Red" if is_open else "Green",
            "name": name,
            "note": note,
            "custom_data": "%s%d" % (MARKER_PREFIX, int(version_id)),
        })
    return out


def place_markers(markers, occupied):
    """Weicht belegten Frames aus: einen Frame weiter, bis frei.

    occupied: Frames mit Markern, die nicht von Review stammen.
    Rückgabe: (marker mit neuem frame, anzahl verschobener marker).
    """
    taken = set(occupied)
    moved = 0
    placed = []
    for m in sorted(markers, key=lambda m: m["frame"]):
        frame = m["frame"]
        while frame in taken:
            frame += 1
        if frame != m["frame"]:
            moved += 1
        taken.add(frame)
        placed.append(dict(m, frame=frame))
    return placed, moved


def is_review_marker(info):
    """True für Marker, die das Skript gesetzt hat (customData beginnt mit review:)."""
    return str((info or {}).get("customData") or "").startswith(MARKER_PREFIX)


# --- Auswahl im Dialog „Review hochladen“ ---
# Eingabe ist die Antwort von GET /admin/links (projects, videos, share_base).

NEW_PROJECT = "Neues Projekt …"
SINGLE_VIDEO = "Einzelnes Video"

DOWNLOAD_CHOICES = [("Aus", "off"), ("MP4", "mp4"), ("Original", "original"), ("MP4 und Original", "both")]


def project_choices(links):
    """Neues Projekt, dann die Projekte (neuestes zuerst), dann Einzelnes Video.

    Rückgabe: Liste von (label, project_id). Neues Projekt hat die Id "new",
    Einzelnes Video die Id None.
    """
    projects = sorted(links.get("projects", []), key=lambda p: (p.get("updated_at") or "", p["id"]), reverse=True)
    return [(NEW_PROJECT, "new")] + [(p["title"], p["id"]) for p in projects] + [(SINGLE_VIDEO, None)]


def video_choices(links):
    """Alle Videos als „Projekt / Video“, Einzelne Videos als „Einzeln / Video“.

    Rückgabe: Liste von (label, video_id), sortiert nach Label.
    """
    out = []
    for v in links.get("videos", []):
        prefix = v.get("project_title") or "Einzeln"
        out.append(("%s / %s" % (prefix, v["title"]), v["id"]))
    return sorted(out, key=lambda x: x[0].lower())


def find_video(links, video_id):
    for v in links.get("videos", []):
        if v["id"] == video_id:
            return v
    return None


def video_url(links, video_id):
    """Kunden-Link eines Videos wie im Admin: /r/<slug> oder /p/<projekt>/<slug>."""
    v = find_video(links, video_id)
    if v is None:
        return None
    base = links.get("share_base", "").rstrip("/")
    if v.get("project_id") is None:
        return "%s/r/%s" % (base, v["slug"])
    for p in links.get("projects", []):
        if p["id"] == v["project_id"]:
            return "%s/p/%s/%s" % (base, p["slug"], v["slug"])
    return None


def summary_new_video(project_label, project_title, video_title):
    if project_label == NEW_PROJECT:
        return "Neues Projekt %s / %s, wird v1" % (project_title.strip(), video_title.strip())
    if project_label == SINGLE_VIDEO:
        return "Einzelnes Video %s, wird v1" % video_title.strip()
    return "%s / %s, wird v1" % (project_label, video_title.strip())


def summary_new_version(links, video_id):
    v = find_video(links, video_id)
    if v is None:
        return ""
    prefix = v.get("project_title") or "Einzeln"
    current = (v.get("version") or {}).get("number")
    if current is None:
        return "%s / %s, neue Version" % (prefix, v["title"])
    return "%s / %s, neue Version nach v%d" % (prefix, v["title"], current)


def render_name(title, timeline_name):
    """Dateiname für den Render ohne Zeichen, die im Dateisystem stören."""
    name = (title or timeline_name or "Review").strip()
    name = re.sub(r'[/\\:*?"<>|]+', "-", name)
    return name[:120] or "Review"


# --- Marker auf der Timeline ---

def apply_markers(timeline, data):
    """Setzt die Kommentare aus GET /admin/versions/<id>/comments als Marker.

    timeline ist ein Resolve-Timeline-Objekt (oder ein Fake in den Tests).
    Löscht nur Marker mit customData „review:…“. Rückgabe: Text für das Fenster.
    """
    version = data["version"]
    if version.get("fps") is None:
        return "Die Version hat keine Framerate. Marker sind nicht möglich."
    if str(timeline.GetSetting("timelineDropFrameTimecode")) == "1":
        return "Drop-Frame-Timeline: Marker sind nicht möglich."
    tl_fps = timeline.GetSetting("timelineFrameRate")
    if not same_fps(tl_fps, version["fps"]):
        return "Die Timeline läuft mit %s fps, die Version mit %s fps. Abgebrochen." % (tl_fps, version["fps"])

    timed, untimed = marker_frames(data["comments"], float(version["fps"]),
                                        version["start_tc"], timeline.GetStartTimecode())
    groups = group_markers(timed, version["id"])

    existing = timeline.GetMarkers() or {}
    removed = 0
    occupied = set()
    for frame, info in existing.items():
        if is_review_marker(info):
            if timeline.DeleteMarkerAtFrame(frame):
                removed += 1
        else:
            occupied.add(int(round(float(frame))))

    placed, moved = place_markers(groups, occupied)
    failed = 0
    for m in placed:
        if not timeline.AddMarker(m["frame"], m["color"], m["name"], m["note"], 1, m["custom_data"]):
            failed += 1

    lines = ["%d Marker gesetzt (v%d), %d alte Review-Marker entfernt." % (len(placed) - failed, version["number"], removed)]
    if moved:
        lines.append("%d Marker um einen oder mehr Frames verschoben, weil dort schon ein eigener Marker lag." % moved)
    if failed:
        lines.append("%d Marker ließen sich nicht setzen." % failed)
    if untimed:
        lines.append("\nKommentare ohne Timecode:")
        lines += ["• %s: %s" % (c.get("author", ""), " ".join(str(c.get("body", "")).split())) for c in untimed]
    return "\n".join(lines)
