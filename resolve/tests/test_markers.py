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

    def AddMarker(self, frame, color, name, note, duration, custom):
        if frame in self.markers:
            return False
        self.markers[frame] = {"color": color, "name": name, "note": note, "duration": duration, "customData": custom}
        return True


def data(comments, fps=25, start="01:00:00:00", vid=7, number=2):
    return {"version": {"id": vid, "number": number, "fps": fps, "start_tc": start}, "comments": comments}


def c(t, done=False, author="Kunde", body="Text"):
    return {"t": t, "done": done, "author": author, "body": body, "created_at": "2026-12-10"}


MAX = {"color": "Blue", "name": "Max", "note": "meins", "duration": 1, "customData": ""}


class ApplyMarkers(unittest.TestCase):
    def test_setzt_marker(self):
        tl = FakeTimeline()
        text = core.apply_markers(tl, data([c(10.0, author="Anna", body="heller")]))
        self.assertEqual(tl.markers[250]["name"], "Review: Anna")
        self.assertEqual(tl.markers[250]["customData"], "review:7")
        self.assertEqual(tl.markers[250]["color"], "Red")
        self.assertIn("1 Marker gesetzt (v2)", text)

    def test_eigene_marker_bleiben(self):
        tl = FakeTimeline(markers={250: dict(MAX), 400: dict(MAX)})
        text = core.apply_markers(tl, data([c(10.0)]))
        self.assertEqual(tl.markers[250], MAX)
        self.assertEqual(tl.markers[400], MAX)
        self.assertEqual(tl.markers[251]["customData"], "review:7")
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


if __name__ == "__main__":
    unittest.main()
