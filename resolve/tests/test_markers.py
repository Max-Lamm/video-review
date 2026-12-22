import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import review_core as core  # noqa: E402


class FakeTimeline:
    """Verhält sich wie Resolve: ein Marker pro Frame, AddMarker scheitert auf belegtem Frame."""

    def __init__(self, fps="25", start="01:00:00:00", drop="0", markers=None):
        self.fps, self.start, self.drop = fps, start, drop
        self.markers = dict(markers or {})

    def GetSetting(self, key):
        return {"timelineFrameRate": self.fps, "timelineDropFrameTimecode": self.drop}[key]

    def GetStartTimecode(self):
        return self.start

    def GetMarkers(self):
        return dict(self.markers)

    def DeleteMarkerAtFrame(self, frame):
        return self.markers.pop(frame, None) is not None

    def UpdateMarkerCustomData(self, frame, custom):
        self.markers[frame] = dict(self.markers[frame], customData=custom)
        return True

    def AddMarker(self, frame, color, name, note, duration, custom):
        if frame in self.markers:
            return False
        self.markers[frame] = {"color": color, "name": name, "note": note, "duration": duration, "customData": custom}
        return True


def data(comments, fps=25, start="01:00:00:00", vid=7, number=2):
    return {"version": {"id": vid, "number": number, "fps": fps, "start_tc": start}, "comments": comments}


def c(t, done=False, author="Kunde", body="Text", id=1):
    return {"id": id, "t": t, "done": done, "author": author, "body": body, "created_at": "2026-12-10"}


MAX = {"color": "Blue", "name": "Max", "note": "meins", "duration": 1, "customData": ""}


class ApplyMarkers(unittest.TestCase):
    def test_setzt_marker(self):
        tl = FakeTimeline()
        text = core.apply_markers(tl, data([c(10.0, author="Anna", body="heller")]))
        self.assertEqual(tl.markers[250]["name"], "Review: Anna")
        self.assertEqual(tl.markers[250]["customData"], "review:7:r:1")
        self.assertEqual(tl.markers[250]["color"], "Red")
        self.assertIn("1 Marker gesetzt (v2)", text)

    def test_eigene_marker_bleiben(self):
        tl = FakeTimeline(markers={250: dict(MAX), 400: dict(MAX)})
        text = core.apply_markers(tl, data([c(10.0)]))
        self.assertEqual(tl.markers[250], MAX)
        self.assertEqual(tl.markers[400], MAX)
        self.assertEqual(tl.markers[251]["customData"], "review:7:r:1")
        self.assertIn("1 Marker um einen", text)

    def test_alte_review_marker_ersetzt(self):
        old = dict(MAX, customData="review:3", name="Review: alt")
        tl = FakeTimeline(markers={100: old, 300: dict(MAX)})
        text = core.apply_markers(tl, data([c(2.0)]))
        self.assertNotIn(100, tl.markers)
        self.assertEqual(tl.markers[300], MAX)
        self.assertIn(50, tl.markers)
        self.assertIn("1 alte Review-Marker entfernt", text)

    def test_zweimal_holen_gleiches_ergebnis(self):
        tl = FakeTimeline(markers={250: dict(MAX)})
        d = data([c(10.0), c(1.0, done=True)])
        core.apply_markers(tl, d)
        first = dict(tl.markers)
        core.apply_markers(tl, d)
        self.assertEqual(tl.markers, first)

    def test_framerate_passt_nicht(self):
        tl = FakeTimeline(fps="24", markers={5: dict(MAX)})
        text = core.apply_markers(tl, data([c(1.0)], fps=25))
        self.assertIn("Abgebrochen", text)
        self.assertEqual(tl.markers, {5: MAX})

    def test_23976_gegen_2398(self):
        tl = FakeTimeline(fps="23.976")
        core.apply_markers(tl, data([c(10.0)], fps=23.98))
        self.assertIn(240, tl.markers)

    def test_drop_frame(self):
        tl = FakeTimeline(fps="29.97", drop="1")
        self.assertIn("Drop-Frame", core.apply_markers(tl, data([c(1.0)], fps=29.97)))
        self.assertEqual(tl.markers, {})

    def test_ohne_fps(self):
        tl = FakeTimeline()
        self.assertIn("keine Framerate", core.apply_markers(tl, data([c(1.0)], fps=None)))

    def test_kommentar_ohne_timecode(self):
        tl = FakeTimeline()
        text = core.apply_markers(tl, data([c(None, author="Ben", body="allgemein  gut")]))
        self.assertEqual(tl.markers, {})
        self.assertIn("• Ben: allgemein gut", text)

    def test_float_frames_von_resolve(self):
        # Resolve 21 kann Marker auf Subframes legen, GetMarkers liefert dann float-Schlüssel.
        tl = FakeTimeline(markers={250.0: dict(MAX)})
        core.apply_markers(tl, data([c(10.0)]))
        self.assertIn(251, tl.markers)


class Fehler(Exception):
    def __init__(self, status=None):
        super().__init__("Fehler %s" % status)
        self.status = status


class FakeClient:
    """Review im Speicher: {version_id: data}. fail löst beim Senden einen Fehler aus."""

    def __init__(self, versions, fail=None):
        self.versions, self.fail, self.sent = versions, fail, []

    def set_comments_done(self, vid, changes):
        if self.fail:
            raise self.fail
        if vid not in self.versions:
            raise Fehler(404)
        self.sent.append((vid, dict(changes)))
        by_id = {x["id"]: x for x in self.versions[vid]["comments"]}
        for i, d in changes.items():
            if i in by_id:
                by_id[i]["done"] = d
        return [i for i in changes if i not in by_id]

    def version_comments(self, vid):
        if vid not in self.versions:
            raise Fehler(404)
        return self.versions[vid]


def paint(tl, frame, color):
    tl.markers[frame] = dict(tl.markers[frame], color=color)


class Abgleich(unittest.TestCase):
    def setUp(self):
        self.tl = FakeTimeline(markers={400: dict(MAX, color="Green")})
        self.client = FakeClient({7: data([c(1.0, id=11), c(2.0, id=12, done=True), c(3.0, id=13), c(3.0, id=14, done=True)])})
        core.sync_timeline(self.tl, self.client, 7)

    def done(self, vid=7):
        return {x["id"]: x["done"] for x in self.client.versions[vid]["comments"]}

    def test_ohne_umfaerben_nichts_senden(self):
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.client.sent, [])

    def test_gruen_erledigt(self):
        paint(self.tl, 25, "Green")
        text = core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.client.sent, [(7, {11: True})])
        self.assertEqual(self.tl.markers[25]["color"], "Green")
        self.assertEqual(self.tl.markers[25]["customData"], "review:7:g:11")
        self.assertIn("1 Kommentar in Review erledigt", text)

    def test_rot_wieder_offen(self):
        paint(self.tl, 50, "Red")
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.client.sent, [(7, {12: False})])

    def test_gruppe(self):
        paint(self.tl, 75, "Green")
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.client.sent, [(7, {13: True, 14: True})])

    def test_neuer_kommentar_auf_gleichem_frame_bleibt_offen(self):
        paint(self.tl, 25, "Green")
        self.client.versions[7]["comments"].append(c(1.0, id=15))
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual((self.done()[11], self.done()[15]), (True, False))
        self.assertEqual(self.tl.markers[25]["color"], "Red")

    def test_browser_haken_bleibt(self):
        self.client.versions[7]["comments"][0]["done"] = True
        core.sync_timeline(self.tl, self.client, 7)
        self.assertTrue(self.done()[11])
        self.assertEqual(self.tl.markers[25]["color"], "Green")

    def test_verschobener_marker(self):
        self.tl.markers[33] = dict(self.tl.markers.pop(25), color="Green")
        core.sync_timeline(self.tl, self.client, 7)
        self.assertTrue(self.done()[11])

    def test_andere_farbe_und_geloescht(self):
        paint(self.tl, 25, "Blue")
        del self.tl.markers[50]
        changes = core.status_changes(self.tl.GetMarkers())
        self.assertEqual((changes["versions"], changes["other"]), ({}, 1))
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.client.sent, [])
        self.assertIn(50, self.tl.markers)

    def test_eigener_marker_bleibt(self):
        paint(self.tl, 25, "Green")
        core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.tl.markers[400], dict(MAX, color="Green"))

    def test_fehler_laesst_marker_stehen(self):
        paint(self.tl, 25, "Green")
        before = dict(self.tl.markers)
        for status in (None, 401, 429, 500):
            self.client.fail = Fehler(status)
            with self.assertRaises(Fehler):
                core.sync_timeline(self.tl, self.client, 7)
            self.assertEqual(self.tl.markers, before)

    def test_endpunkt_fehlt_auf_dem_server(self):
        # 404, aber die Version gibt es noch: nichts löschen.
        paint(self.tl, 25, "Green")
        before = dict(self.tl.markers)
        self.client.fail = Fehler(404)
        with self.assertRaises(Fehler):
            core.sync_timeline(self.tl, self.client, 7)
        self.assertEqual(self.tl.markers, before)

    def test_marker_von_v1_bei_auswahl_v2(self):
        self.client.versions[8] = data([c(4.0, id=21)], vid=8, number=3)
        paint(self.tl, 25, "Green")
        core.sync_timeline(self.tl, self.client, 8)
        self.assertEqual(self.client.sent, [(7, {11: True})])
        self.assertEqual(self.tl.markers[100]["customData"], "review:8:r:21")

    def test_version_geloescht(self):
        self.client.versions = {8: data([], vid=8)}
        paint(self.tl, 25, "Green")
        self.assertIn("1 Kommentar nicht gesendet", core.sync_timeline(self.tl, self.client, 8))

    def test_holen_scheitert_nach_senden(self):
        paint(self.tl, 25, "Green")
        text = core.sync_timeline(self.tl, self.client, 99)
        self.assertIn("Der Status ist gesendet", text)
        self.assertEqual(core.status_changes(self.tl.GetMarkers())["versions"], {})

    def test_altes_format(self):
        tl = FakeTimeline(markers={5: dict(MAX, customData="review:7", color="Green")})
        changes = core.status_changes(tl.GetMarkers())
        self.assertEqual((changes["versions"], changes["legacy"]), ({}, 1))
        self.assertIn("alten Skript-Fassung", core.changes_text(changes))


class CustomData(unittest.TestCase):
    def test_hin_und_zurueck(self):
        self.assertEqual(core.parse_custom_data(core.build_custom_data(7, "Green", [41, 42])), (7, "Green", [41, 42]))
        self.assertEqual(core.parse_custom_data("review:7"), (7, None, []))
        for bad in (None, "", "review:", "review:7:x:1", "review:7:r:", "meins"):
            self.assertIsNone(core.parse_custom_data(bad))


if __name__ == "__main__":
    unittest.main()
