import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import review_core as core  # noqa: E402


class Timecode(unittest.TestCase):
    def test_base(self):
        self.assertEqual(core.tc_base(23.976), 24)
        self.assertEqual(core.tc_base(29.97), 30)
        self.assertEqual(core.tc_base(25), 25)

    def test_roundtrip(self):
        for fps in (24, 25, 30, 50):
            f = core.tc_to_frames("01:02:03:04", fps)
            self.assertEqual(core.tc_from_frames(f, fps), "01:02:03:04")

    def test_frames_zu_gross(self):
        with self.assertRaises(core.TimecodeError):
            core.tc_to_frames("01:00:00:24", 24)

    def test_drop_frame_abgelehnt(self):
        with self.assertRaises(core.TimecodeError):
            core.tc_to_frames("01:00:00;00", 30)

    def test_format(self):
        with self.assertRaises(core.TimecodeError):
            core.tc_to_frames("1:00:00:00", 25)


class RenderStart(unittest.TestCase):
    def test_ohne_mark_in(self):
        self.assertEqual(core.render_start_tc("00:59:50:00", None, 25), "00:59:50:00")

    def test_absolut(self):
        start = core.tc_to_frames("01:00:00:00", 25)
        self.assertEqual(core.render_start_tc("01:00:00:00", start + 250, 25), "01:00:10:00")

    def test_relativ(self):
        self.assertEqual(core.render_start_tc("01:00:00:00", 250, 25, mark_in_absolute=False), "01:00:10:00")

    def test_vor_dem_start(self):
        with self.assertRaises(core.TimecodeError):
            core.render_start_tc("01:00:00:00", 10, 25)

    def test_23976(self):
        start = core.tc_to_frames("01:00:00:00", 24)
        self.assertEqual(core.render_start_tc("01:00:00:00", start + 23, 23.976), "01:00:00:23")


class MarkInErkennung(unittest.TestCase):
    def test_absolut(self):
        # Timeline 01:00:00:00 bei 25 fps, 500 Frames lang.
        self.assertTrue(core.mark_in_is_absolute(90250, 90000, 90500, default=False))

    def test_relativ(self):
        self.assertFalse(core.mark_in_is_absolute(250, 90000, 90500, default=True))

    def test_start_null_nimmt_standard(self):
        self.assertTrue(core.mark_in_is_absolute(10, 0, 500, default=True))
        self.assertFalse(core.mark_in_is_absolute(10, 0, 500, default=False))


class MarkerFrames(unittest.TestCase):
    def c(self, t, done=False, author="Kunde", body="Text", created="2026-12-10T10:00:00Z"):
        return {"t": t, "done": done, "author": author, "body": body, "created_at": created}

    def test_review_focus_25(self):
        timed, _ = core.marker_frames([self.c(10.0)], 25, "00:59:50:00", "00:59:50:00")
        self.assertEqual(timed[0][0], 250)

    def test_review_focus_23976(self):
        timed, _ = core.marker_frames([self.c(10.0)], 23.976, "00:59:50:00", "00:59:50:00")
        self.assertEqual(timed[0][0], 240)

    def test_2997(self):
        timed, _ = core.marker_frames([self.c(1.0)], 29.97, "01:00:00:00", "01:00:00:00")
        self.assertEqual(timed[0][0], 30)

    def test_render_bereich_versetzt(self):
        # Version beginnt 10 s nach dem Timeline-Start (In/Out-Render).
        timed, _ = core.marker_frames([self.c(0.0)], 25, "01:00:10:00", "01:00:00:00")
        self.assertEqual(timed[0][0], 250)

    def test_ohne_timecode(self):
        timed, untimed = core.marker_frames([self.c(None), self.c(1.0)], 25, "01:00:00:00", "01:00:00:00")
        self.assertEqual(len(timed), 1)
        self.assertEqual(len(untimed), 1)

    def test_vor_timeline_start(self):
        with self.assertRaises(core.TimecodeError):
            core.marker_frames([self.c(0.0)], 25, "00:59:00:00", "01:00:00:00")

    def test_runden_wie_php(self):
        # 0,02 s × 25 = 0,5 Frames: PHP round() gibt 1, Python round() gäbe 0.
        timed, _ = core.marker_frames([self.c(0.02)], 25, "01:00:00:00", "01:00:00:00")
        self.assertEqual(timed[0][0], 1)


class Gruppen(unittest.TestCase):
    def test_ein_kommentar(self):
        m = core.group_markers([(5, {"author": "Anna", "body": "heller", "done": False})], 7)
        self.assertEqual(m, [{"frame": 5, "color": "Red", "name": "Review: Anna", "note": "Anna: heller", "custom_data": "review:7"}])

    def test_gleicher_frame_ein_marker(self):
        m = core.group_markers([
            (5, {"author": "Anna", "body": "a", "done": True, "created_at": "1"}),
            (5, {"author": "Ben", "body": "b", "done": False, "created_at": "2"}),
        ], 7)
        self.assertEqual(len(m), 1)
        self.assertEqual(m[0]["color"], "Red")
        self.assertEqual(m[0]["name"], "Review: 2 Kommentare")
        self.assertEqual(m[0]["note"], "[erledigt] Anna: a\nBen: b")

    def test_alle_erledigt_gruen(self):
        m = core.group_markers([(5, {"author": "A", "body": "x", "done": True})], 1)
        self.assertEqual(m[0]["color"], "Green")


class Platzieren(unittest.TestCase):
    def test_review_focus_4(self):
        placed, moved = core.place_markers([{"frame": 250}], {250})
        self.assertEqual(placed[0]["frame"], 251)
        self.assertEqual(moved, 1)

    def test_kette(self):
        placed, moved = core.place_markers([{"frame": 10}, {"frame": 11}], {10})
        self.assertEqual([p["frame"] for p in placed], [11, 12])
        self.assertEqual(moved, 2)

    def test_frei(self):
        placed, moved = core.place_markers([{"frame": 3}], set())
        self.assertEqual((placed[0]["frame"], moved), (3, 0))

    def test_review_marker_erkennen(self):
        self.assertTrue(core.is_review_marker({"customData": "review:12"}))
        self.assertFalse(core.is_review_marker({"customData": ""}))
        self.assertFalse(core.is_review_marker({"customData": "meins"}))
        self.assertFalse(core.is_review_marker({}))


LINKS = {
    "share_base": "https://review.example",
    "projects": [
        {"id": 1, "slug": "pa", "title": "Alt", "updated_at": "2026-01-01"},
        {"id": 2, "slug": "pb", "title": "Neu", "updated_at": "2026-12-01"},
    ],
    "videos": [
        {"id": 10, "slug": "va", "title": "Spot", "project_id": 2, "project_title": "Neu", "version": {"number": 2}},
        {"id": 11, "slug": "vb", "title": "Allein", "project_id": None, "project_title": None, "version": None},
    ],
}


class Auswahl(unittest.TestCase):
    def test_projekte(self):
        self.assertEqual(core.project_choices(LINKS),
                         [("Neues Projekt …", "new"), ("Neu", 2), ("Alt", 1), ("Einzelnes Video", None)])

    def test_videos(self):
        self.assertEqual(core.video_choices(LINKS), [("Einzeln / Allein", 11), ("Neu / Spot", 10)])

    def test_urls(self):
        self.assertEqual(core.video_url(LINKS, 10), "https://review.example/p/pb/va")
        self.assertEqual(core.video_url(LINKS, 11), "https://review.example/r/vb")
        self.assertIsNone(core.video_url(LINKS, 99))

    def test_zusammenfassung(self):
        self.assertEqual(core.summary_new_video("Neues Projekt …", " Turbogrün ", "Spot 20s"),
                         "Neues Projekt Turbogrün / Spot 20s, wird v1")
        self.assertEqual(core.summary_new_video("Neu", "", "Spot"), "Neu / Spot, wird v1")
        self.assertEqual(core.summary_new_video("Einzelnes Video", "", "Spot"), "Einzelnes Video Spot, wird v1")
        self.assertEqual(core.summary_new_version(LINKS, 10), "Neu / Spot, neue Version nach v2")
        self.assertEqual(core.summary_new_version(LINKS, 11), "Einzeln / Allein, neue Version")

    def test_render_name(self):
        self.assertEqual(core.render_name("Spot: 20s/v2", "TL"), "Spot- 20s-v2")
        self.assertEqual(core.render_name("", "Timeline 1"), "Timeline 1")


if __name__ == "__main__":
    unittest.main()
